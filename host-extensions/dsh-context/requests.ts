import type { LlmRequest, LlmResponseInfo, StreamChunk, Usage } from "@qianji/llm";
import { sessionId, textTokens, toolLabel } from "./metrics.ts";

export const categories = ["system", "tools", "user", "injected", "assistant", "tool-result"] as const;
export type Category = typeof categories[number];
export type Parts = Record<Category, number>;
export const MAX_REQUESTS = 32;
const MAX_SESSIONS = 32;
const SCAN_BUDGET = 4_000;
export const MAX_ITEMS = 64;

export interface RequestItem {
  category: Category;
  position: number;
  tokens: number;
  blocks: number;
  withheld: number;
  label?: string;
}
export interface RequestStructure {
  parts: Parts;
  items: RequestItem[];
  omittedItems: number;
  toolDefinitions: number;
  partial: boolean;
}
type ReportedUsage = Partial<Usage> & { promptTokens?: number };

export interface RequestRow extends RequestStructure {
  id: number;
  at: number;
  durationMs: number | null;
  reason: string;
  attempts: number;
  actual: ReportedUsage | null;
}
export interface RequestResult { sessionId: string; rows: RequestRow[] }
export interface RequestDelta extends RequestResult { cursor: string; reset: boolean; firstId: number }

/** Merge a single ordered poll. Older in-flight requests may complete out of order. */
export function mergeRequests(current: RequestResult | undefined, delta: RequestDelta): RequestResult {
  if (!current || delta.reset || current.sessionId !== delta.sessionId || !delta.firstId) {
    return { sessionId: delta.sessionId, rows: delta.rows };
  }
  if (!delta.rows.length && current.rows[0]?.id === delta.firstId) return current;
  const byId = new Map(current.rows.filter((row) => row.id >= delta.firstId).map((row) => [row.id, row]));
  for (const row of delta.rows) byId.set(row.id, row);
  return { sessionId: delta.sessionId, rows: [...byId.values()].sort((a, b) => a.id - b.id).slice(-MAX_REQUESTS) };
}

// Project the canonical request after synchronous middleware (including ACP), before wire serialization.
// Never retain/return text (even excerpts), schemas, provider/model strings, signatures or identifiers.
export function projectRequest(request: LlmRequest): RequestStructure {
  const parts: Parts = { system: 0, tools: 0, user: 0, injected: 0, assistant: 0, "tool-result": 0 };
  const items: RequestItem[] = [];
  let position = 0;
  let remaining = SCAN_BUDGET;
  let partial = false;
  const add = (category: Category, tokens: number, blocks: number, withheld: number, label?: string) => {
    parts[category] += tokens;
    ++position;
    if (items.length === MAX_ITEMS) items.shift();
    items.push({ category, position, tokens, blocks, withheld, label });
  };
  if (request.system) add("system", textTokens(request.system), 1, 1);
  for (const tool of request.tools ?? []) {
    if (--remaining < 0) { partial = true; break; }
    add("tools", 0, 1, 1, toolLabel(tool.name)); // Schema size unavailable: do not traverse parameter objects.
  }
  for (const message of request.messages) {
    remaining -= message.content.length + 1;
    if (remaining < 0) { partial = true; break; }
    const role = message.role;
    if (role === "tool-result") {
      add(role, 4, message.content.length, message.content.length);
      continue; // Do not even access tool-result blocks.
    }
    const normal = { tokens: 4, blocks: 0, withheld: 0 };
    const injected = { tokens: 0, blocks: 0, withheld: 0 };
    for (const block of message.content) {
      const bucket = role === "user" && block.type === "text" && block.meta ? injected : normal;
      bucket.blocks++;
      bucket.withheld++;
      if (block.type === "text") bucket.tokens += textTokens(block.text);
      else if (block.type === "tool-call") bucket.tokens += 8;
    }
    if (normal.blocks || !injected.blocks) add(role, normal.tokens, normal.blocks, normal.withheld);
    if (injected.blocks) add("injected", injected.tokens + (normal.blocks ? 0 : 4), injected.blocks, injected.withheld);
  }
  return { parts, items, omittedItems: position - items.length, partial, toolDefinitions: request.tools?.length ?? 0 };
}

