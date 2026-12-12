import { callHostRpc, showToast, useFrontendService, useHostRpcQuery, usePluginConfig } from "@qianji/client";
import { recentUsageBatch, sessionRoute, type SessionLink } from "./interactions.ts";
import { ContextSettingsButton } from "./preferences.tsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { aggregate, coverageLabel, daysEnding, defaults, emptyDay, ranges, utcDay, type DashboardResult, type FleetResult, type Preferences, type Range } from "./dashboard.ts";
import { formatCost, formatCount as n, formatRatio, type SessionResult } from "./metrics.ts";
import { categories, groupSteps, MAX_REQUESTS, mergeRequests, sumParts, type Category, type RequestDelta, type RequestResult } from "./requests.ts";

const labels: Record<Category, string> = { system: "系统提示", tools: "工具定义", user: "用户消息", injected: "注入上下文", assistant: "助手回复", "tool-result": "工具结果" };
const shortCount = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });
const signed = (value: number) => value > 0 ? `+${n(value)}` : n(value);
const measured = (value?: number) => value === undefined ? "未报告" : n(value);
export function usePreferences() { return usePluginConfig<Preferences>("dsh-context", defaults); }

function useRequestRows(id: string) {
  const [state, setState] = useState<{ data: RequestResult; error: boolean }>();
  useEffect(() => {
    let live = true;
    let busy = false;
    let cursor = "";
    const poll = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const reply = await callHostRpc<RequestDelta>("dsh_context.requests", { sessionId: id, cursor });
        if (!live || reply.sessionId !== id) return;
        cursor = reply.cursor;
        setState((prev) => {
          const data = mergeRequests(prev?.data, reply);
          return prev && !prev.error && (data === prev.data || (prev.data.sessionId === id && !prev.data.rows.length && !data.rows.length))
            ? prev : { data, error: false };
        });
      } catch {
        if (live) setState((prev) => ({ data: prev?.data.sessionId === id ? prev.data : { sessionId: id, rows: [] }, error: true }));
      } finally { busy = false; }
    };
    void poll();
    const timer = window.setInterval(poll, 2_500);
    document.addEventListener("visibilitychange", poll);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [id]);
  const scoped = state?.data.sessionId === id ? state : undefined;
  return { data: scoped?.data, error: scoped?.error, loading: !scoped };
}

