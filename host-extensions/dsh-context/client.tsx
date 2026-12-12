import type { Context } from "@deepseek-ai/cordis";
import { ChartPie, RefreshCw } from "lucide-react";
import { getActiveSessionSnapshot, openWorkbenchTab, useActiveSession, useHostRpcQuery, type ActiveSessionSnapshot, type HostRpcQueryResult } from "@qianji/client";
import type { BoundRenderSlotFn, SlotSpec } from "@qianji/client-slots";
import { Dialog } from "@qianji/client-primitives";
import { Dashboard, Fleet, Requests } from "./panels.tsx";
import { contextEntries, headerModalTarget, resolveReply, SETTINGS_ID, slashModalTarget, type ReplyLink } from "./interactions.ts";
import { ContextSettings, ContextSettingsButton } from "./preferences.tsx";
import type { Preferences } from "./dashboard.ts";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  COMPOSITION_SCOPE,
  formatCost,
  formatCount as n,
  formatRatio,
  shortId,
  type Activity,
  type Insight,
  type RecentResult,
  type SessionResult,
  type TimelineRow,
} from "./metrics.ts";
import { CSS } from "./styles.ts";

const dayAndTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
const clock = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const eventLabels: Record<TimelineRow["kind"], string> = {
  user: "用户消息",
  assistant: "助手回复",
  "tool-call": "工具调用",
  "tool-result": "工具结果",
  compaction: "上下文压缩",
  rewind: "回退",
  model: "切换模型",
  effort: "调整推理强度",
};
const compositionParts = [
  { key: "user", label: "用户消息 / 摘要" },
  { key: "assistant", label: "助手消息" },
  { key: "tool-result", label: "工具结果" },
] as const;

type PickSession = (id: string) => void;
type RecentRow = RecentResult["sessions"][number];
type Jump = ReplyLink & { sessionId: string; revision: number };
type Listen = (listener: (target: Jump) => void) => () => void;

function Time({ at, short = false }: { at: string; short?: boolean }) {
  if (!at) return <span>—</span>;
  return <time dateTime={at} title={dayAndTime.format(new Date(at))}>{(short ? clock : dayAndTime).format(new Date(at))}</time>;
}

