import type { Context } from "@deepseek-ai/cordis";
import type { Session } from "@qianji/session";
import { MemoryError, id, object, revision } from "./model.ts";
import { SESSION_ID, ROUTE_ID } from "./pipeline-model.ts";
import { mode, route } from "./pipeline-state.ts";
import type { Pipeline } from "./pipeline.ts";
import { RPC, type PipelineChange, type PipelineView, type Reply, type Revision } from "./shared.ts";
import { workspace, type Workspace } from "./store.ts";

type Configure = (scope: Workspace, session: Session, change: PipelineChange, expected: Revision, expectedRecall: boolean, signal: AbortSignal, defer?: (commit: () => Promise<void>) => void, reviewId?: unknown) => Promise<void>;
type Operation = { sessionId: string; scopeKey?: string; controller: AbortController; commit?: () => Promise<void>; timer?: ReturnType<typeof setTimeout> };
const cancelledError = () => new MemoryError("记忆修改已取消，或已有待确认的修改。");

export function registerPipelineRpc(ctx: Context, lifetime: AbortSignal, pipeline: Pipeline, configure: Configure): void {
  const operations = new Map<string, Operation>();
  const cancel = (key: string) => {
    const entry = operations.get(key);
    if (entry) { operations.delete(key); clearTimeout(entry.timer); entry.controller.abort(); }
  };
  ctx.effect(() => () => { for (const key of operations.keys()) cancel(key); });
  const invoke = async <T>(task: () => Promise<T>): Promise<Reply<T>> => {
    try { return { ok: true, data: await task() }; }
    catch (error) { return { ok: false, error: error instanceof MemoryError ? error.message : "记忆服务暂时无法完成请求，请稍后重试。" }; }
  };
  async function resolve(cwd: unknown, sid: unknown) {
    const session = typeof sid === "string" && SESSION_ID.test(sid) ? ctx.sessions.peek(sid) : undefined;
    if (!session || session.header.parent || session.header.side) throw new MemoryError("请先打开千机主会话，再使用记忆功能。");
    const scope = await workspace(cwd);
    if (session.header.cwd !== cwd && (await workspace(session.header.cwd)).key !== scope.key) throw new MemoryError("该会话属于其他工作区。");
    if (ctx.sessions.peek(session.id) !== session) throw cancelledError();
    return { scope, session };
  }
  const status = async (scope: Workspace, session: Session): Promise<PipelineView> => ({
    ...pipeline.view(scope, session.id, await pipeline.read(scope)),
    providers: ctx.llm.listProviders().map(({ id }) => id).filter((id) => ROUTE_ID.test(id)).slice(0, 100),
  });
  ctx.rpc.method(RPC.pipelineStatus, (raw, call) => invoke(async () => {
    const fields = object(raw, ["cwd", "sessionId"]);
    const { scope, session } = await resolve(fields.cwd, fields.sessionId);
    AbortSignal.any([call.signal, lifetime]).throwIfAborted();
    return status(scope, session);
  }));
  ctx.rpc.method(RPC.pipelineCancel, (raw) => invoke(async () => {
    const { operation, sessionId } = object(raw, ["sessionId", "operation"]);
    const key = id(operation);
    if (operations.get(key)?.sessionId === sessionId) cancel(key);
    return true;
  }));
  ctx.rpc.method(RPC.pipelineCommit, (raw, call) => invoke(async () => {
    const { operation, cwd, sessionId } = object(raw, ["sessionId", "operation", "cwd"]);
    const key = id(operation);
    const entry = operations.get(key);
    if (!entry?.commit || entry.sessionId !== sessionId) throw cancelledError();
    const commit = entry.commit;
    entry.commit = undefined; // one shot
    clearTimeout(entry.timer); // The approval lease is consumed, not a deadline on the disk write.
    try {
      const { scope, session } = await resolve(cwd, sessionId);
      if (scope.key !== entry.scopeKey) throw cancelledError();
      const signal = AbortSignal.any([call.signal, lifetime, entry.controller.signal]);
      signal.throwIfAborted();
      const abort = () => entry.controller.abort();
      call.signal.addEventListener("abort", abort, { once: true });
      try { await commit(); } finally { call.signal.removeEventListener("abort", abort); }
      return status(scope, session);
    } finally { if (operations.get(key) === entry) cancel(key); }
  }));
  ctx.rpc.method(RPC.pipelineChange, (raw, call) => invoke(async () => {
    const fields = object(raw, ["cwd", "sessionId", "operation", "revision", "recall", "change", "reviewId"]);
    const key = id(fields.operation);
    if (typeof fields.sessionId !== "string" || !SESSION_ID.test(fields.sessionId) || operations.has(key) || operations.size >= 32) throw cancelledError();
    const entry: Operation = { sessionId: fields.sessionId, controller: new AbortController() };
    operations.set(key, entry);
    try {
      const signal = AbortSignal.any([lifetime, call.signal, entry.controller.signal]);
      const { scope, session } = await resolve(fields.cwd, fields.sessionId);
      entry.scopeKey = scope.key;
      const expected = revision(fields.revision);
      if (typeof fields.recall !== "boolean") throw new MemoryError("当前召回状态无效。");
      const change = object(fields.change, ["action", "mode", "route", "enabled"]);
      let next: PipelineChange;
      if (change.action === "mode") {
        const family = mode(change.mode);
        object(fields.change, family === "off" ? ["action", "mode"] : ["action", "mode", "route"]);
        next = family === "off" ? { action: "mode", mode: "off" } : { action: "mode", mode: family, route: route(change.route) };
      } else {
        object(fields.change, ["action", "enabled"]);
        if (change.action !== "recall" || typeof change.enabled !== "boolean") throw new MemoryError("记忆修改请求无效。");
        next = { action: "recall", enabled: change.enabled };
      }
      // Even a late native approval cannot enable a session that the Client left: it must commit separately.
      await configure(scope, session, next, expected, fields.recall, signal, (commit) => {
        signal.throwIfAborted();
        entry.commit = commit;
        entry.timer = setTimeout(() => cancel(key), 10_000);
      }, fields.reviewId);
      return true;
    } finally { if (!entry.commit && operations.get(key) === entry) cancel(key); }
  }));
}
