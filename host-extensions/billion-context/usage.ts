import type { FinishReason, LlmRequest, Message, StreamChunk, Usage } from "@qianji/llm";
import { estimateText } from "./estimate.ts";

export const partNames = { system: "系统提示", schemas: "工具定义（名称/说明）", tools: "工具消息框架", text: "对话文本", code: "围栏代码", summary: "折叠摘要" } as const;
export type Part = keyof typeof partNames;
export const parts = Object.keys(partNames) as Part[];
export const MAX_ATTEMPTS = 32;

export interface Attempt {
  at: number;
  provider: string;
  model: string;
  before: number;
  sent: Record<Part, number>;
  folded: number;
  outcome: FinishReason | "pending" | "interrupted";
  durationMs: number | null;
  /** Missing fields remain missing. The SDK's input excludes cache-read and cache-write. */
  usage: Partial<Usage> | null;
}
export const sumParts = (sent: Attempt["sent"]) => parts.reduce((n, part) => n + sent[part], 0);

/** Project counts, not transcripts: do not inspect thinking, images, tool arguments, schemas or results. */
export function estimateInput(request: LlmRequest, summaries?: ReadonlySet<Message>): Attempt["sent"] {
  const sent: Attempt["sent"] = { system: estimateText(request.system ?? ""), schemas: 0, tools: 0, text: 0, code: 0, summary: 0 };
  for (const tool of request.tools ?? []) sent.schemas += estimateText(tool.name) + estimateText(tool.description);
  for (const message of request.messages) {
    if (message.role === "tool-result") { sent.tools += 4; continue; }
    const kind = summaries?.has(message) ? "summary" : "text";
    sent[kind] += 4;
    for (const block of message.content) {
      if (block.type === "tool-call") { sent.tools += 6; continue; }
      if (block.type !== "text") continue;
      const tokens = estimateText(block.text);
      if (kind === "summary" || !block.text.includes("```")) { sent[kind] += tokens; continue; }
      let code = 0;
      for (const match of block.text.matchAll(/(?:^|\n)[ \t]{0,3}```[^\n]*\n[^]*?(?:\n[ \t]{0,3}```[^\n]*(?=\n|$)|$)/g)) code += estimateText(match[0]);
      sent.code += Math.min(tokens, code);
      sent.text += Math.max(0, tokens - code);
    }
  }
  return sent;
}

const usageKeys = ["inputTokens", "cacheReadTokens", "cacheWriteTokens", "outputTokens", "reasoningTokens"] as const;

/** llm/request runs once per adapter attempt, not once per Agent round. Never join global llm/response events. */
export function observeAttempt(getSource: () => AsyncIterable<StreamChunk>, row: Attempt, now = Date.now, markChanged?: () => void): AsyncIterable<StreamChunk> {
  let source: AsyncIterable<StreamChunk>;
  try { source = getSource(); }
  catch (error) { row.outcome = "error"; row.durationMs = Math.max(0, now() - row.at); throw error; }
  return (async function* () {
    try {
      for await (const chunk of source) {
        if (chunk.type === "usage") {
          for (const key of usageKeys) {
            const value = chunk.usage[key];
            if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) (row.usage ??= {})[key] = value;
          }
          markChanged?.();
        } else if (chunk.type === "finish") {
          row.outcome = chunk.reason;
          row.durationMs = Math.max(0, now() - row.at);
          markChanged?.();
        }
        yield chunk;
      }
    } catch (error) {
      row.outcome = "error";
      throw error;
    } finally {
      if (row.outcome === "pending") row.outcome = "interrupted";
      if (row.durationMs === null) {
        row.durationMs = Math.max(0, now() - row.at);
        markChanged?.();
      }
    }
  })();
}

export function cacheSummary(rows: readonly Attempt[]) {
  let cold = 0, read = 0, write = 0, output = 0, withUsage = 0, comparable = 0;
  let readDenominator = 0, comparableRead = 0;
  const reported = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 };
  for (const row of rows) {
    const u = row.usage;
    if (!u) continue;
    withUsage++;
    cold += u.inputTokens ?? 0;
    read += u.cacheReadTokens ?? 0;
    write += u.cacheWriteTokens ?? 0;
    output += u.outputTokens ?? 0;
    for (const key of Object.keys(reported) as Array<keyof typeof reported>) if (u[key] !== undefined) reported[key]++;
    if (u.inputTokens !== undefined && u.cacheReadTokens !== undefined) {
      comparable++;
      comparableRead += u.cacheReadTokens;
      readDenominator += u.inputTokens + u.cacheReadTokens + (u.cacheWriteTokens ?? 0);
    }
  }
  return { cold, read, write, output, withUsage, reported, comparable, hit: readDenominator > 0 ? comparableRead / readDenominator : null };
}

const label = (value?: number) => value ?? "未报告";
export function cacheReport(rows: readonly Attempt[], full = false): string {
  if (!rows.length) return "ACP 缓存对账：尚未捕获本会话的正常模型请求。只统计插件启用、会话在内存期间的最近请求，不回填旧日志。";
  const data = cacheSummary(rows);
  return [
    `ACP 缓存对账 · 最近 ${rows.length} 次请求尝试（${data.withUsage} 次报告用量）`,
    data.withUsage ? `服务适配器报告累计：非缓存输入 ${label(data.reported.inputTokens ? data.cold : undefined)} · 缓存读取 ${label(data.reported.cacheReadTokens ? data.read : undefined)} · 缓存写入 ${label(data.reported.cacheWriteTokens ? data.write : undefined)} · 输出 ${label(data.reported.outputTokens ? data.output : undefined)} token。` : "适配器尚未报告用量。",
    data.hit === null ? "暂无可计算的缓存读取占比。" : `缓存读取占比 ${(data.hit * 100).toFixed(1)}%（${data.comparable} 次可比较，按已报告的输入桶计算）。`,
    "包含有报告的失败/中断尝试；是可见用量，不是完整账单，不推算命中原因或折叠的费用盈亏。",
    ...rows.slice(full ? -MAX_ATTEMPTS : -5).reverse().map((row) => {
      const rowUsage = row.usage;
      return `${new Date(row.at).toISOString()} · ${row.outcome} · 发送估算 ${sumParts(row.sent)}（折叠前 ${row.before}） · 适配器: 输入 ${label(rowUsage?.inputTokens)} / 读取 ${label(rowUsage?.cacheReadTokens)} / 写入 ${label(rowUsage?.cacheWriteTokens)} / 输出 ${label(rowUsage?.outputTokens)}`;
    }),
  ].join("\n");
}