function Refresh({ loading, run }: { loading: boolean; run: () => Promise<void> }) {
  return <button type="button" className="dsh-button" disabled={loading} onClick={() => { void run(); }}>
    <RefreshCw size={13} aria-hidden="true" />{loading ? "读取中…" : "刷新"}
  </button>;
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

function WindowSection({ insight, active, loading, requestDetails }: {
  insight: Insight;
  active?: ActiveSessionSnapshot;
  loading: boolean;
  requestDetails: () => void;
}) {
  const details = insight.details;
  const composition = details?.composition;
  const native = active?.stats?.contextUsage;
  const capacity = native?.contextWindow || active?.model?.contextWindow;
  const knownCapacity = capacity !== undefined && Number.isFinite(capacity) && capacity > 0;
  return <section className="dsh-window" aria-label="当前窗口">
    <div className="dsh-heading"><h3>当前组成</h3></div>
    {native && Number.isFinite(native.tokens) && native.tokens >= 0 && knownCapacity
      ? <p>千机窗口估算：{n(native.tokens)} / {n(capacity)} tokens · {formatRatio(native.tokens / capacity)}</p>
      : knownCapacity && <p className="dsh-muted">模型容量：{n(capacity)} tokens</p>}
    {composition ? <>
      <p className="dsh-window-size"><strong>约 {n(composition.totalTokens)}</strong> tokens <span className="dsh-muted">消息构成估算</span></p>
      {composition.totalTokens > 0 && <div className="dsh-allocation" aria-hidden="true">
        {compositionParts.map(({ key }) => composition[key] > 0 && (
          <span key={key} data-part={key} style={{ flexGrow: composition[key] }} />
        ))}
      </div>}
      <dl className="dsh-composition">
        {compositionParts.map(({ key, label }) => <div key={key}>
          <dt><span className="dsh-swatch" data-part={key} aria-hidden="true" />{label}</dt>
          <dd>{n(composition[key])}</dd>
        </div>)}
      </dl>
      {details.compactedThrough !== null && <p className="dsh-muted">已压缩至事件 #{details.compactedThrough}，估算包含保留在窗口里的摘要。</p>}
      <details className="dsh-muted"><summary>估算范围</summary>{COMPOSITION_SCOPE}</details>
    </> : insight.detailStatus === "unloaded" ? <>
      <p className="dsh-muted">此会话未载入，只显示累计统计。查看构成与事件需读取该会话的日志。</p>
      <button type="button" className="dsh-button" disabled={loading} onClick={requestDetails}>读取会话明细</button>
    </> : <p className="dsh-muted">日志超出估算上限，未计算窗口大小。</p>}
  </section>;
}

function Billing({ insight }: { insight: Insight }) {
  const { usage } = insight;
  return <section className="dsh-section dsh-card" aria-label="全日志累计">
    <div className="dsh-heading"><h3>会话用量</h3><strong>{n(usage.totalTokens)} tokens</strong></div>
    <dl className="dsh-stats">
      <Stat label="输入合计">{n(usage.promptTokens)}</Stat>
      <Stat label="输出">{n(usage.outputTokens)}</Stat>
      <Stat label="非缓存输入">{n(usage.inputTokens)}</Stat>
      <Stat label="写入缓存">{n(usage.cacheWriteTokens)}</Stat>
      <Stat label="读取缓存">{n(usage.cacheReadTokens)}</Stat>
      <Stat label="缓存读取占输入">{formatRatio(usage.cacheReadRatio)}</Stat>
      <Stat label="对话消息">{n(insight.messageCount)} 条</Stat>
      <Stat label="估算费用">{insight.estimatedCostUsd === null ? "不可用" : formatCost(insight.estimatedCostUsd)}</Stat>
    </dl>
    <p className="dsh-muted">{usage.totalTokens === 0 ? "暂无计量 token 记录。" : "含回退和分叉继承的记录。"}</p>
  </section>;
}

function ActivitySection({ activity, jump }: { activity: Activity; jump?: Jump }) {
  const [kind, setKind] = useState<TimelineRow["kind"] | "all">("all");
  const target = useRef<HTMLLIElement>(null);
  const matchedSeq = jump && resolveReply(activity.timeline, jump);
  useLayoutEffect(() => {
    if (!matchedSeq) return;
    const frame = requestAnimationFrame(() => target.current?.scrollIntoView({ block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [jump, matchedSeq]);
  const filtered = activity.timeline.filter((row) => kind === "all" || kind === row.kind);
  return <section className="dsh-section dsh-card dsh-events-card" aria-label="工具与事件">
    <div className="dsh-heading"><h3>上下文事件</h3><label>类型 <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="all">全部</option>{Object.entries(eventLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
    <p className="dsh-muted">{activity.sampled ? `最近 ${n(activity.scannedEvents)} 条事件` : "全日志"}内：{n(activity.toolCalls)} 次工具调用，{n(activity.toolErrors)} 条失败结果。含已回退的活动。</p>
    {activity.topTools.length > 0 && <ul className="dsh-tools" aria-label="调用最多的工具">
      {activity.topTools.map(({ name, calls }) => <li key={name}>{name} <strong>×{n(calls)}</strong></li>)}
    </ul>}
    {filtered.length === 0 ? <p className="dsh-muted">保留的事件中没有匹配记录。</p> : <details className="dsh-events" open={Boolean(matchedSeq)}>
      <summary>显示 {filtered.length} / {activity.timeline.length} 条近期事件（由新到旧）</summary>
      <ol className="dsh-timeline">
        {filtered.map(({ seq, at, kind, tool, failed, boundary, timing }) => <li key={seq} ref={matchedSeq === seq ? target : undefined} aria-current={matchedSeq === seq ? "true" : undefined}>
          <span className="dsh-muted dsh-tick"><Time at={at} short /> <span>#{seq}</span></span>
          <span>{eventLabels[kind]}{tool ? `：${tool}` : ""}{boundary !== undefined ? `至 #${boundary}` : ""}
            {failed && <strong className="dsh-failed"> 失败</strong>}
          </span>
          {timing && <span className="dsh-muted dsh-tick">
            {timing.ttftMs !== undefined && <span>首 token {n(timing.ttftMs)} ms</span>}
            {timing.turnDurationMs !== undefined && <span>本轮 {n(timing.turnDurationMs)} ms</span>}
          </span>}
        </li>)}
      </ol>
    </details>}
  </section>;
}

function Relations({ insight, recent, select }: { insight: Insight; recent: RecentRow[]; select: PickSession }) {
  const { parentId, forkedFromId } = insight;
  const children = recent.filter((row) => row.parentId === insight.id);
  const parent = recent.find((row) => row.id === parentId);
  const source = recent.find((row) => row.id === forkedFromId);
  const childCount = recent.find((row) => row.id === insight.id)?.childCount ?? children.length;
  if (!parentId && !forkedFromId && childCount === 0) return null;
  return <section className="dsh-relations" aria-label="关联会话">
    {parentId && <button type="button" className="dsh-button" onClick={() => select(parentId)}>
      父会话：{parent?.title ?? shortId(parentId)}
    </button>}
    {forkedFromId && <button type="button" className="dsh-button" onClick={() => select(forkedFromId)}>
      分叉来源：{source?.title ?? shortId(forkedFromId)}
    </button>}
    {children.slice(0, 5).map(({ id, title }) => <button type="button" className="dsh-button" key={id} onClick={() => select(id)}>
      子会话：{title}
    </button>)}
    {childCount > Math.min(children.length, 5) && <span className="dsh-muted">共 {n(childCount)} 个直接子会话，仅列出部分近期记录。</span>}
  </section>;
}

function SessionPane({ id, active, recent, select, modal = false, jump }: {
  id: string;
  active?: ActiveSessionSnapshot;
  recent: RecentRow[];
  select: PickSession;
  modal?: boolean;
  jump?: Jump;
}) {
  const [loadDetails, setLoadDetails] = useState(false);
  const params = useMemo(() => ({ sessionId: id, loadDetails }), [id, loadDetails]);
  const query = useHostRpcQuery<SessionResult>("dsh_context.session", params);
  const { refetch } = query;
  const busy = Boolean(active?.isStreaming || active?.isCompacting);
  const wasBusy = useRef(busy);
  useEffect(() => {
    // Snapshot again when a run settles, not on every streamed token.
    if (wasBusy.current && !busy) void refetch();
    wasBusy.current = busy;
  }, [busy, refetch]);
  const insight = query.data?.insight?.id === id ? query.data.insight : null;
  return <section className={modal ? "dsh-section" : "dsh-section dsh-session"} aria-label={active ? "当前会话" : "所选会话"} aria-busy={query.loading}>
    <div className="dsh-heading">
      <h2>{active ? "当前会话" : "所选会话"}{insight && <span className="dsh-muted"> · {shortId(id)} · <Time at={insight.updatedAt} /></span>}</h2>
      <Refresh loading={query.loading} run={query.refetch} />
    </div>
    {query.error && <p className="dsh-failed" role="alert">无法读取会话。请刷新重试。</p>}
    {query.loading && <p className="dsh-muted" role="status">正在读取会话…</p>}
    {!query.loading && !query.error && query.data && !insight && <p className="dsh-muted">未找到此会话，可能已删除。</p>}
    {jump && insight && !resolveReply(insight.details?.activity.timeline ?? [], jump) &&
      <p className="dsh-muted" role="status">近期事件中无法定位这条回复，以下是当前会话的统计。</p>}
    {insight && <>
      {!modal && <Relations insight={insight} recent={recent} select={select} />}
      <WindowSection insight={insight} active={active} loading={query.loading} requestDetails={() => {
        if (loadDetails) void refetch();
        else setLoadDetails(true);
      }} />
      {!modal && <Billing insight={insight} />}
    </>}
    <Requests id={id} timeline={!modal} />
    {!modal && insight?.details && <ActivitySection activity={insight.details.activity} jump={jump} />}
  </section>;
}

function Explorer({ active, recent, sidebar, jump, onFleet }: { active: ActiveSessionSnapshot; recent: HostRpcQueryResult<RecentResult>; sidebar: boolean; jump?: Jump; onFleet?: () => void }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [visibleRows, setVisibleRows] = useState(12);
  const heading = useRef<HTMLHeadingElement>(null);
  const select = (id: string | null) => {
    setChosen(id === active.sessionId ? null : id);
    heading.current?.focus();
  };
  const target = chosen ?? active.sessionId;
  const current = target !== null && target === active.sessionId;
  const rows = recent.data?.sessions ?? [];
  return <div className="dsh-explorer" data-qj-plugin="dsh-context">
    <header className="dsh-heading dsh-masthead">
      <h1 tabIndex={-1} ref={heading}><ChartPie size={17} aria-hidden="true" /> 上下文</h1>
      <div className="dsh-filters">{onFleet && current && <button type="button" className="dsh-button" onClick={onFleet}>Agent 网络</button>}<ContextSettingsButton /></div>
      {chosen && !current && <button className="dsh-button" type="button" onClick={() => select(null)}>
        {active.sessionId ? "返回当前会话" : "取消查看"}
      </button>}
    </header>
    {target ? <SessionPane key={target} id={target} active={current ? active : undefined} recent={rows} select={select} jump={current ? jump : undefined} /> : (
      <p className="dsh-muted">开始对话后可查看当前窗口，也可从下方选择一个会话。</p>
    )}
    {sidebar && target && <InlineFleet key={target} id={target} />}
    <section className="dsh-section" aria-label="近期会话" aria-busy={recent.loading}>
      <div className="dsh-heading"><h2>近期会话</h2><Refresh loading={recent.loading} run={recent.refetch} /></div>
      {recent.error && <p className="dsh-failed" role="alert">无法读取近期会话。请刷新重试。</p>}
      {recent.loading && <p className="dsh-muted" role="status">正在读取近期会话…</p>}
      {recent.data && rows.length === 0 && !recent.error && !recent.loading && <p className="dsh-muted">没有未归档的近期会话。</p>}
      {rows.length > 0 && <>
        <p className="dsh-muted">按更新时间排列，显示各会话全日志累计。费用仅在本地定价完整时显示。</p>
        <ul className="dsh-recent">
          {rows.slice(0, visibleRows).map((row) => <li key={row.id}>
            <button type="button" className="dsh-recent-row" aria-pressed={row.id === target} onClick={() => select(row.id)}>
              <span className="dsh-row-title">{row.title}</span>
              <span className="dsh-muted"><Time at={row.updatedAt} /> / {n(row.messageCount)} 条消息</span>
              <span>{n(row.usage.totalTokens)} tokens{row.estimatedCostUsd !== null && ` / 费用估算 ${formatCost(row.estimatedCostUsd)}`}</span>
              {(row.parentId || row.forkedFromId || row.childCount > 0) && <span className="dsh-muted dsh-row-links">
                {row.parentId && <span>父会话 {shortId(row.parentId)}</span>}
                {row.forkedFromId && <span>分叉自 {shortId(row.forkedFromId)}</span>}
                {row.childCount > 0 && <span>{n(row.childCount)} 个直接子会话</span>}
              </span>}
            </button>
          </li>)}
        </ul>
        {visibleRows < rows.length ? <button className="dsh-button" type="button" onClick={() => setVisibleRows((value) => value + 12)}>
          再显示 {Math.min(12, rows.length - visibleRows)} 个会话
        </button> : recent.data?.hasMore && <p className="dsh-muted">已显示设置允许的最近 {rows.length} 个会话。</p>}
      </>}
    </section>
  </div>;
}

function InlineFleet({ id }: { id: string }) {
  // Only start polling after the user opens this inline group.
  const [open, setOpen] = useState(false);
  return <details className="dsh-section dsh-inline-fleet" onToggle={(event: { currentTarget: HTMLDetailsElement }) => setOpen(event.currentTarget.open)}><summary>Agent 网络</summary>{open && <Fleet id={id} inline />}</details>;
}

function Panel({ sidebar = false, jump, onFleet }: { sidebar?: boolean; jump?: Jump; onFleet?: () => void }) {
  const active = useActiveSession();
  const recent = useHostRpcQuery<RecentResult>("dsh_context.insights");
  return <Explorer key={active.sessionId ?? "no-session"} active={active} recent={recent} sidebar={sidebar} jump={active.sessionId === jump?.sessionId ? jump : undefined} onFleet={onFleet} />;
}

declare module "@qianji/client-slots" {
  interface SlotMap {
    "dsh-context.acp": SlotSpec<{}, "single", "session">;
  }
}

type Tab = "chat" | "context" | "fleet" | "acp";
const tabTitles: Record<Tab, string> = { chat: "聊天", context: "上下文", fleet: "编队", acp: "ACP Context" };

function ConversationTabs({ sessionId, entries, acp, renderSlot, listen }: {
  sessionId: string;
  entries: ReturnType<typeof contextEntries>;
  acp: boolean;
  renderSlot: BoundRenderSlotFn;
  listen: Listen;
}) {
  const id = useId();
  const [chosen, choose] = useState<Tab>("chat");
  const [jump, setJump] = useState<Jump>();
  useEffect(() => listen((event) => {
    if (!entries.sidebarContext && entries.conversationContext && event.sessionId === sessionId) {
      setJump(event); choose("context");
    }
  }), [entries, listen, sessionId]);
  const tabs: Tab[] = ["chat"];
  if (entries.conversationContext) tabs.push("context");
  if (entries.conversationFleet) tabs.push("fleet");
  if (acp) tabs.push("acp");
  const active = tabs.includes(chosen) ? chosen : "chat";
  return <>
    <div className="dsh-header-entries" role="tablist" aria-label="会话视图" onKeyDown={(event) => {
      const index = tabs.indexOf(active);
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 :
        event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length :
        event.key === "ArrowRight" ? (index + 1) % tabs.length : -1;
      if (next === -1) return;
      event.preventDefault();
      setJump(undefined); choose(tabs[next]);
      event.currentTarget.children[next]?.focus();
    }}>
      {tabs.map((tab) => <button type="button" key={tab} id={`${id}-${tab}`} role="tab"
        aria-selected={active === tab} tabIndex={active === tab ? 0 : -1}
        aria-controls={active === tab && tab !== "chat" ? id : undefined}
        onClick={() => { setJump(undefined); choose(tab); }}>{tabTitles[tab]}</button>)}
    </div>
    {active !== "chat" && <section id={id} key={active} className="dsh-tab-panel" role="tabpanel" tabIndex={0} aria-labelledby={`${id}-${active}`}>
      {active === "context" ? <Panel jump={jump} onFleet={entries.conversationFleet ? () => choose("fleet") : undefined} /> : active === "fleet" ? <Fleet id={sessionId} onChat={() => choose("chat")} /> : renderSlot("dsh-context.acp")}
    </section>}
  </>;
}

export const name = "dsh-context-client";
export const inject = ["composerService", "styles", "slots"];

export function apply(ctx: Context, config: Preferences = {}): void {
  ctx.styles.inject(CSS, "panel");
  const entries = contextEntries(config);
  let modal: string | null = null;
  const listeners = new Set<() => void>();
  const change = (next: string | null) => {
    modal = next;
    for (const listener of listeners) listener();
  };
  const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
  function Overlay() {
    const current = useSyncExternalStore(subscribe, () => modal);
    const active = useActiveSession();
    useEffect(() => { if (current && active.sessionId !== current) change(null); }, [current, active.sessionId]);
    const shown = current && current === active.sessionId ? current : null;
    return <Dialog open={Boolean(shown)} onOpenChange={(open) => { if (!open) change(null); }} title="上下文 · Context" description="当前组成与最近模型请求">
      {shown && <div className="dsh-explorer dsh-dialog" data-qj-plugin="dsh-context" key={shown}>
        <SessionPane id={shown} active={active} modal recent={[]} select={() => {}} />
      </div>}
    </Dialog>;
  }
  let pending: Jump | undefined;
  let revision = 0;
  const jumpListeners = new Set<(target: Jump) => void>();
  const listen: Listen = (listener) => { jumpListeners.add(listener); return () => { jumpListeners.delete(listener); }; };
  function SidebarContext() {
    const [jump, setJump] = useState<Jump | undefined>(() => pending);
    useLayoutEffect(() => listen(setJump), []);
    useEffect(() => { if (pending === jump) pending = undefined; }, [jump]);
    return <Panel key={jump?.revision ?? 0} sidebar jump={jump} />;
  }
  ctx.effect(() => () => { modal = null; pending = undefined; listeners.clear(); jumpListeners.clear(); });
  if (entries.sidebarContext || entries.conversationContext) ctx.slots.register("conversation.message.actions", {
    id: "dsh-context:jump", order: 25,
    component: ({ message, sessionId }) => {
      if (message.role !== "assistant" || message.isStreaming || sessionId !== getActiveSessionSnapshot().sessionId) return null;
      const seq = Number(/^host-(\d+)$/.exec(message.id)?.[1]);
      return <button type="button" className="dshc-action" title="在上下文视图中查看此轮" aria-label="在上下文视图中查看此轮" onClick={() => {
        if (sessionId !== getActiveSessionSnapshot().sessionId) return;
        const target = { sessionId, seq: Number.isSafeInteger(seq) && seq > 0 ? seq : undefined, timestamp: message.timestamp, revision: ++revision };
        if (entries.sidebarContext) { pending = target; openWorkbenchTab("dsh-context-panel"); }
        for (const listener of jumpListeners) listener(target);
      }}>
        <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden="true" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><path d="M2.5 4H14M2.5 8H11M2.5 12H8" /></svg>
      </button>;
    },
  });
  ctx.slots.register("shell.modals", { id: "dsh-context:dialog", component: () => <Overlay /> });
  ctx.composerService.registerSlashInterceptor({
    id: "dsh-context:slash",
    onSlashCommand(name, rawArgs, scope) {
      if (name.toLowerCase() !== "context") return false;
      const id = slashModalTarget(name, rawArgs, scope.sessionFile, getActiveSessionSnapshot());
      if (!id) return false;
      change(id);
      return true;
    },
  });
  if (entries.sidebarContext) ctx.slots.register("workbench.panes", {
    id: "dsh-context-panel", key: "dsh-context-panel",
    meta: { label: "上下文 · Context", icon: <ChartPie size={13} aria-hidden="true" /> },
    component: ({ active }) => active ? <SidebarContext /> : null,
  });
  if (entries.conversationContext || entries.conversationFleet) ctx.slots.register("conversation.header", {
    id: "dsh-context:conversation-entries", order: 20,
    children: { "dsh-context.acp": { kind: "single", scope: "session" } },
    component: ({ sessionId, renderSlot }) => {
      const active = useActiveSession();
      if (!headerModalTarget(sessionId, active.sessionId)) return null;
      const acp = Boolean(ctx.slots.inspectSlot("dsh-context.acp").winner);
      return <ConversationTabs key={sessionId} sessionId={sessionId} entries={entries} acp={acp} renderSlot={renderSlot} listen={listen} />;
    },
  });
  if (entries.insights) ctx.slots.register("hub.pages", {
    id: "dsh-context-insights", key: "dsh-context-insights",
    meta: { label: "上下文洞察", icon: <ChartPie size={14} aria-hidden="true" /> },
    component: () => <Dashboard />,
  });
  ctx.slots.register("settings.pages", {
    id: SETTINGS_ID, key: `plugin:${SETTINGS_ID}`,
    meta: { label: "上下文偏好设置", subtitle: "会话入口、洞察和请求浏览器", icon: <ChartPie size={15} aria-hidden="true" /> },
    component: ({ cwd }) => <ContextSettings cwd={cwd ?? ""} />,
  });
}
