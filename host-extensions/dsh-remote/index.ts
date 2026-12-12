import { askReview } from "./review-host.ts";
import type { Context } from "@deepseek-ai/cordis";
import type { RpcCall } from "@qianji/rpc";
import { createHash, randomBytes } from "node:crypto";
import { isComponent, joinRemote, parseProfiles, parseTrail, summarize, type Profile } from "./profiles.ts";
import type { SearchCursor } from "./search-batch.ts";
import { RPC, SEARCH_QUERY_LENGTH, RemoteFault, type OpenWorkspace, type Reply, type SearchOptions } from "./protocol.ts";
import { withSftp, type WithSftp } from "./ssh.ts";
import { RemoteWorkspace } from "./workspace.ts";

export interface PluginConfig {
  workspaces?: string;
}

export const name = "dsh-remote";
export const inject = ["rpc", "ui"];

const ACCESS_MS = 5 * 60_000;
const APPROVAL_MS = 45_000;
const ACCESS_PATTERN = /^[0-9a-f]{64}$/;

interface Grant {
  token: string;
  profile: Profile;
  expiresAt: number;
  revocation: AbortController;
  dispose: () => void;
  pending?: { id: string; scope: string; cursor: SearchCursor };
}

function parameters(input: unknown, ...keys: string[]): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).length !== keys.length || keys.some((key) => !Object.hasOwn(input, key))) {
    throw new RemoteFault("invalid_request");
  }
  return input as Record<string, unknown>;
}

function accessToken(value: unknown): string {
  if (typeof value !== "string" || !ACCESS_PATTERN.test(value) || value.length !== 64) {
    throw new RemoteFault("invalid_request");
  }
  return value;
}

function parseSearch(input: unknown): SearchOptions {
  const filter = !!input && typeof input === "object" && Object.hasOwn(input, "fileName");
  const { query, mode, caseSensitive, skipCommon, fileName } = parameters(input, "query", "mode", "caseSensitive", "skipCommon", ...(filter ? ["fileName"] : []));
  if (typeof query !== "string" || query.length > SEARCH_QUERY_LENGTH || !query.trim() ||
      /[\p{Cc}\p{Cf}\p{Cs}]/u.test(query) ||
      (mode !== "name" && mode !== "files" && mode !== "directories" && mode !== "content") ||
      typeof caseSensitive !== "boolean" || typeof skipCommon !== "boolean") {
    throw new RemoteFault("invalid_request");
  }
  const settings = { query, mode, caseSensitive, skipCommon } satisfies SearchOptions;
  if (!filter) return settings;
  if (mode !== "content" || !isComponent(fileName) || !fileName.trim() || fileName.length > SEARCH_QUERY_LENGTH) {
    throw new RemoteFault("invalid_request");
  }
  return { ...settings, fileName };
}

function checkSignal(signal: AbortSignal): void {
  if (signal.aborted) throw new RemoteFault("cancelled");
}

async function safeReply<T>(run: () => Promise<T>): Promise<Reply<T>> {
  try { return { ok: true, value: await run() }; }
  catch (error) {
    // Never put SSH stderr, local credential paths, or SFTP server errors in RPC replies.
    return { ok: false, error: error instanceof RemoteFault ? error.code : "connection" };
  }
}

type RemoteContext = Pick<Context, "effect"> & {
  rpc: Pick<Context["rpc"], "method">;
  ui: Pick<Context["ui"], "confirm">;
};

