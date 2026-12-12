import type { Message, Usage } from "@qianji/llm";
import type { Pricing } from "@qianji/pricing";
import type { ModelRef, SessionEvent, SessionSummary } from "@qianji/session";

export const MAX_CONTEXT_EVENTS = 10_000;
const MAX_CONTEXT_BLOCKS = 20_000;
const MAX_TIMELINE_ROWS = 24;
const MAX_ACTIVITY_EVENTS = 1_000;

export interface UsageTotals extends Usage {
  promptTokens: number;
  totalTokens: number;
  cacheReadRatio: number | null;
}

export interface SessionRow {
  id: string;
  title: string;
  updatedAt: string;
  messageCount: number;
  usage: UsageTotals;
  estimatedCostUsd: number | null;
  parentId?: string;
  forkedFromId?: string;
}

export interface RecentResult {
  sessions: Array<SessionRow & { childCount: number }>;
  hasMore: boolean;
}

export interface Composition {
  user: number;
  assistant: number;
  "tool-result": number;
  totalTokens: number;
}

interface TurnTiming {
  ttftMs?: number;
  turnDurationMs?: number;
}

export interface TimelineRow {
  seq: number;
  at: string;
  kind: "user" | "assistant" | "tool-call" | "tool-result" | "compaction" | "rewind" | "model" | "effort";
  tool?: string;
  failed?: boolean;
  boundary?: number;
  timing?: TurnTiming;
}

export interface Activity {
  scannedEvents: number;
  sampled: boolean;
  toolCalls: number;
  toolErrors: number;
  topTools: Array<{ name: string; calls: number }>;
  timeline: TimelineRow[];
}

export interface SessionDetails {
  model: ModelRef | null;
  compactedThrough: number | null;
  composition: Composition | null;
  activity: Activity;
}

export type Insight = SessionRow & (
  | { detailStatus: "loaded"; details: SessionDetails }
  | { detailStatus: "unloaded" | "too-large"; details: null }
);

export interface SessionResult {
  insight: Insight | null;
}

export type PriceCatalog = Pick<Pricing, "resolvePricing" | "estimateCallCost">;

export function sessionId(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-z0-9_-]{1,128}$/i.test(value) ? value : undefined;
}

function count(value: number | undefined): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export function usageTotals(usage: Usage): UsageTotals {
  const inputTokens = count(usage.inputTokens);
  const outputTokens = count(usage.outputTokens);
  const cacheReadTokens = count(usage.cacheReadTokens);
  const cacheWriteTokens = count(usage.cacheWriteTokens);
  const promptTokens = inputTokens + cacheReadTokens + cacheWriteTokens;
  return {
    inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, promptTokens,
    ...(usage.reasoningTokens === undefined ? {} : { reasoningTokens: count(usage.reasoningTokens) }),
    totalTokens: promptTokens + outputTokens,
    cacheReadRatio: promptTokens > 0 ? cacheReadTokens / promptTokens : null,
  };
}

const tokenBuckets = ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"] as const;

function estimateCost(summary: SessionSummary, totals: UsageTotals, pricing?: PriceCatalog): number | null {
  if (!pricing || !summary.modelUsage?.length || totals.totalTokens === 0) return null;
  const remaining = { ...totals };
  let usd = 0;
  try {
    for (const { provider, model, usage } of summary.modelUsage) {
      const bucket = usageTotals(usage);
      if (!bucket.totalTokens) continue;
      if (!pricing.resolvePricing(provider, model)) return null;
      const cost = pricing.estimateCallCost(provider, model, bucket);
      if (!Number.isFinite(cost) || cost < 0) return null;
      usd += cost;
      for (const key of tokenBuckets) remaining[key] -= bucket[key];
    }
  } catch {
    return null; // Optional catalog failure must not hide session metrics.
  }
  return tokenBuckets.every((key) => remaining[key] === 0) && Number.isFinite(usd) ? usd : null;
}

export function shortId(id: string): string {
  return `#${id.slice(-8)}`;
}

function timestamp(value: string): string {
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) ? new Date(epoch).toISOString() : "";
}

