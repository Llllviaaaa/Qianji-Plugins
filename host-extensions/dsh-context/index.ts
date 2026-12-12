import type { Context } from "@deepseek-ai/cordis";
import type { Session, SessionSummary } from "@qianji/session";
import {
  estimateComposition,
  formatInsight,
  inspectActivity,
  MAX_CONTEXT_EVENTS,
  recentRows,
  sessionId,
  sessionRow,
  type Insight,
  type RecentResult,
  type SessionResult,
} from "./metrics.ts";

import type {} from "@qianji/agent";
import { buildDashboard, buildFleet, defaults, type Preferences, type DashboardResult, type FleetResult } from "./dashboard.ts";
import { createRequestCapture, type RequestResult } from "./requests.ts";

export type PluginConfig = Preferences;
export const name = "dsh-context";
export const inject = ["rpc", "commands", "sessions", "llm"];

const MAX_CONCURRENT_LOADS = 2;

// Detach a cancelled caller without cancelling storage work shared with others.
function waitFor<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    void pending.then(
      (value) => { signal.removeEventListener("abort", abort); resolve(value); },
      (error: unknown) => { signal.removeEventListener("abort", abort); reject(error); },
    );
  });
}

function readSessionRequest(value: unknown): { id: string; loadDetails: boolean } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("需要提供会话 ID。");
  }
  const { sessionId: rawId, loadDetails } = value as { sessionId?: unknown; loadDetails?: unknown };
  const id = sessionId(rawId);
  if (!id || (loadDetails !== undefined && typeof loadDetails !== "boolean")) {
    throw new Error("会话 ID 或读取选项无效。");
  }
  return { id, loadDetails: loadDetails === true };
}

