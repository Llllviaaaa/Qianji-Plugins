import { sessionId } from "./metrics.ts";
import { defaults, type DashboardSession, type Preferences } from "./dashboard.ts";

export const SETTINGS_ID = "dsh-context";

// The dashboard is newest first. A session updated after the selected day can
// still contain earlier events. Never attribute a log to its modification date.
export function recentUsageBatch(
  sessions: readonly Pick<DashboardSession, "coverage" | "updatedAt" | "id">[],
  from: string,
  skipped: ReadonlySet<string>,
) {
  return sessions.filter((s) => s.coverage === "unloaded" && s.updatedAt.slice(0, 10) >= from
    && sessionId(s.id) && !skipped.has(s.id)).slice(0, 5).map((s) => s.id);
}

export type ReplyLink = { seq?: number; timestamp: number };

export function resolveReply(rows: readonly { kind: string; seq: number; at: string }[], link: ReplyLink): number | undefined {
  // A completed live reply keeps its transient stream ID but takes the committed event time.
  // Never choose by proximity, ordinal position, or the latest available request.
  const matches = rows.filter((item) => item.kind === "assistant" && (
    link.seq !== undefined ? item.seq === link.seq : Date.parse(item.at) === link.timestamp
  ));
  return matches.length === 1 ? matches[0].seq : undefined;
}

export interface SessionLink {
  sessionId?: string;
  id?: string;
  cwd?: string;
  file?: string;
  name?: string;
  firstMessage?: string;
  archived?: boolean;
  side?: boolean;
}

// The sidebar uses the frontend's (cwd, harness:<id>) pair. Child sessions may
// be missing from that list, so also accept an exact, live Host catalog match.
export function sessionRoute(id: string, rows: readonly SessionLink[]) {
  if (!sessionId(id)) return;
  const row = rows.find((item) => (item.sessionId ?? item.id) === id && !item.side && !item.archived);
  if (!row || typeof row.cwd !== "string" || !row.cwd.trim()) return;
  const file = `harness:${id}`;
  if (row.file !== undefined && row.file !== file) return;
  return { kind: "session" as const, cwd: row.cwd, file };
}

// One policy for visible contributions; slash and Preferences are always available.
export function contextEntries(prefs: Preferences) {
  return {
    conversationContext: prefs.contextTab !== false,
    conversationFleet: prefs.fleetTab !== false,
    sidebarContext: prefs.contextSidebar !== false,
    insights: prefs.insightsPage !== false,
  };
}

export function normalizePreferences(prefs: Preferences = {}): Required<Preferences> {
  const caps = prefs.recentSessions;
  const { conversationContext, conversationFleet, sidebarContext, insights } = contextEntries(prefs);
  return {
    contextTab: conversationContext,
    contextSidebar: sidebarContext,
    fleetTab: conversationFleet,
    insightsPage: insights,
    captureRequests: prefs.captureRequests !== false,
    recentSessions: typeof caps === "number" && Number.isFinite(caps) ? Math.min(200, Math.max(5, Math.trunc(caps))) : defaults.recentSessions,
    defaultRange: prefs.defaultRange === 1 || prefs.defaultRange === 7 ? prefs.defaultRange : defaults.defaultRange,
    timelineMode: prefs.timelineMode === "delta" ? "delta" : defaults.timelineMode,
  };
}

export function headerModalTarget(slotSessionId: string, activeSessionId: string | null): string | undefined {
  // This global modal follows the main chat; for side chat avoid selecting a
  // different session even if the header tree is reused by its pane.
  return slotSessionId === activeSessionId ? sessionId(slotSessionId) : undefined;
}

/** Only claim the unqualified command in the main session composer. The host
 * resolves IDs for headless, `print`, and separate/secondary composers. */
export function slashModalTarget(command: string, args: string, invokingFile: string | null, active: { sessionId: string | null; sessionFile: string | null }): string | undefined {
  if (command.toLowerCase() !== "context" || args.trim() || !invokingFile || invokingFile !== active.sessionFile) return;
  return sessionId(active.sessionId);
}