export function sessionRow(summary: SessionSummary, pricing?: PriceCatalog): SessionRow {
  const usage = usageTotals(summary.usage);
  return {
    id: summary.id,
    title: `会话 ${shortId(summary.id)}`, // Session labels may contain free-form user content.
    updatedAt: timestamp(summary.updatedAt),
    messageCount: count(summary.messageCount),
    usage,
    estimatedCostUsd: estimateCost(summary, usage, pricing),
    parentId: sessionId(summary.parent?.sessionId),
    forkedFromId: sessionId(summary.forkedFrom?.sessionId),
  };
}

export function recentRows(summaries: readonly SessionSummary[], limit: number, pricing?: PriceCatalog): RecentResult {
  // list() is already newest-first. Count direct children even outside the displayed slice.
  const recent: SessionSummary[] = [];
  let hasMore = false;
  for (const summary of summaries) {
    if (summary.archived || summary.side) continue;
    if (recent.length === limit) {
      hasMore = true;
      break;
    }
    recent.push(summary);
  }
  const children = new Map(recent.map(({ id }) => [id, 0]));
  for (const { parent } of summaries) {
    if (parent && children.has(parent.sessionId)) {
      children.set(parent.sessionId, (children.get(parent.sessionId) ?? 0) + 1);
    }
  }
  return {
    sessions: recent.map((summary) => ({ ...sessionRow(summary, pricing), childCount: children.get(summary.id) ?? 0 })),
    hasMore,
  };
}

/** Character-weighted size heuristic. For long text, sample evenly instead of walking its full length. */
export function textTokens(text: string): number {
  const samples = Math.min(text.length, 256);
  if (!samples) return 0;
  let weighted = 0;
  for (let i = 0; i < samples; i++) {
    weighted += text.charCodeAt(Math.floor(i * text.length / samples)) <= 0x7f ? 1 : 3;
  }
  return Math.ceil(weighted * text.length / (4 * samples));
}

/** Measure the host-derived window without serializing any tool arguments or content. */
export function estimateComposition(messages: readonly Message[]): Composition | null {
  const result: Composition = { user: 0, assistant: 0, "tool-result": 0, totalTokens: 0 };
  let blocks = 0;
  for (const message of messages) {
    blocks += message.content.length + 1;
    if (blocks > MAX_CONTEXT_BLOCKS) return null;
    let size = 4; // Approximate per-message framing.
    for (const block of message.content) {
      if (block.type === "text") size += textTokens(block.text);
      // Count the call envelope only; never read arguments, reasoning, or image bytes.
      if (block.type === "tool-call") size += 8;
    }
    result[message.role] += size;
    result.totalTokens += size;
  }
  return result;
}

// Custom tool identifiers can be arbitrary strings; only surface known identifiers.
const knownTools = new Set([
  "bash", "shell", "exec", "run_command", "run_code", "read", "write", "edit", "grep",
  "find", "ls", "skill", "question", "web_search", "web_fetch", "str_replace_editor",
  "swarm", "subagent", "render_ui", "apply_patch", "post_message", "read_board", "swarm_wait",
]);
export function toolLabel(name: unknown): string {
  return typeof name === "string" && knownTools.has(name) ? name : "其他工具";
}

// Optional v1 records from Qianji's bundled session-usage. Do not call its
// full inspector (model discovery, prompt building, complete log scans).
function readTiming(data: unknown, seq: number): { assistantSeq: number; timing: TurnTiming } | undefined {
  if (typeof data !== "object" || data === null) return;
  const { v, assistantSeq, ttftMs, turnDurationMs } = data as Record<string, unknown>;
  const positiveInteger = (value: unknown): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value > 0;
  if (v !== 1 || !positiveInteger(assistantSeq) || assistantSeq >= seq) return;
  const timing: TurnTiming = {};
  if (positiveInteger(ttftMs)) timing.ttftMs = ttftMs;
  if (positiveInteger(turnDurationMs)) timing.turnDurationMs = turnDurationMs;
  if (timing.ttftMs !== undefined || timing.turnDurationMs !== undefined) return { assistantSeq, timing };
}