export function registerRemoteRpc(ctx: RemoteContext, config: unknown, transport: WithSftp): void {
  const catalog = parseProfiles(config);
  const profiles = new Map(catalog.profiles.map((profile) => [profile.id, profile]));
  const lifetime = new AbortController();
  let grant: Grant | undefined;
  let busy = false;
  let opening: { id: string; stop: AbortController } | undefined;
  let search: { token: string; id: string; stop: AbortController } | undefined;

  ctx.effect(() => () => {
    lifetime.abort(new RemoteFault("cancelled"));
    grant?.dispose();
  });

  async function exclusive<T>(run: () => Promise<T>): Promise<T> {
    if (busy) throw new RemoteFault("busy");
    busy = true;
    try { return await run(); }
    finally { busy = false; }
  }

  function issue(profile: Profile, owner: AbortSignal): Grant {
    grant?.dispose();
    const revocation = new AbortController();
    const token = randomBytes(32).toString("hex");
    const dispose = () => {
      clearTimeout(timer);
      owner.removeEventListener("abort", dispose);
      next.pending = undefined;
      if (grant === next) grant = undefined;
      revocation.abort(new RemoteFault("cancelled"));
    };
    const next: Grant = { token, profile, revocation, dispose, expiresAt: Date.now() + ACCESS_MS };
    const timer = setTimeout(dispose, ACCESS_MS);
    owner.addEventListener("abort", dispose, { once: true });
    grant = next;
    return next;
  }

  // Reading the configured catalog never starts SSH. These methods live only on
  // Qianji's existing authenticated RPC; nothing is registered with tools or webServer.
  ctx.rpc.method(RPC.profiles, () => ({
    profiles: catalog.profiles.map(summarize),
    invalidConfiguration: catalog.invalidConfiguration,
  }));

  ctx.rpc.method(RPC.validateProfiles, (raw) => safeReply(async () => {
    const { workspaces } = parameters(raw, "workspaces");
    if (typeof workspaces !== "string") throw new RemoteFault("invalid_request");
    const draft = parseProfiles({ workspaces });
    if (draft.invalidConfiguration) throw new RemoteFault("invalid_request");
    return { count: draft.profiles.length };
  }));

  ctx.rpc.method(RPC.open, (raw, call) => safeReply<OpenWorkspace>(async () => {
    const { profileId, requestId, reviewId } = raw && typeof raw === "object" && Object.hasOwn(raw, "requestId")
      ? parameters(raw, "profileId", "requestId", ...(Object.hasOwn(raw, "reviewId") ? ["reviewId"] : [])) : parameters(raw, "profileId");
    const attemptId = requestId === undefined ? undefined : accessToken(requestId);
    if (typeof profileId !== "string" || profileId.length !== 24) throw new RemoteFault("invalid_request");
    const profile = profiles.get(profileId);
    if (!profile) throw new RemoteFault("unknown_profile");
    const signal = AbortSignal.any([lifetime.signal, call.signal]);
    checkSignal(signal);
    return exclusive(async () => {
      const stop = new AbortController();
      if (attemptId) opening = { id: attemptId, stop };
      const approval = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(APPROVAL_MS)]);
      try {
        const approved = await askReview(ctx.ui, reviewId,
          undefined,
          "打开只读 SSH 工作区？",
          `允许在未来 5 分钟内以只读方式访问 ${profile.destination} 上的目录 ${profile.root}？如果这不是你刚发起的连接，请拒绝。`,
          approval,
        );
        checkSignal(signal);
        checkSignal(stop.signal);
        if (approval.aborted || approved !== true) throw new RemoteFault("not_approved");
        const access = issue(profile, call.signal);
        return { access: access.token, profile: summarize(profile), expiresAt: access.expiresAt };
      } finally { opening = undefined; }
    });
  }));

  ctx.rpc.method(RPC.cancelOpen, (raw) => safeReply(async () => {
    const id = accessToken(parameters(raw, "requestId").requestId);
    if (opening?.id === id) opening.stop.abort(new RemoteFault("cancelled"));
    return null;
  }));

  function read(raw: unknown, call: RpcCall, operation: "list" | "preview" | "search") {
    return safeReply(async () => {
      const resume = operation === "search" && !!raw && typeof raw === "object" && Object.hasOwn(raw, "continuation");
      const { access, trail, options, searchId, continuation } = operation === "search"
        ? parameters(raw, "access", "trail", "options", "searchId", ...(resume ? ["continuation"] : []))
        : parameters(raw, "access", "trail");
      const token = accessToken(access);
      const active = grant;
      if (!active || active.token !== token) throw new RemoteFault("expired");
      if (Date.now() >= active.expiresAt) {
        active.dispose();
        throw new RemoteFault("expired");
      }
      const route = parseTrail(trail);
      if (operation === "preview" && route.length === 0) throw new RemoteFault("invalid_request");
      joinRemote(active.profile.root, route); // validate the combined byte/depth budget before spawning
      const settings = operation === "search" ? parseSearch(options) : undefined;
      const scope = settings ? createHash("sha256").update(JSON.stringify([route, settings])).digest("hex") : "";
      const prior = resume ? active.pending : undefined;
      if (resume && (accessToken(continuation) !== prior?.id || prior.scope !== scope)) {
        throw new RemoteFault("invalid_request");
      }
      const control = settings ? { token, id: accessToken(searchId), stop: new AbortController() } : undefined;
      const signals = [lifetime.signal, call.signal, active.revocation.signal];
      if (control) signals.push(control.stop.signal);
      const signal = AbortSignal.any(signals);
      checkSignal(signal);
      return exclusive(async () => {
        search = control;
        if (settings && !resume) active.pending = undefined;
        let next: Grant["pending"];
        try {
          const result = await transport(active.profile, signal, async (sftp) => {
            checkSignal(signal);
            const workspace = new RemoteWorkspace(sftp, active.profile.root);
            if (settings) {
              const batch = await workspace.searchBatch(route, settings, signal, prior?.cursor);
              if (batch.pending) {
                next = { id: randomBytes(32).toString("hex"), scope, cursor: batch.pending };
                batch.result.continuation = next.id;
              }
              return batch.result;
            }
            return operation === "list" ? workspace.list(route) : workspace.preview(route);
          });
          checkSignal(signal);
          if (Date.now() >= active.expiresAt) {
            active.dispose();
            throw new RemoteFault("expired");
          }
          // Commit only a successful batch. Stop/timeout can retry the old token.
          if (settings) active.pending = next;
          return result;
        } catch (error) {
          if (settings && error instanceof RemoteFault && error.code === "changed") active.pending = undefined;
          throw error;
        } finally { search = undefined; }
      });
    });
  }

  ctx.rpc.method(RPC.list, (params, call) => read(params, call, "list"));
  ctx.rpc.method(RPC.preview, (params, call) => read(params, call, "preview"));
  ctx.rpc.method(RPC.search, (params, call) => read(params, call, "search"));
  ctx.rpc.method(RPC.stopSearch, (raw) => safeReply(async () => {
    const { access, searchId } = parameters(raw, "access", "searchId");
    const token = accessToken(access);
    const id = accessToken(searchId);
    if (search?.token === token && search.id === id) search.stop.abort(new RemoteFault("cancelled"));
    return null;
  }));
  ctx.rpc.method(RPC.close, (raw) => safeReply(async () => {
    const token = accessToken(parameters(raw, "access").access);
    if (grant?.token === token) grant.dispose();
    return null;
  }));
}

export function apply(ctx: Context, config: PluginConfig = {}): void {
  registerRemoteRpc(ctx, config, withSftp);
}
