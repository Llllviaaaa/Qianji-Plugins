import type { SessionEvent, SessionSummary } from "@qianji/session";
import { sessionId, sessionRow, usageTotals, toolLabel, type PriceCatalog, type SessionRow } from "./metrics.ts";

export const ranges = [1, 7, 30] as const;
export type Range = typeof ranges[number];
export interface Preferences {
  recentSessions?: number;
  defaultRange?: Range;
  timelineMode?: "total" | "delta";
  contextTab?: boolean;
  contextSidebar?: boolean;
  fleetTab?: boolean;
  insightsPage?: boolean;
  captureRequests?: boolean;
}
export const defaults: Required<Preferences> = {
  recentSessions: 30, defaultRange: 30, timelineMode: "total", contextTab: true, contextSidebar: true, fleetTab: true, insightsPage: true, captureRequests: true,
};
export interface DayTotals {
  prompt: number;
  output: number;
  cache: number;
  calls: number;
  users: number;
  pricedCalls: number;
  cost: number;
  tools: Record<string, number>;
}
export interface DashboardSession extends SessionRow {
  group: number;
  coverage: "loaded" | "sampled" | "unloaded" | "fork";
  days: Array<DayTotals & { day: string }>;
}
export interface DashboardResult { sessions: DashboardSession[]; truncated: boolean }
export function coverageLabel({ sessions, truncated }: DashboardResult): string {
  const sampled = sessions.filter((row) => row.coverage === "sampled").length;
  const forks = sessions.filter((row) => row.coverage === "fork").length;
  const loaded = sampled + sessions.filter((row) => row.coverage === "loaded").length;
  return [
    `已加载 ${loaded}/${sessions.length - forks} 个会话`,
    sampled ? `其中 ${sampled} 个仅统计部分记录` : "",
    forks ? `跳过 ${forks} 个分叉` : "",
    truncated ? `仅列出最近 ${sessions.length} 个会话` : "",
  ].filter(Boolean).join(" · ");
}
export const emptyDay = (): DayTotals => ({ prompt: 0, output: 0, cache: 0, calls: 0, users: 0, pricedCalls: 0, cost: 0, tools: {} });
export function utcDay(at: number): string { return Number.isFinite(at) ? new Date(at).toISOString().slice(0, 10) : ""; }
export function aggregate(days: readonly DayTotals[]): DayTotals {
  const totals = emptyDay();
  for (const day of days) {
    for (const key of ["prompt", "output", "cache", "calls", "users", "pricedCalls", "cost"] as const) totals[key] += day[key];
    for (const [tool, count] of Object.entries(day.tools)) totals.tools[tool] = (totals.tools[tool] ?? 0) + count;
  }
  return totals;
}

const DAY = 86_400_000;
export const daysEnding = (days: number, end: string) => Array.from({ length: days }, (_, i) => utcDay(Date.parse(end) - (days - 1 - i) * DAY));
const EVENT_BUDGET = 25_000;
const PER_SESSION_BUDGET = 2_000;
export function buildDashboard(summaries: readonly SessionSummary[], limit: number, peek: (id: string) => readonly SessionEvent[] | undefined, pricing?: PriceCatalog, now = Date.now()): DashboardResult {
  const eligible = summaries.filter((s) => sessionId(s.id) && !s.archived && !s.side);
  const since = daysEnding(56, utcDay(now))[0];
  const end = utcDay(now);
  const groups = new Map<string, number>();
  let budget = EVENT_BUDGET;
  const sessions = eligible.slice(0, limit).map((summary): DashboardSession => {
    if (!groups.has(summary.cwd)) groups.set(summary.cwd, groups.size + 1);
    // Fork logs can contain inherited events; don't silently count them twice.
    const events = summary.forkedFrom ? undefined : peek(summary.id);
    const size = Math.min(events?.length ?? 0, PER_SESSION_BUDGET, budget);
    const coverage = summary.forkedFrom ? "fork" : !events ? "unloaded" : size < events.length ? "sampled" : "loaded";
    budget -= size;
    const days = new Map<string, DayTotals>();
    for (let i = (events?.length ?? 0) - size; events && i < events.length; i++) {
      const event = events[i];
      if (event.type !== "user" && event.type !== "assistant" && event.type !== "tool-call") continue;
      const day = utcDay(Date.parse(event.ts));
      if (!day || day < since || day > end) continue;
      const totals = days.get(day) ?? emptyDay();
      days.set(day, totals);
      if (event.type === "user") totals.users++;
      if (event.type === "tool-call") {
        const tool = toolLabel(event.data.name);
        totals.tools[tool] = (totals.tools[tool] ?? 0) + 1;
      }
      if (event.type !== "assistant") continue;
      const usage = usageTotals(event.data.usage);
      totals.calls++;
      totals.prompt += usage.promptTokens;
      totals.output += usage.outputTokens;
      totals.cache += usage.cacheReadTokens;
      const { provider, model } = event.data.model;
      try {
        if (usage.totalTokens === 0 || (pricing && pricing.resolvePricing(provider, model))) {
          const cost = usage.totalTokens === 0 ? 0 : pricing!.estimateCallCost(provider, model, usage);
          if (Number.isFinite(cost) && cost >= 0) { totals.cost += cost; totals.pricedCalls++; }
        }
      } catch { /* Unpriced usage remains visible. */ }
    }
    return { ...sessionRow(summary, pricing), group: groups.get(summary.cwd)!, coverage, days: [...days].map(([day, totals]) => ({ day, ...totals })) };
  });
  return { sessions, truncated: eligible.length > limit };
}

export interface FleetRow extends SessionRow { role: "self" | "parent" | "child"; depth: number; running: boolean }
export interface FleetResult { sessionId: string; members: FleetRow[]; truncated: boolean }
const FLEET_LIMIT = 32;
export function buildFleet(summaries: readonly SessionSummary[], id: string, running: ReadonlySet<string>, pricing?: PriceCatalog): FleetResult {
  const source = summaries.find((s) => s.id === id);
  const parentId = sessionId(source?.parent?.sessionId);
  const parent = parentId === id ? undefined : summaries.find((s) => s.id === parentId);
  const members: FleetRow[] = [];
  const seen = new Set<string>();
  const graph = new Map<string, SessionSummary[]>();
  for (const item of summaries) {
    const pid = sessionId(item.parent?.sessionId);
    if (!pid || pid === item.id || !sessionId(item.id)) continue;
    const siblings = graph.get(pid) ?? [];
    siblings.push(item);
    graph.set(pid, siblings);
  }
  const add = (summary: SessionSummary, role: FleetRow["role"], depth: number) => {
    if (seen.has(summary.id)) return;
    seen.add(summary.id);
    members.push({ ...sessionRow(summary, pricing), role, depth, running: running.has(summary.id) });
  };
  if (parent) add(parent, "parent", 0);
  if (source) add(source, "self", 0);
  const queue = [{ id, depth: 0 }];
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i];
    for (const child of graph.get(node.id) ?? []) {
      if (seen.has(child.id)) continue;
      if (members.length >= FLEET_LIMIT) return { sessionId: id, members, truncated: true };
      add(child, "child", node.depth + 1);
      queue.push({ id: child.id, depth: node.depth + 1 });
    }
  }
  return { sessionId: id, members, truncated: false };
}