export function inspectActivity(events: readonly SessionEvent[], includeTiming = true): Activity {
  const start = Math.max(0, events.length - MAX_ACTIVITY_EVENTS);
  const tools = new Map<string, number>();
  const timings = new Map<number, TurnTiming>();
  const timeline: TimelineRow[] = [];
  let toolCalls = 0;
  let toolErrors = 0;
  for (let i = events.length - 1; i >= start; i--) {
    const event = events[i];
    const kind = event.type;
    if (includeTiming && kind === "custom" && timeline.length < MAX_TIMELINE_ROWS && event.data.ns === "qianji-session-usage") {
      const record = readTiming(event.data.data, event.seq);
      if (record && !timings.has(record.assistantSeq)) timings.set(record.assistantSeq, record.timing);
    }
    if (kind !== "user" && kind !== "assistant" && kind !== "tool-call" && kind !== "tool-result"
      && kind !== "compaction" && kind !== "rewind" && kind !== "model" && kind !== "effort") continue;
    let tool: string | undefined;
    let failed: boolean | undefined;
    let boundary: number | undefined;
    if (kind === "tool-call") {
      tool = toolLabel(event.data.name);
      toolCalls++;
      tools.set(tool, (tools.get(tool) ?? 0) + 1);
    } else if (kind === "tool-result") {
      tool = toolLabel(event.data.name);
      failed = event.data.isError === true;
      if (failed) toolErrors++;
    } else if (kind === "assistant") {
      failed = event.data.stop === "error";
    } else if (kind === "compaction") {
      boundary = count(event.data.throughSeq);
    } else if (kind === "rewind") {
      boundary = count(event.data.toSeq);
    }
    if (timeline.length < MAX_TIMELINE_ROWS) {
      const timing = kind === "assistant" ? timings.get(event.seq) : undefined;
      timeline.push({ seq: event.seq, at: timestamp(event.ts), kind, tool, failed, boundary, timing });
    }
  }
  return {
    scannedEvents: events.length - start,
    sampled: start > 0,
    toolCalls,
    toolErrors,
    topTools: [...tools].sort(([a, ac], [b, bc]) => bc - ac || a.localeCompare(b))
      .slice(0, 8).map(([name, calls]) => ({ name, calls })),
    timeline,
  };
}

const numbers = new Intl.NumberFormat("zh-CN");
const percents = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 });
export const formatCount = (value: number): string => numbers.format(value);
export const formatRatio = (value: number | null): string => value === null ? "—" : percents.format(value);
export const formatCost = (value: number | null): string => value === null ? "—" :
  value > 0 && value < 0.0001 ? "低于 US$0.0001" : `US${dollars.format(value)}`;

export const COMPOSITION_SCOPE = "只估当前分支保留的文本和消息框架，不含系统提示词、工具定义、工具参数、图片和推理块。";

export function formatInsight(insight: Insight): string {
  const { usage, details } = insight;
  const composition = details?.composition;
  const activity = details?.activity;
  const n = formatCount;
  return [
    "### 上下文洞察",
    "",
    composition
      ? `- **当前窗口（消息估算）**：约 ${n(composition.totalTokens)} tokens（用户 / 摘要 ${n(composition.user)}、助手 ${n(composition.assistant)}、工具结果 ${n(composition["tool-result"])}）。${COMPOSITION_SCOPE}`
      : `- **当前窗口**：${details || insight.detailStatus === "too-large" ? "日志超出本地估算上限。" : "暂无已加载明细。"}`,
    `- **全日志累计**：${n(insight.messageCount)} 条用户/助手消息；输入 ${n(usage.promptTokens)}（非缓存 ${n(usage.inputTokens)}、读缓存 ${n(usage.cacheReadTokens)}、写缓存 ${n(usage.cacheWriteTokens)}），输出 ${n(usage.outputTokens)}，合计 ${n(usage.totalTokens)} tokens。`,
    usage.totalTokens === 0 ? "- 暂无计量 token 记录。" : `- **缓存读取占输入**：${formatRatio(usage.cacheReadRatio)}；**费用估算**：${insight.estimatedCostUsd === null ? "不可用" : formatCost(insight.estimatedCostUsd)}。`,
    ...(activity && activity.toolCalls + activity.toolErrors > 0 ? [
      `- **工具活动**（${activity.sampled ? `最近 ${n(activity.scannedEvents)} 条事件` : "全日志"}）：${n(activity.toolCalls)} 次调用，${n(activity.toolErrors)} 条失败结果。${activity.topTools.map(({ name, calls }) => `\`${name}\` × ${n(calls)}`).join("、")}`,
    ] : []),
    "",
    "累计值来自日志（含回退或分叉继承的记录），不代表当前窗口或实际账单。",
  ].join("\n");
}