export function apply(ctx: Context, config: PluginConfig = {}): void {
  const configured = config.recentSessions;
  const limit = typeof configured === "number" && Number.isFinite(configured)
    ? Math.min(200, Math.max(5, Math.trunc(configured)))
    : defaults.recentSessions;
  const lifetime = new AbortController();
  const capture = createRequestCapture();
  const running = new Set<string>();
  ctx.effect(() => () => { lifetime.abort(); capture.dispose(); running.clear(); });
  if (config.captureRequests !== false) {
    ctx.on("llm/request", capture.middleware);
    ctx.on("llm/response", capture.response);
  }
  ctx.on("agent/before-start", (session) => { running.add(session.id); });
  ctx.on("agent/settled", async (session) => { running.delete(session.id); });
  const forget = (id: string) => { running.delete(id); capture.remove(id); };
  ctx.on("session/deleted", forget);
  ctx.on("session/unloaded", forget);

  // One overlapping list operation; don't keep summaries (which can contain firstMessage) in a cache.
  let listing: Promise<SessionSummary[]> | undefined;
  const list = async (signal: AbortSignal): Promise<SessionSummary[]> => {
    signal.throwIfAborted();
    listing ??= ctx.sessions.list().finally(() => { listing = undefined; });
    const summaries = await waitFor(listing, signal);
    signal.throwIfAborted();
    return summaries;
  };

  // The session API has no abort parameter. Limit outstanding storage reads and
  // check cancellation after waiting, before projecting anything or doing more work.
  const loads = new Map<string, Promise<Session | undefined>>();
  const load = async (id: string, signal: AbortSignal): Promise<Session | undefined> => {
    signal.throwIfAborted();
    let pending = loads.get(id);
    if (!pending) {
      if (loads.size >= MAX_CONCURRENT_LOADS) throw new Error("Too many concurrent session reads");
      pending = ctx.sessions.get(id).finally(() => { loads.delete(id); });
      loads.set(id, pending);
    }
    const session = await waitFor(pending, signal);
    signal.throwIfAborted();
    return session;
  };

  const inspect = async (id: string, loadDetails: boolean, signal: AbortSignal): Promise<Insight | null> => {
    signal.throwIfAborted();
    let session = ctx.sessions.peek(id);
    const pricing = ctx.get("pricing"); // Optional; never discover provider models or prices over the network.
    if (!session) {
      const summary = (await list(signal)).find((item) => item.id === id);
      signal.throwIfAborted();
      session = ctx.sessions.peek(id);
      if (!session) {
        if (!summary) return null;
        const tooLarge = summary.lastSeq > MAX_CONTEXT_EVENTS;
        if (!loadDetails || tooLarge) {
          return { ...sessionRow(summary, pricing), detailStatus: tooLarge ? "too-large" : "unloaded", details: null };
        }
        session = await load(id, signal);
        if (!session) return null;
      }
    }

    signal.throwIfAborted();
    const summary = session.summary();
    const events = session.events;
    const state = events.length > MAX_CONTEXT_EVENTS ? undefined : session.state();
    return {
      ...sessionRow(summary, pricing),
      detailStatus: "loaded",
      details: {
        model: null, // Configured model/provider labels can be arbitrary strings.
        compactedThrough: state?.compactedThrough ?? null,
        composition: state ? estimateComposition(state.messages) : null,
        // Forks can renumber events, so inherited v1 telemetry's seq references may be stale.
        activity: inspectActivity(events, !summary.forkedFrom),
      },
    };
  };

  // Keep the existing Qianji RPC entry points. No HTTP routes, new storage or model calls.
  ctx.rpc.method("dsh_context.insights", async (_params, call): Promise<RecentResult> => {
    const signal = AbortSignal.any([lifetime.signal, call.signal]);
    try {
      const summaries = await list(signal);
      signal.throwIfAborted();
      return recentRows(summaries, limit, ctx.get("pricing"));
    } catch {
      signal.throwIfAborted();
      throw new Error("无法读取近期会话。");
    }
  });
  ctx.rpc.method("dsh_context.session", async (params, call): Promise<SessionResult> => {
    const { id, loadDetails } = readSessionRequest(params);
    const signal = AbortSignal.any([lifetime.signal, call.signal]);
    try {
      const insight = await inspect(id, loadDetails, signal);
      signal.throwIfAborted();
      return { insight };
    } catch {
      signal.throwIfAborted();
      throw new Error("无法读取会话，请稍后重试。");
    }
  });

  ctx.rpc.method("dsh_context.requests", (params, call): RequestResult => {
    const { id } = readSessionRequest(params);
    AbortSignal.any([lifetime.signal, call.signal]).throwIfAborted();
    const cursor = (params as { cursor?: unknown }).cursor;
    return typeof cursor === "string" ? capture.changes(id, cursor) : capture.get(id);
  });
  ctx.rpc.method("dsh_context.dashboard", async (_params, call): Promise<DashboardResult> => {
    const signal = AbortSignal.any([lifetime.signal, call.signal]);
    try {
      const summaries = await list(signal);
      return buildDashboard(summaries, limit, (id) => ctx.sessions.peek(id)?.events, ctx.get("pricing"));
    } catch {
      signal.throwIfAborted();
      throw new Error("无法读取洞察总览。");
    }
  });
  ctx.rpc.method("dsh_context.fleet", async (params, call): Promise<FleetResult> => {
    const { id } = readSessionRequest(params);
    const signal = AbortSignal.any([lifetime.signal, call.signal]);
    try {
      return buildFleet(await list(signal), id, running, ctx.get("pricing"));
    } catch {
      signal.throwIfAborted();
      throw new Error("无法读取编队。");
    }
  });
  ctx.commands.register({
    name: "context",
    description: "打开上下文窗口；/context print 输出文字报告",
    source: "plugin",
    async execute(_args, env) {
      const signal = AbortSignal.any([lifetime.signal, env.signal]);
      signal.throwIfAborted();
      const id = sessionId(env.sessionId);
      if (!id) return { output: "当前没有会话。开始对话后可用 `/context` 查看用量。" };
      try {
        const insight = await inspect(id, true, signal);
        signal.throwIfAborted();
        return insight ? { output: formatInsight(insight) } : { output: "未找到当前会话。", isError: true };
      } catch {
        signal.throwIfAborted();
        return { output: "无法读取当前会话的上下文，请重试。", isError: true };
      }
    },
  });
}
