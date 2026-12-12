import type { Message } from "@qianji/llm";
import type { SessionEvent } from "@qianji/session";
import { MAX_SUMMARY, type FoldEntry } from "./fold.ts";

export const MAX_BATCH = 8;
export const RULES_NS = "qianji-billion-context/rules-v1";
export const MAX_RULES = 50;
export const MAX_RULE_CHARS = 300;
export interface Rule { id: string; text: string }
export type RuleAction = { op: "add"; owner: string; rule: Rule } | { op: "remove"; owner: string; id: string } | { op: "clear"; owner: string };
const ruleId = /^rule[1-9]\d{0,15}$/;

export function ruleHistory(events: readonly SessionEvent[], owner: string): Rule[] {
  const rules = new Map<string, Rule>();
  for (const event of events) {
    if (event.type !== "custom" || event.data.ns !== RULES_NS || !event.data.data || typeof event.data.data !== "object") continue;
    const action = event.data.data as Partial<RuleAction>;
    if (action.owner !== owner) continue; // Explicit approval was for that session.
    if (action.op === "clear") rules.clear();
    if (action.op === "remove" && typeof action.id === "string") rules.delete(action.id);
    if (action.op === "add" && rules.size < MAX_RULES && action.rule && typeof action.rule.id === "string" && ruleId.test(action.rule.id)
      && typeof action.rule.text === "string" && action.rule.text.length > 0 && action.rule.text.length <= MAX_RULE_CHARS) rules.set(action.rule.id, action.rule);
  }
  return [...rules.values()];
}

export const messageRef = (seq: number): string => `m${String(seq).padStart(5, "0")}`;
const mRef = /^m(\d{1,16})$/i;
export const blockRef = /^b(\d{1,16})$/i;

/** Reuse durable host event numbers, not a guessed index in the adapter's request. No references for synthetic notes. */
export function messageRefs(events: readonly SessionEvent[], messages: readonly Message[]) {
  const eventContent = new WeakMap<object, number>();
  const results = new Map<string, number | null>();
  for (const event of events) {
    if (event.type === "user" || event.type === "assistant") {
      eventContent.set(event.data.content, event.seq);
      // Assistant content may be normalized by the host (e.g. signatures); surviving blocks retain identity.
      if (event.type === "assistant") for (const block of event.data.content) eventContent.set(block, event.seq);
    } else if (event.type === "tool-result") {
      const { callId } = event.data;
      results.set(callId, results.has(callId) ? null : event.seq);
    }
  }
  const positions = new Map<number, number>();
  const refs = messages.map((message, index) => {
    const seq = message.role === "tool-result" ? results.get(message.callId) : eventContent.get(message.content)
      ?? (message.role === "assistant" ? message.content.map((block) => eventContent.get(block)).find((n) => n !== undefined) : undefined);
    if (!seq || positions.has(seq)) return null;
    positions.set(seq, index + 1);
    return messageRef(seq);
  });
  return { refs, resolve(raw: string): number | undefined { const match = mRef.exec(raw.trim()); return match ? positions.get(Number(match[1])) : undefined; } };
}

export function findBlock(entries: readonly FoldEntry[], raw: unknown): FoldEntry | undefined {
  if (typeof raw !== "string") return;
  const id = raw.trim();
  const alias = blockRef.exec(id);
  const canonical = alias ? `b${Number(alias[1])}` : id;
  return entries.find(({ span }) => span.id === canonical || span.blockId === canonical);
}

export interface FoldInput { start: number | string; end: number | string; title: string; summary: string }
const header = /^\s*(m\d{1,16})\s*(?:[-–—~…]|\.\.|\bto\b)\s*(m\d{1,16})(?:[ \t]+(.{1,80}))?\s*$/i;

export function parseFoldInput(args: Record<string, unknown>): FoldInput[] | undefined {
  if (typeof args.content === "string") {
    if (Object.keys(args).length !== 1 || args.content.length > MAX_BATCH * (MAX_SUMMARY + 140)) return;
    const ranges: FoldInput[] = [];
    for (const line of args.content.trim().split(/\r?\n/)) {
      const match = header.exec(line);
      if (match) {
        if (ranges.length === MAX_BATCH) return;
        ranges.push({ start: match[1], end: match[2], title: match[3]?.trim() || "会话历史摘要", summary: "" });
      } else if (ranges.length) {
        const range = ranges.at(-1)!;
        range.summary += `${line}\n`;
      } else return;
    }
    if (!ranges.length) return;
    for (const range of ranges) range.summary = range.summary.trim();
    return ranges;
  }
  if (args.content !== undefined) return;
  const start = args.start ?? args.startRef ?? args.startId;
  const end = args.end ?? args.endRef ?? args.endId;
  if ((typeof start !== "number" && typeof start !== "string") || (typeof end !== "number" && typeof end !== "string") || typeof args.summary !== "string") return;
  const title = args.title ?? args.topic ?? "会话历史摘要";
  if (typeof title !== "string") return;
  return [{ start, end, title, summary: args.summary }];
}
