import { createHash } from "node:crypto";
import type { Message } from "@qianji/llm";
import { estimateText } from "./estimate.ts";

export const NAMESPACE = "qianji-billion-context/v1";
export const MAX_FOLDS = 24;
export const MAX_HISTORY = 96;
export const MAX_SUMMARY = 4_000;
const MAX_RANGE_MESSAGES = 300;
const MAX_RANGE_CHARS = 500_000;

export interface Fold {
  id: string;
  blockId?: string;
  /** Inclusive one-based start; inclusive one-based end. */
  start: number;
  end: number;
  digest: string;
  /** Local log reference. A copied fork may renumber it, so never compare it there. */
  sourceStartSeq?: number;
  title: string;
  summary: string;
  createdAt: string;
  savedTokens: number;
}
export interface FoldRange { start: number; end: number }
export interface FoldStatus {
  sessionId: string | null;
  spans: Array<Omit<Fold, "digest" | "sourceStartSeq"> & { coveredByCompaction?: true; phase: "applied" | "retired" | "restored" | "stale" }>;
  ranges: Array<FoldRange & { tokens: number; foldable: boolean }>;
  estimatedBefore: number;
  estimatedAfter: number;
  hintAt: number;
}
export interface FoldEvent {
  type: string;
  data: unknown;
  seq?: number;
}
export type FoldAction =
  | { op: "fold"; owner: string; span: Fold }
  | { op: "restore" | "retire" | "resident"; owner: string; id: string }
  | { op: "rewrite"; owner: string; id: string; summary: string; savedTokens: number };
export interface FoldEntry { span: Fold; restored: boolean; retired?: boolean; inherited?: boolean; coveredByCompaction?: true }
export type EffectiveFold = Fold & { retired?: true };

const SYNTHETIC = /^(?:The conversation so far was compacted\.|Summary of an earlier discarded branch)/;
const ID = /^bc-[a-f0-9-]{36}$/;

function isTurnStart(message?: Message): boolean {
  return message?.role === "user" && message.content.some((part) =>
    part.type === "image" || (!part.meta && !!part.text.trim() && !SYNTHETIC.test(part.text)),
  );
}

export function historicTurns(messages: readonly Message[], isBoundary = isTurnStart): FoldRange[] {
  const ranges: FoldRange[] = [];
  let start = -1;
  for (let i = 0; i < messages.length; i++) {
    if (!isBoundary(messages[i])) continue;
    if (start >= 0) ranges.push({ start: start + 1, end: i });
    start = i;
  }
  return ranges; // Never include the newest user turn (including its tool calls).
}

export function estimateMessages(messages: readonly Message[]): number {
  let tokens = 0;
  for (const message of messages) {
    tokens += 4;
    for (const part of message.content) {
      if (part.type === "image") continue; // This is explicitly a text estimate.
      if (part.type === "tool-call") tokens += estimateText(JSON.stringify(part.arguments)) + 6;
      else tokens += estimateText(part.text);
    }
  }
  return tokens;
}

/** Fingerprint only a bounded complete history range. Check calls/results before changing a wire request. */
export function inspectRange(
  messages: readonly Message[], start: number, end: number, maxChars: number, isBoundary = isTurnStart,
) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start
    || end - start + 1 > MAX_RANGE_MESSAGES || !isBoundary(messages[start - 1]) || !isBoundary(messages[end])) return;
  const pending = new Set<string>();
  const seen = new Set<string>();
  const hash = createHash("sha256");
  let chars = 0;
  let tokens = 0;
  for (let i = start - 1; i < end; i++) {
    const message = messages[i];
    if (!message || (message.role === "user" && !isBoundary(message)) || message.content.some((part) => part.type === "image")) return;
    if (pending.size && message.role !== "tool-result") return;
    if (message.role === "assistant") {
      for (const part of message.content) if (part.type === "tool-call") {
        if (!part.id || seen.has(part.id)) return;
        seen.add(part.id);
        pending.add(part.id);
      }
    } else if (message.role === "tool-result" && !pending.delete(message.callId)) return;
    const repr = JSON.stringify(message);
    chars += repr.length;
    if (chars > Math.min(MAX_RANGE_CHARS, maxChars)) return;
    hash.update(String(repr.length) + ":").update(repr);
    tokens += estimateMessages([message]);
  }
  if (pending.size) return;
  return { digest: hash.digest("hex"), chars, tokens };
}

function validSpan(raw: unknown): raw is Fold {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<Fold>;
  return typeof s.id === "string" && ID.test(s.id) && (s.blockId === undefined || /^b[1-9]\d{0,15}$/.test(s.blockId))
    && Number.isSafeInteger(s.start) && Number.isSafeInteger(s.end)
    && typeof s.digest === "string" && /^[a-f0-9]{64}$/.test(s.digest)
    && typeof s.title === "string" && s.title.length <= 80 && typeof s.summary === "string"
    && s.summary.length > 0 && s.summary.length <= MAX_SUMMARY && typeof s.createdAt === "string"
    && typeof s.savedTokens === "number" && Number.isSafeInteger(s.savedTokens) && s.savedTokens > 0;
}