export function Requests({ id, timeline = true }: { id: string; timeline?: boolean }) {
  const prefs = usePreferences();
  const query = useRequestRows(id);
  const rows = query.data?.sessionId === id ? query.data.rows : [];
  const [mode, setMode] = useState<"total" | "delta" | null>(null);
  const display = mode ?? (prefs.timelineMode === "delta" ? "delta" : "total");
  const [selection, setSelection] = useState<number | null>(null);
  const [category, setCategory] = useState<Category | "all">("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("position");
  const [hover, setHover] = useState<number | null>(null);
  const row = rows.find((r) => r.id === (hover ?? selection)) ?? rows.at(-1);
  const prior = row ? rows[rows.indexOf(row) - 1] : undefined;
  const items = (row?.items ?? []).filter((item) => (category === "all" || item.category === category)
    && `${item.label ?? labels[item.category]} #${item.position}`.toLowerCase().includes(search.trim().toLowerCase()));
  if (sort === "size") items.sort((a, b) => b.tokens - a.tokens || a.position - b.position);
  const steps = groupSteps(rows, display);
  const max = Math.max(1, ...steps.map((step) => Math.abs(step.value ?? 0)));
  const negative = display === "delta" && steps.some((step) => (step.value ?? 0) < 0);
  const statuses: Record<string, string> = { pending: "进行中", interrupted: "已中断", stop: "完成", length: "已达上限", "tool-use": "调用工具", refusal: "拒绝", error: "失败", aborted: "已取消" };
  return <>
    {timeline && <section className="dsh-section dsh-card">
      <div className="dsh-heading"><h2>上下文趋势</h2><label>显示 <select value={display} onChange={(e) => setMode(e.target.value === "delta" ? "delta" : "total")}><option value="total">总量</option><option value="delta">增量</option></select></label></div>
      {steps.length === 0 && <p className="dsh-muted">暂无请求</p>}
      {steps.length > 0 && <div className="dsh-step-scroll" aria-label="选取模型请求" onMouseLeave={() => setHover(null)}>
        {steps.map(({ row: step, value }) => <button type="button" className="dsh-step" key={step.id} aria-pressed={selection === step.id} onMouseEnter={() => setHover(step.id)} onFocus={() => setHover(step.id)} onBlur={() => setHover(null)} aria-label={`请求 ${step.id}，${value === null ? "无可比较基线" : `${signed(value)} tokens`}`} title={`${new Date(step.at).toLocaleString()} · ${value === null ? "—" : signed(value)} tokens`} onClick={() => setSelection(selection === step.id ? null : step.id)}>
          <span className="dsh-track" data-split={negative}>
            <span className="dsh-stick" data-negative={value !== null && value < 0} style={{ height: `${Math.max(2, Math.abs(value ?? 0) / max * (negative ? 25 : 50))}px` }}>
              {display === "total" && categories.map((key) => step.parts[key] > 0 && <i key={key} data-part={key} style={{ flexGrow: step.parts[key] }} />)}
            </span>
          </span>#{step.id}
        </button>)}
      </div>}
    </section>}
    <section className="dsh-section dsh-browser dsh-card">
      <div className="dsh-heading"><h2>上下文浏览器</h2>{rows.length > 0 && <label>请求 <select value={selection !== null && rows.some((r) => r.id === selection) ? String(selection) : ""} onChange={(e) => setSelection(e.target.value ? Number(e.target.value) : null)}><option value="">当前</option>{[...rows].reverse().map((r) => <option key={r.id} value={r.id}>#{r.id} · {new Date(r.at).toLocaleTimeString()}</option>)}</select></label>}</div>
      <p className="dsh-muted" title="只估算文本及消息结构。图片、工具参数与结果正文、推理内容不计入。">保留最近 {MAX_REQUESTS} 个请求的结构，不记录正文。</p>
      {query.error && <p role="alert" className="dsh-failed">无法读取请求记录。</p>}
      {!row && !query.error && <p className="dsh-muted">{query.loading ? "读取中…" : "暂无记录。新请求完成后可在这里查看。"}</p>}
      {row && <>
        {selection !== null && !rows.some((r) => r.id === selection) && <p className="dsh-muted">固定的请求已被淘汰，已显示最新请求。</p>}
        <p><strong>#{row.id} · 约 {n(sumParts(row.parts))} tokens</strong> · {statuses[row.reason] ?? row.reason}{row.durationMs !== null && ` · ${n(row.durationMs)} ms`} · {row.attempts} 次尝试</p>
        <p className="dsh-muted">{row.actual ? `输入 ${measured(row.actual.promptTokens)} · 非缓存 ${measured(row.actual.inputTokens)} · 读缓存 ${measured(row.actual.cacheReadTokens)} · 写缓存 ${measured(row.actual.cacheWriteTokens)} · 输出 ${measured(row.actual.outputTokens)}` : "暂无模型用量报告"}</p>
        {row.toolDefinitions > 0 && <p className="dsh-muted">{row.toolDefinitions} 项工具定义大小未知，未计入趋势和估算总量。</p>}
        {row.partial && <p className="dsh-muted">超出扫描预算，估算只覆盖请求前段。</p>}
        <div className="dsh-allocation" aria-hidden="true">{categories.map((key) => row.parts[key] > 0 && <span key={key} data-part={key} style={{ flexGrow: row.parts[key] }} />)}</div>
        <div className="dsh-filters"><button className="dsh-button" aria-pressed={category === "all"} onClick={() => setCategory("all")}>全部</button>{categories.map((key) => <button key={key} className="dsh-button" aria-pressed={category === key} onClick={() => setCategory(category === key ? "all" : key)}><span className="dsh-swatch" data-part={key} />{labels[key]} {key === "tools" && row.toolDefinitions ? "未知" : n(row.parts[key])}{prior && !prior.partial && !row.partial && !(key === "tools" && (row.toolDefinitions || prior.toolDefinitions)) ? ` (${signed(row.parts[key] - prior.parts[key])})` : ""}</button>)}</div>
        <div className="dsh-filters"><input aria-label="筛选请求组成" placeholder="搜索类别、工具或位置" value={search} onChange={(e) => setSearch(e.target.value)} /><label>排序 <select value={sort} onChange={(e) => setSort(e.target.value)}><option value="position">请求顺序</option><option value="size">估计大小</option></select></label></div>
        {row.omittedItems > 0 && <p className="dsh-muted">已省略 {row.omittedItems} 项，保留末尾条目。</p>}
        {items.length === 0 && <p className="dsh-muted">没有匹配条目。</p>}
        {items.length > 0 && <ol className="dsh-items">{items.map((item) => <li key={item.position}><details><summary>#{item.position} · {item.label ?? labels[item.category]} · {item.tokens ? `约 ${n(item.tokens)} tokens` : "未估算大小"}</summary><p className="dsh-muted">{labels[item.category]} · {item.blocks} 个块 · 隐去 {item.withheld} 个块的正文</p></details></li>)}</ol>}
      </>}
    </section>
  </>;
}

function useSessionLinks() {
  const service = useFrontendService("sessionService");
  const nav = useFrontendService("navigationService");
  const serial = useRef(0);
  useEffect(() => () => { serial.current++; }, []);
  const sidebar = () => {
    const rows = service?.getSnapshot().sessions;
    return Array.isArray(rows) ? rows as SessionLink[] : [];
  };
  // Reuse short titles already visible to the renderer, with no new data in the plugin RPC.
  const names = new Map(sidebar().map((row) => {
    const preview = row.firstMessage?.trim().split(/\r?\n/, 1)[0];
    const label = row.name?.trim() || (preview && !/^(?:https?:|[A-Za-z]:|[<\/\\])/i.test(preview) ? preview.slice(0, 60) : "");
    return [row.sessionId, label];
  }));
  const title = (session: { id: string; title: string }) => names.get(session.id)?.trim() || session.title;
  const openSession = async (id: string) => {
    const request = ++serial.current;
    if (typeof nav?.navigate !== "function") return showToast("此版本无法从洞察页切换会话。", "warning");
    try {
      const route = sessionRoute(id, sidebar()) ?? sessionRoute(id, (await callHostRpc<{ sessions: SessionLink[] }>("session.list")).sessions);
      if (request !== serial.current) return;
      if (!route) return showToast("会话已不可用，请刷新后重试。", "warning");
      nav.navigate(route);
    } catch { if (request === serial.current) showToast("无法打开此会话。", "error"); }
  };
  return { openSession, title };
}

export function Dashboard() {
  const prefs = usePreferences();
  const { openSession, title } = useSessionLinks();
  const [customRange, setRange] = useState<Range | null>(null);
  const [day, setDay] = useState("");
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState(0);
  const [tool, setTool] = useState("");
  const [sort, setSort] = useState("recent");
  const today = utcDay(Date.now());
  const range = customRange ?? (prefs.defaultRange === 1 || prefs.defaultRange === 7 ? prefs.defaultRange : 30);
  const from = day || daysEnding(range, today)[0];
  const to = day || today;
  const query = useHostRpcQuery<DashboardResult>("dsh_context.dashboard");
  const sessions = query.data?.sessions ?? [];
  const [reading, setReading] = useState(false);
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const ongoing = useRef<AbortController | null>(null);
  useEffect(() => () => ongoing.current?.abort(), []);
  const batch = recentUsageBatch(sessions, from, skipped);
  const loadRecent = async () => {
    if (ongoing.current || !batch.length) return;
    const controller = new AbortController();
    ongoing.current = controller;
    setReading(true);
    const failed = new Set<string>();
    try {
      for (const sessionId of batch) {
        if (controller.signal.aborted) return;
        try {
          const { insight } = await callHostRpc<SessionResult>("dsh_context.session", { sessionId, loadDetails: true });
          if (insight?.detailStatus !== "loaded") failed.add(sessionId);
        } catch { failed.add(sessionId); }
      }
      if (controller.signal.aborted) return;
      if (failed.size) setSkipped((prev) => new Set([...prev, ...failed]));
      await query.refetch();
    } catch {
      if (!controller.signal.aborted) showToast("无法刷新用量，请稍后重试。", "warning");
    } finally {
      ongoing.current = null;
      if (!controller.signal.aborted) setReading(false);
    }
  };
  const unavailable = !query.data || (sessions.length > 0 && sessions.every((s) => s.coverage === "unloaded" || s.coverage === "fork"));
  const metric = (value: number) => unavailable ? "—" : n(value);
  const allDays = daysEnding(56, today);
  const ledger = useMemo(() => {
    const map = new Map<string, ReturnType<typeof emptyDay>[]>();
    for (const session of sessions) for (const d of session.days) {
      const list = map.get(d.day) ?? [];
      list.push(d); map.set(d.day, list);
    }
    return new Map([...map].map(([date, totals]) => [date, aggregate(totals)]));
  }, [sessions]);
  const max = Math.max(1, ...[...ledger.values()].map((sum) => sum.prompt + sum.output));
  const week = allDays.slice(-7);
  const weekTotals = week.map((date) => ledger.get(date));
  const maxWeek = Math.max(1, ...weekTotals.map((sum) => sum ? sum.prompt + sum.output : 0));
  const maxCost = Math.max(0.000001, ...weekTotals.map((sum) => sum && sum.calls === sum.pricedCalls ? sum.cost : 0));
  const selectedDays = (daily: NonNullable<typeof query.data>["sessions"][number]["days"]) => daily.filter((d) => d.day >= from && d.day <= to);
  const matchesDate = sessions.map((session) => ({ session, totals: aggregate(selectedDays(session.days)) }));
  const totals = aggregate([...ledger].filter(([d]) => d >= from && d <= to).map(([, sum]) => sum));
  const counts = Object.entries(totals.tools).sort((a, b) => b[1] - a[1]);
  const filtered = matchesDate.filter(({ session, totals: row }) => (group === 0 || session.group === group) && (!tool || row.tools[tool])
    && `${title(session)} ${session.id}`.toLowerCase().includes(search.trim().toLowerCase())
    && (row.calls > 0 || row.users > 0 || Object.keys(row.tools).length > 0 || (session.updatedAt.slice(0, 10) >= from && session.updatedAt.slice(0, 10) <= to)));
  if (sort === "tokens") filtered.sort((a, b) => (b.totals.prompt + b.totals.output) - (a.totals.prompt + a.totals.output));
  const complete = sessions.length > 0 && !query.data?.truncated && sessions.every((s) => s.coverage === "loaded");
  return <main className="dsh-explorer dsh-dashboard" data-qj-plugin="dsh-context">
    <header className="dsh-heading dsh-masthead">
      <h1>上下文洞察</h1>
      <ContextSettingsButton />
      <div className="dsh-filters">
        <div className="dsh-range">{ranges.map((value) => <button className="dsh-button" key={value} aria-pressed={!day && range === value}
          onClick={() => { setRange(value); setDay(""); setTool(""); }}>{value === 1 ? "今天" : `近 ${value} 天`}</button>)}</div>
        <input aria-label="UTC 日期" type="date" value={day} min={allDays[0]} max={today} onChange={(event) => {
          const date = event.target.value;
          if (!date || allDays.includes(date)) { setDay(date); setTool(""); }
        }} />
        <button className="dsh-button" onClick={() => { setSkipped(new Set()); void query.refetch(); }} disabled={query.loading || reading}>刷新</button>
      </div>
    </header>
    {query.error && <p role="alert" className="dsh-failed">无法读取洞察页。</p>}
    {query.loading && <p role="status" className="dsh-muted">读取会话中…</p>}
    {(batch.length > 0 || reading) && <div className="dsh-heading dsh-muted dsh-coverage">
      <span>{unavailable ? "目前只有会话摘要。" : "还有会话未计入统计。"}本次从本地读取 {batch.length} 个近期会话。</span>
      <button type="button" className="dsh-button" onClick={() => void loadRecent()} disabled={query.loading || reading}>{reading ? "正在读取…" : "加载近期用量"}</button>
    </div>}
    {skipped.size > 0 && <p role="status" className="dsh-muted dsh-coverage">{skipped.size} 个会话超出读取上限或暂时不可用。点击刷新可重试。</p>}
    {unavailable && query.data && !reading && !batch.length && !skipped.size &&
      <p className="dsh-muted dsh-coverage">所选期间暂无可统计的会话日志。分叉会话不重复计入。</p>}
    <p className="dsh-muted dsh-coverage" title="仅统计已加载的日志。未加载、超限和分叉记录不计入每日用量。">
      {from}{from !== to && ` 至 ${to}`} · UTC{query.data && ` · ${coverageLabel(query.data)}`}{!complete && " · 仅统计可用日志"}
    </p>
    <div className="dsh-overview">
      <section className="dsh-section"><h2>使用统计</h2><dl className="dsh-stats dsh-kpis">
        <div><dt>活跃会话</dt><dd>{metric(matchesDate.filter((item) => item.totals.calls || item.totals.users || Object.keys(item.totals.tools).length).length)}</dd></div>
        <div><dt>计费 Token</dt><dd>{metric(totals.prompt + totals.output)}</dd></div>
        <div><dt>估算费用</dt><dd>{formatCost(totals.calls > 0 && totals.calls === totals.pricedCalls ? totals.cost : null)}</dd></div>
        <div><dt>缓存命中率</dt><dd>{formatRatio(totals.prompt ? totals.cache / totals.prompt : null)}</dd></div>
        <div><dt>用户消息</dt><dd>{metric(totals.users)}</dd></div>
        <div><dt>累计回复</dt><dd>{metric(totals.calls)}</dd></div>
      </dl></section>
      <section className="dsh-section">
        <div className="dsh-heading"><h2>近 7 天用量</h2><div className="dsh-legend"><i />Token<i />估算费用</div></div>
        <div className="dsh-week">{week.map((date, index) => {
          const sum = weekTotals[index];
          const tokens = sum ? sum.prompt + sum.output : 0;
          const cost = sum?.calls && sum.calls === sum.pricedCalls ? sum.cost : null;
          const label = `${date}，${sum ? `${n(tokens)} tokens` : "无可用日志数据"}，${formatCost(cost)}`;
          return <button title={label} aria-label={label} aria-pressed={date === day} key={date}
            onClick={() => { setDay(date === day ? "" : date); setTool(""); }}>
            <span className="dsh-week-bars" aria-hidden="true">
              {tokens > 0 && <small style={{ bottom: `${100 * tokens / maxWeek}%` }}>{shortCount.format(tokens)}</small>}
              <i style={{ height: `${100 * tokens / maxWeek}%` }} />
              <i style={{ height: `${100 * (cost ?? 0) / maxCost}%` }} />
            </span>
            <span>{date.slice(5)}</span>
          </button>;
        })}</div>
      </section>
      <section className="dsh-section">
        <div className="dsh-heading"><h2>活动热力图</h2><span className="dsh-muted">最近 8 周</span></div>
        <div className="dsh-heat">{allDays.map((date) => {
          const sum = ledger.get(date);
          const tokens = (sum?.prompt ?? 0) + (sum?.output ?? 0);
          const label = `${date}：${sum ? `${n(tokens)} tokens` : "无可用日志数据"}`;
          return <button key={date} type="button" aria-pressed={date === day} aria-label={label} title={label} className="dsh-heat-day"
            onClick={() => { setDay(date === day ? "" : date); setTool(""); }}
            style={{ "--intensity": `${tokens ? Math.max(25, Math.sqrt(tokens / max) * 100) : sum ? 18 : 7}%` }} />;
        })}</div>
      </section>
      <section className="dsh-section">
        <h2>用量构成</h2>
        <div className="dsh-allocation" aria-hidden="true">{([["system", totals.prompt - totals.cache], ["tool-result", totals.cache], ["user", totals.output]] as const).map(([key, value]) => value > 0 && <span key={key} data-part={key} style={{ flexGrow: value }} />)}</div>
        <dl className="dsh-stats dsh-kpis">
          <div><dt><i className="dsh-swatch" data-part="system" />其余输入</dt><dd>{metric(totals.prompt - totals.cache)}</dd></div>
          <div><dt><i className="dsh-swatch" data-part="tool-result" />读取缓存</dt><dd>{metric(totals.cache)}</dd></div>
          <div><dt><i className="dsh-swatch" data-part="user" />输出</dt><dd>{metric(totals.output)}</dd></div>
        </dl>
        {counts.length > 0 && <div className="dsh-filters">工具调用 {counts.map(([name, count]) => <button className="dsh-button" aria-pressed={tool === name} key={name} onClick={() => setTool(tool === name ? "" : name)}>{name} · {n(count)}</button>)}</div>}
      </section>
    </div>
    <section className="dsh-section dsh-directory"><div className="dsh-heading"><h2>会话 · {filtered.length}</h2><div className="dsh-filters"><input aria-label="筛选会话" placeholder="搜索会话或编号" value={search} onChange={(e) => setSearch(e.target.value)} /><label>工作区 <select value={group} onChange={(e) => setGroup(Number(e.target.value))}><option value={0}>全部</option>{[...new Set(sessions.map((s) => s.group))].map((value) => <option key={value} value={value}>工作区 {value}</option>)}</select></label><label>排序 <select value={sort} onChange={(e) => setSort(e.target.value)}><option value="recent">最近活动</option><option value="tokens">所选期间用量</option></select></label></div></div>
      {!query.loading && !filtered.length && <p className="dsh-muted">没有匹配的会话。</p>}
      <div className="dsh-session-grid">{filtered.map(({ session, totals: red }) => {
        const total = red.prompt + red.output;
        return <button key={session.id} className="dsh-recent-row" onClick={() => void openSession(session.id)}>
          <strong>{title(session)}</strong>
          <span>工作区 {session.group} · {session.updatedAt.slice(0, 10)}</span>
          <span>{red.calls ? `${n(total)} tokens · ${red.calls} 次回复` : "无当期请求计量"}</span>
          <span className="dsh-muted">{session.coverage === "fork" ? "分叉日志未汇总" : session.coverage === "unloaded" ? "仅会话摘要" : session.coverage === "sampled" ? "日志片段" : "已加载日志"} · 全日志 {n(session.usage.totalTokens)} tokens</span>
          {total > 0 && <span className="dsh-donut" title={`其余输入 ${n(red.prompt - red.cache)}，读取缓存 ${n(red.cache)}，输出 ${n(red.output)}`} style={{ "--input": `${100 * (red.prompt - red.cache) / total}%`, "--prompt": `${100 * red.prompt / total}%` }} />}
        </button>;
      })}</div>
    </section>
  </main>;
}

export function Fleet({ id, inline = false, beforeSettings, onChat }: { id: string; inline?: boolean; beforeSettings?: () => void; onChat?: () => void }) {
  const { openSession, title } = useSessionLinks();
  const [pick, setPick] = useState(id);
  const query = useHostRpcQuery<FleetResult>("dsh_context.fleet", { sessionId: id }, { refreshIntervalMs: 5_000 });
  const members = query.data?.sessionId === id ? query.data.members : [];
  const selected = members.find((member) => member.id === pick);
  return <div className={inline ? "dsh-inline-fleet" : "dsh-explorer"} data-qj-plugin="dsh-context">{!inline && <header className="dsh-heading dsh-masthead"><h1>编队</h1><ContextSettingsButton beforeOpen={beforeSettings} /></header>}
    {query.error && <p className="dsh-failed" role="alert">无法读取编队。</p>}
    {query.loading && !members.length && <p role="status" className="dsh-muted">读取关系中…</p>}
    {!query.loading && !members.length && <p className="dsh-muted">未找到当前会话的编队记录。</p>}
    <div className="dsh-fleet-stats"><strong>{members.length} 个会话</strong><span>{members.filter((m) => m.running).length} 个运行中</span><span>累计 {n(members.reduce((sum, m) => sum + m.usage.totalTokens, 0))} tokens</span></div>
    <section className="dsh-section"><h2>Agent 网络</h2>{members.map((m) => <button key={m.id} style={{ paddingInlineStart: `${10 + Math.min(4, m.depth) * 8}px` }} aria-pressed={m.id === pick} onClick={() => setPick(m.id)} className="dsh-recent-row dsh-agent"><strong>{m.role === "self" ? "当前" : m.role === "parent" ? "父级" : `子级 ${m.depth}`} · {title(m)}</strong><span>{n(m.usage.totalTokens)} tokens · {m.running ? "运行中" : "未检测到运行"}</span></button>)}{query.data?.truncated && <p className="dsh-muted">已达到编队成员上限。</p>}</section>
    {selected && <section className="dsh-section"><div className="dsh-heading"><h2>{title(selected)}</h2><button className="dsh-button" onClick={() => selected.id === id && onChat ? onChat() : void openSession(selected.id)}>打开会话</button></div><p className="dsh-muted">全日志 {n(selected.usage.totalTokens)} tokens · 费用估算 {formatCost(selected.estimatedCostUsd)} · {selected.updatedAt.slice(0, 10)}</p><Requests key={selected.id} id={selected.id} timeline={false} /></section>}
  </div>;
}