export function createRequestCapture(now = Date.now) {
  const sessions = new Map<string, RequestRow[]>();
  const generations = new WeakMap<RequestRow[], string>();
  const revisions = new WeakMap<RequestRow, number>();
  let revision = 0;
  const touch = (row: RequestRow) => revisions.set(row, ++revision);
  function changes(id: string, cursor: string): RequestDelta {
    const rows = sessions.get(id);
    if (!rows?.length) return { sessionId: id, rows: [], cursor: "", reset: true, firstId: 0 };
    let generation = generations.get(rows);
    if (!generation) { generation = crypto.randomUUID(); generations.set(rows, generation); }
    const prefix = generation + ".";
    const since = cursor.startsWith(prefix) ? Number(cursor.slice(prefix.length)) : NaN;
    const reset = !Number.isSafeInteger(since) || since < 1 || since > revision;
    return {
      sessionId: id, cursor: prefix + revision, reset, firstId: rows[0].id,
      rows: rows.filter((row) => reset || (revisions.get(row) ?? 0) > since).map((row) => ({ ...row })),
    };
  }
  let active = true;
  let serial = 0;
  let globalResponses = 0;
  const middleware = (request: LlmRequest, next: () => AsyncIterable<StreamChunk>): AsyncIterable<StreamChunk> => {
    const id = sessionId(request.sessionId);
    if (!active || !id) return next();
    const at = now();
    const record = (failed: boolean): RequestRow | undefined => {
      if (!active) return;
      try {
        const row: RequestRow = { ...projectRequest(request), id: ++serial, at, durationMs: failed ? Math.max(0, now() - at) : null,
          reason: failed ? "error" : "pending", attempts: 1, actual: null };
        const rows = sessions.get(id) ?? [];
        sessions.delete(id);
        sessions.set(id, rows);
        const oldest = sessions.keys().next().value;
        if (sessions.size > MAX_SESSIONS && oldest !== undefined) sessions.delete(oldest);
        rows.push(row);
        if (rows.length > MAX_REQUESTS) rows.shift();
        touch(row);
        return row;
      } catch { return; }
    };
    let inner: AsyncIterable<StreamChunk>;
    // ACP rewrites synchronously before its own next(). Observe once the chain
    // returns, regardless of plugin order. Never retry next() on projection failure.
    try { inner = next(); }
    catch (error) { record(true); throw error; }
    const row = record(false);
    if (!row) return inner;
    return (async function* () {
      let actual: ReportedUsage | null = null;
      const settle = () => { row.durationMs = Math.max(0, now() - row.at); touch(row); };
      try {
        for await (const chunk of inner) {
          if (chunk.type === "retry") { actual = null; row.actual = null; row.attempts++; touch(row); }
          else if (chunk.type === "usage") {
            for (const key of ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "reasoningTokens"] as const) {
              const value = chunk.usage[key];
              if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) (actual ??= {})[key] = value;
            }
          } else if (chunk.type === "finish") {
            row.reason = chunk.reason;
            if (actual) {
              const { inputTokens, cacheReadTokens, cacheWriteTokens } = actual;
              // A missing bucket is unknown, not zero. Only total the complete SDK input buckets.
              if (inputTokens !== undefined && cacheReadTokens !== undefined && cacheWriteTokens !== undefined) {
                const promptTokens = inputTokens + cacheReadTokens + cacheWriteTokens;
                if (Number.isSafeInteger(promptTokens)) actual.promptTokens = promptTokens;
              }
            }
            row.actual = actual;
            settle();
          }
          yield chunk; // No inspection of response bodies/deltas or error payloads.
        }
      } catch (error) {
        row.reason = "error";
        settle();
        throw error;
      } finally {
        if (row.reason === "pending") { row.reason = "interrupted"; settle(); }
      }
    })();
  };
  return {
    middleware, changes,
    // This event has no session/request identity. Count only server-wide completions,
    // never join by model, time, FIFO, or agent turn.
    response(_response: LlmResponseInfo) { if (active) globalResponses++; },
    responseCount: () => globalResponses,
    get(id: string): RequestResult { return { sessionId: id, rows: (sessions.get(id) ?? []).map((row) => ({ ...row })) }; },
    remove(id: string) { sessions.delete(id); },
    dispose() { active = false; sessions.clear(); globalResponses = 0; },
  };
}

export function groupSteps(rows: readonly RequestRow[], mode: "total" | "delta") {
  return rows.map((row, i) => {
    const total = sumParts(row.parts);
    const previous = rows[i - 1];
    const value = mode === "total" ? total : previous && !previous.partial && !row.partial ? total - sumParts(previous.parts) : null;
    return { row, value };
  });
}
export const sumParts = (parts: Parts) => categories.reduce((sum, key) => sum + parts[key], 0);