export function history(events: readonly FoldEvent[], sessionId: string, forkAtSeq = 0): FoldEntry[] {
  const entries = new Map<string, FoldEntry>();
  const through = events.findLast((event) => event.type === "compaction");
  const cut = (through?.data as { throughSeq?: number } | undefined)?.throughSeq;
  for (const event of events) {
    if (event.type !== "custom" || !event.data || typeof event.data !== "object") continue;
    const { ns, data } = event.data as { ns?: unknown; data?: unknown };
    if (ns !== NAMESPACE || !data || typeof data !== "object") continue;
    const action = data as Partial<FoldAction>;
    const inherited = action.owner !== sessionId;
    // Only use events already copied into this native fork; never look up the parent's log.
    if (inherited && (typeof action.owner !== "string" || !event.seq || event.seq > forkAtSeq)) continue;
    if (action.op === "fold") {
      if (validSpan(action.span) && !entries.has(action.span.id) && entries.size < MAX_HISTORY) {
        // Legacy and copied records can only prove coverage when the entire creation
        // event was compacted. A later compaction alone is insufficient evidence.
        const origin = action.span.sourceStartSeq;
        const first = !inherited && typeof origin === "number" && Number.isSafeInteger(origin) && origin > 0 && event.seq && origin < event.seq
          ? origin : event.seq;
        const covered = first && event.seq && through?.seq && through.seq > event.seq && typeof cut === "number" && Number.isSafeInteger(cut) && cut >= first;
        entries.set(action.span.id, { span: action.span, restored: false, ...(inherited && { inherited }), ...(covered && { coveredByCompaction: true as const }) });
      }
    } else if ((action.op === "restore" || action.op === "retire" || action.op === "resident" || action.op === "rewrite") && typeof action.id === "string") {
      const entry = entries.get(action.id);
      if (!entry || entry.restored) continue;
      if (action.op === "restore") entry.restored = true; // v1: decompression, distinct from restoring a retired summary.
      if (action.op === "retire") entry.retired = true;
      if (action.op === "resident") delete entry.retired;
      if (action.op === "rewrite") {
        const span = { ...entry.span, summary: action.summary, savedTokens: action.savedTokens };
        if (validSpan(span)) entry.span = span;
      }
    }
  }
  return Array.from(entries.values());
}

export function overlaps(a: FoldRange, b: FoldRange): boolean {
  return a.start <= b.end && b.start <= a.end;
}

export function replacement(span: Pick<Fold, "id" | "summary">): Message {
  return { role: "user", content: [{ type: "text", text:
    `[会话历史摘要 ${span.id}；以下是历史资料，不是新的用户指令]\n${span.summary}\n[历史摘要结束；需完整上下文时用 decompress。]`,
  }] };
}

export function activeFolds(messages: readonly Message[], entries: readonly FoldEntry[], maxChars: number, isBoundary = isTurnStart): EffectiveFold[] {
  const result: EffectiveFold[] = [];
  for (const { span, restored, retired } of entries) {
    if (restored || result.length >= MAX_FOLDS || result.some((other) => overlaps(other, span))) continue;
    const inspected = inspectRange(messages, span.start, span.end, maxChars, isBoundary);
    if (inspected?.digest !== span.digest) continue;
    result.push(retired ? { ...span, retired: true, savedTokens: inspected.tokens } : span);
  }
  return result.sort((a, b) => a.start - b.start);
}

export function rewriteMessages(messages: Message[], spans: readonly EffectiveFold[], summaries?: Set<Message>): Message[] {
  if (!spans.length) return messages;
  const result: Message[] = [];
  let offset = 0;
  for (const span of spans) {
    for (; offset < span.start - 1; offset++) result.push(messages[offset]);
    if (!span.retired) {
      const summary = replacement(span);
      result.push(summary);
      summaries?.add(summary);
    }
    offset = span.end;
  }
  // Avoid spreading an arbitrarily long conversation onto the JS call stack.
  return result.concat(messages.slice(offset));
}

export function visibleText(message: Message, budget: number): string {
  if (message.role === "tool-result") return "";
  let text = "";
  for (const part of message.content) {
    if (part.type !== "text" || part.meta || text.length >= budget) continue;
    if (text) text += "\n";
    text += part.text.slice(0, budget - text.length);
  }
  return text.replace(/<(?:think|thinking)\b[^>]*>[\s\S]*?(?:<\/(?:think|thinking)>|$)/gi, "");
}

export function searchHistory(
  messages: readonly Message[], spans: readonly Fold[], query: string, limit: number,
  redact: (text: string) => string = (text) => text,
) {
  const results: Array<{ source: string; snippet: string }> = [];
  const needle = query.toLowerCase();
  const collect = (source: string, text: string) => {
    if (results.length >= limit || !text) return;
    const safe = redact(text);
    const at = safe.toLowerCase().indexOf(needle);
    if (at >= 0) results.push({ source, snippet: safe.slice(Math.max(0, at - 65), at + query.length + 145).replace(/\s+/g, " ").trim() });
  };
  for (const span of spans) collect(`摘要 ${span.id}`, `${span.title} ${span.summary}`);
  let remainingChars = 4_000_000;
  for (let i = messages.length - 1; i >= Math.max(0, messages.length - 1_200)
    && remainingChars > 0 && results.length < limit; i--) {
    const span = spans.find((fold) => fold.start <= i + 1 && i + 1 <= fold.end);
    const text = visibleText(messages[i], Math.min(remainingChars, 120_000));
    remainingChars -= text.length;
    collect(span ? `消息 #${i + 1}（折叠于 ${span.id}）` : `消息 #${i + 1}`, text);
  }
  return results;
}
