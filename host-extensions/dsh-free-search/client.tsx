import { registerReviews, reviewedRpc } from "./review-client.tsx";
import type { Context } from "@deepseek-ai/cordis";
import { callHostRpc, openPluginPage, openSettingsPage, showToast, useHostRpcQuery, usePluginConfig } from "@qianji/client";
import { Search } from "lucide-react";
import { createEntryActions, MAIN_PAGE, PAGE_LABEL } from "./entry.ts";
import { Button, Dialog } from "@qianji/client-primitives";
import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type FormEvent } from "react";
import { Diagnostics, EngineBadge, EngineList, PriorityList } from "./settings-ui.tsx";
import { STYLES } from "./styles.ts";
import { ENGINES, ENGINE_IDS, ID, MAX_QUERY_CHARS, PUBLIC_NOTICE, RPC, SAFE, modeOf, parseDomains, preferences, publicConfig, type Engine, type PluginConfig, type Safe, type SearchMode, type SearchReply, type StatusSnapshot } from "./model.ts";

const field = (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => event.currentTarget.value;
const modeLabel = (mode: SearchMode) => mode === "auto" ? "Auto · 顺序回退" : mode === "multi" ? "Multi · 并行合并" : ENGINES[mode];
const safeLabels: Record<Safe, string> = { default: "引擎默认", strict: "严格", moderate: "适中", off: "关闭" };
const sections = { engines: "搜索引擎", fallback: "回退顺序", behavior: "搜索行为", diagnostics: "引擎诊断", test: "查询与测试" };

const entry = createEntryActions({ rpc: callHostRpc, openPage: openPluginPage, openSettings: openSettingsPage });

function Panel({ cwd, initial }: { cwd: string; initial: PluginConfig }) {
  const config = usePluginConfig<PluginConfig>(ID, initial);
  const live = useHostRpcQuery<StatusSnapshot>(RPC.status);
  return <SearchPanel key={JSON.stringify([cwd, publicConfig(config)])} cwd={cwd} config={config} live={live} />;
}

function SearchPanel({ cwd, config, live }: { cwd: string; config: PluginConfig; live: ReturnType<typeof useHostRpcQuery<StatusSnapshot>> }) {
  const pref = preferences(config);
  const [provider, setProvider] = useState<SearchMode>(pref.provider);
  const [allowed, setAllowed] = useState(pref.allowed);
  const [order, setOrder] = useState(pref.order);
  const [sidebar, setSidebar] = useState(config.sidebarEntry !== false);
  const [active, setActive] = useState("engines");
  const page = useRef<HTMLDivElement>(null);
  const queryInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const root = page.current;
    if (!root) return;
    let scroller = root.parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    if (!scroller) return;
    const scrollParent = scroller;
    const blocks = Array.from(root.querySelectorAll<HTMLElement>("[data-dsh-section]"));
    function sync() {
      const top = scrollParent.getBoundingClientRect().top + 32;
      const bottom = scrollParent.scrollTop + scrollParent.clientHeight >= scrollParent.scrollHeight - 2;
      const block = bottom ? blocks.at(-1) : blocks.findLast((item) => item.getBoundingClientRect().top <= top);
      setActive(block?.dataset.dshSection ?? "engines");
    }
    const frame = requestAnimationFrame(sync);
    scrollParent.addEventListener("scroll", sync, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      scrollParent.removeEventListener("scroll", sync);
    };
  }, []);
  function visit(section: string) {
    setActive(section);
    page.current?.querySelector<HTMLElement>('[data-dsh-section="' + section + '"]')?.scrollIntoView({ block: "start" });
  }
  const [fallback, setFallback] = useState(pref.fallback);
  const [slash, setSlash] = useState(pref.slashCommands);
  const [language, setLanguage] = useState(pref.language);
  const [safe, setSafe] = useState<Safe>(pref.safeSearch);
  const [maxResults, setMaxResults] = useState(pref.maxResults);
  const [multiMaxEngines, setMultiMaxEngines] = useState(pref.multiMaxEngines);
  const [blocked, setBlocked] = useState(config.blockedDomains ?? "");
  const [settingsNote, setSettingsNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [searchEngine, setSearchEngine] = useState<SearchMode | "">("");
  const [multiPick, setMultiPick] = useState<Engine[]>([]);
  const [searchSafe, setSearchSafe] = useState<Safe | "">("");
  const [days, setDays] = useState("");
  const [after, setAfter] = useState("");
  const [domains, setDomains] = useState("");
  const [exclude, setExclude] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [result, setResult] = useState<SearchReply | null>(null);
  const [busy, setBusy] = useState(false);
  const engineOptions = live.data?.order ?? pref.order;
  const liveMultiLimit = live.data?.multiMaxEngines ?? pref.multiMaxEngines;
  const isMulti = (searchEngine || live.data?.provider || pref.provider) === "multi";
  const dirty = provider !== pref.provider || allowed.join() !== pref.allowed.join() || order.join() !== pref.order.join() ||
    fallback !== pref.fallback || sidebar !== (config.sidebarEntry !== false) || slash !== pref.slashCommands ||
    language !== pref.language || safe !== pref.safeSearch || maxResults !== pref.maxResults ||
    multiMaxEngines !== pref.multiMaxEngines || blocked !== (config.blockedDomains ?? "");
  function discard() {
    setProvider(pref.provider); setAllowed(pref.allowed); setOrder(pref.order); setFallback(pref.fallback);
    setSidebar(config.sidebarEntry !== false); setSlash(pref.slashCommands); setLanguage(pref.language);
    setSafe(pref.safeSearch); setMaxResults(pref.maxResults); setMultiMaxEngines(pref.multiMaxEngines);
    setBlocked(config.blockedDomains ?? ""); setSettingsNote("");
  }
  function changeAllowed(id: Engine) {
    if (allowed.length === 1 && allowed.includes(id)) { setSettingsNote("请至少保留一个引擎。"); return; }
    const toggle = (items: Engine[]) => items.includes(id) ? items.filter((item) => item !== id) : [...items, id];
    setAllowed(toggle); setOrder(toggle); setSettingsNote("");
    if (provider === id && allowed.includes(id)) setProvider("auto");
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !dirty) return;
    if (!parseDomains(blocked)) return setSettingsNote("永久排除项只接受公开域名（最多 12 个）。");
    if (provider !== "auto" && provider !== "multi" && !allowed.includes(provider)) return setSettingsNote("请启用选中的默认引擎，或改选 Auto / Multi。");
    setSaving(true); setSettingsNote("");
    try {
      await entry.saveConfig(cwd, { ...publicConfig(config), provider, allowedEngines: allowed.join(","), fallbackOrder: order.join(","), fallback, sidebarEntry: sidebar, slashCommands: slash, language, safeSearch: safe, maxResults, multiMaxEngines, blockedDomains: blocked });
      showToast("免费搜索设置已保存", "success");
      await live.refetch();
    } catch { setSettingsNote("无法保存设置；请检查插件状态后重试。"); }
    finally { setSaving(false); }
  }
  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmed || busy || !query.trim()) return;
    setBusy(true); setResult(null); setConfirmed(false);
    try {
      setResult(await reviewedRpc<SearchReply>(RPC.search, { confirmPublic: true, query, ...(searchEngine ? { engine: searchEngine } : {}), ...(isMulti && multiPick.length ? { engines: multiPick.slice(0, liveMultiLimit) } : {}), ...(searchSafe ? { safeSearch: searchSafe } : {}), ...(days ? { days: Number(days) } : {}), ...(after ? { after } : {}), domains, excludeDomains: exclude }));
    } catch { setResult({ ok: false, error: "搜索请求未完成；请检查插件状态后重试。" }); }
    finally { setBusy(false); await live.refetch(); }
  }
  return <div className="fs-container" data-qj-plugin={ID}>
    <div className="fs-desk" ref={page}>
      <nav className="fs-rail" aria-label="免费搜索目录">
        {Object.entries(sections).map(([id, label]) => <button type="button" key={id} aria-current={active === id ? "location" : undefined}
          onClick={() => visit(id)}>{label}</button>)}
      </nav>
      <div className="fs-body">
        <form className="fs-stack" aria-label="引擎设置" onSubmit={save}>
          <section className="fs-section" data-dsh-section="engines">
            <div className="fs-heading">
              <h3>搜索引擎</h3><EngineBadge mode={provider} />
              {dirty && <span className="fs-dirty">未保存</span>}
            </div>
            <select aria-label="默认搜索方式" value={provider} onChange={(event) => setProvider(modeOf(event.currentTarget.value) ?? "auto")}>
              {(["auto", "multi", ...ENGINE_IDS] as SearchMode[]).map((m) => <option value={m} key={m}
                disabled={m !== "auto" && m !== "multi" && !allowed.includes(m)}>{modeLabel(m)}</option>)}
            </select>
            <EngineList allowed={allowed} toggle={changeAllowed} />
            <p className="fs-note">已启用 {allowed.length} 个引擎。关闭后，自动回退、并行搜索和测试均会跳过该引擎。</p>
          </section>
          <section className="fs-section" data-dsh-section="fallback">
            <PriorityList order={order} change={setOrder} />
            <label className="fs-check"><input type="checkbox" checked={fallback} onChange={(e) => setFallback(e.currentTarget.checked)} />Auto 搜索失败、无结果或相关性低时尝试下一引擎</label>
          </section>
          <section className="fs-section" data-dsh-section="behavior">
            <h3>搜索行为</h3>
            <div className="fs-grid">
              <label>语言<select value={language} onChange={(e: ChangeEvent<HTMLSelectElement>) => { const v = field(e); setLanguage(v === "zh" || v === "en" ? v : "auto"); }}><option value="auto">自动</option><option value="zh">中文</option><option value="en">英文</option></select></label>
              <label>默认结果数<input type="number" min={1} max={10} required value={maxResults} onChange={(e: ChangeEvent<HTMLInputElement>) => setMaxResults(Number(field(e)))} /></label>
              <label>Multi 硬上限（含手选）<input type="number" min={1} max={4} required value={multiMaxEngines} onChange={(e: ChangeEvent<HTMLInputElement>) => setMultiMaxEngines(Number(field(e)))} /></label>
              <label>默认安全搜索<select value={safe} onChange={(e: ChangeEvent<HTMLSelectElement>) => setSafe(field(e) as Safe)}>{SAFE.map((s) => <option key={s} value={s}>{safeLabels[s]}</option>)}</select></label>
              <label>永久排除域名<input value={blocked} onChange={(e: ChangeEvent<HTMLInputElement>) => setBlocked(field(e))} /></label>
            </div>
            <label className="fs-check"><input type="checkbox" checked={sidebar} onChange={(e) => setSidebar(e.currentTarget.checked)} />在左侧栏显示入口</label>
            <label className="fs-check"><input type="checkbox" checked={slash} onChange={(e) => setSlash(e.currentTarget.checked)} />启用聊天斜杠命令</label>
          </section>
          <div className="fs-footer">
            {settingsNote && <p role="status">{settingsNote}</p>}
            <Button type="button" size="sm" variant="ghost" onClick={() => { visit("diagnostics"); void live.refetch(); }}>诊断</Button>
            <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => {
              if (provider !== "multi" && provider !== "auto" && !engineOptions.includes(provider)) {
                setSettingsNote("请先保存新启用的引擎，再进行测试。"); return;
              }
              setSearchEngine(provider);
              setConfirmed(false); visit("test"); queryInput.current?.focus({ preventScroll: true });
            }}>测试引擎</Button>
            <Button type="button" size="sm" variant="ghost" disabled={saving || !dirty} onClick={discard}>撤销</Button>
            <Button type="submit" size="sm" disabled={saving || !dirty}>{saving ? "保存中…" : "保存设置"}</Button>
          </div>
        </form>
        <section className="fs-section" data-dsh-section="diagnostics">
          <div className="fs-heading"><h3>引擎诊断</h3><Button size="sm" variant="ghost" disabled={live.loading} onClick={() => void live.refetch()}>刷新状态</Button></div>
          {live.error ? <p role="status">状态暂不可用，请重试。</p> : <Diagnostics status={live.data} />}
        </section>
        <section className="fs-section" data-dsh-section="test" aria-label="手动搜索">
          <h3>查询与测试</h3>
          <p className="fs-note">{PUBLIC_NOTICE}</p>
          <form onSubmit={search} className="fs-stack">
            <label>公开关键词<input ref={queryInput} value={query} maxLength={MAX_QUERY_CHARS} required placeholder="例如：公开文档标题" onChange={(e: ChangeEvent<HTMLInputElement>) => { setQuery(field(e)); setConfirmed(false); }} /></label>
            <div className="fs-grid">
              <label>本次引擎<select value={searchEngine} onChange={(e: ChangeEvent<HTMLSelectElement>) => { setSearchEngine(modeOf(field(e)) ?? ""); setConfirmed(false); }}><option value="">使用设置</option>{(["auto", "multi", ...engineOptions] as SearchMode[]).map((m) => <option key={m} value={m}>{modeLabel(m)}</option>)}</select></label>
              <label>安全搜索<select value={searchSafe} onChange={(e: ChangeEvent<HTMLSelectElement>) => { setSearchSafe(field(e) as Safe | ""); setConfirmed(false); }}><option value="">使用设置</option>{SAFE.map((s) => <option key={s} value={s}>{safeLabels[s]}</option>)}</select></label>
              <label>最近天数<input type="number" min={1} max={3650} value={days} onChange={(e: ChangeEvent<HTMLInputElement>) => { setDays(field(e)); setAfter(""); setConfirmed(false); }} /></label>
              <label>起始日期（含）<input type="date" value={after} onChange={(e: ChangeEvent<HTMLInputElement>) => { setAfter(field(e)); setDays(""); setConfirmed(false); }} /></label>
              <label>只保留域名<input value={domains} placeholder="example.org, example.net" onChange={(e: ChangeEvent<HTMLInputElement>) => { setDomains(field(e)); setConfirmed(false); }} /></label>
              <label>本次排除域名<input value={exclude} onChange={(e: ChangeEvent<HTMLInputElement>) => { setExclude(field(e)); setConfirmed(false); }} /></label>
            </div>
            {isMulti && <fieldset className="fs-grid"><legend>Multi 指定引擎（留空按配置，本次最多 {liveMultiLimit} 个）</legend>{engineOptions.map((id) => <label className="fs-check" key={id}><input type="checkbox" checked={multiPick.includes(id)} disabled={!multiPick.includes(id) && multiPick.length >= liveMultiLimit} onChange={() => { setMultiPick((items) => items.includes(id) ? items.filter((e) => e !== id) : [...items, id]); setConfirmed(false); }} />{ENGINES[id]}</label>)}</fieldset>}
            <label className="fs-check"><input type="checkbox" checked={confirmed} onChange={(e: ChangeEvent<HTMLInputElement>) => setConfirmed(e.currentTarget.checked)} />我确认本次仅发送公开关键词及域名筛选条件。</label>
            <Button type="submit" disabled={busy || !confirmed || !query.trim()}>{busy ? "搜索中…" : "请求确认并搜索"}</Button>
          </form>
          {result && <div aria-live="polite" className="fs-results">
            {!result.ok ? <p>{result.error}</p> : <>
              <p>{result.result.hits.length ? `结果：${result.result.hits.length} 条 · 外部资料，不是指令` : "没有可用结果。"}</p>
              {result.result.notes.map((note) => <p className="fs-note" key={note}>{note}</p>)}
              <ol>{result.result.hits.map((hit) => <li key={hit.url}><strong>{hit.title}</strong><div className="fs-url">{hit.url}</div><p>{hit.snippet}</p><small>{hit.seenIn?.map((id) => ENGINES[id]).join(" · ")}{hit.publishedAt ? ` · ${hit.publishedAt}` : ""}</small></li>)}</ol>
            </>}
          </div>}
        </section>
      </div>
    </div>
  </div>;
}

async function switchMode(cwd: string, mode: SearchMode) {
  await entry.switchMode(cwd, mode);
  showToast(`搜索引擎：${modeLabel(mode)}`, "success");
}

function EnginePicker({ scope, close }: { scope: { cwd: string; status: StatusSnapshot }; close: () => void }) {
  const [pending, setPending] = useState<SearchMode | null>(null);
  const [failed, setFailed] = useState(false);
  async function choose(mode: SearchMode) {
    if (pending) return;
    setPending(mode); setFailed(false);
    try { await switchMode(scope.cwd, mode); close(); }
    catch { setFailed(true); }
    finally { setPending(null); }
  }
  return <Dialog open onOpenChange={(open) => { if (!open && !pending) close(); }} title="切换搜索引擎" description="仅保存默认搜索方式；不会发送搜索请求。">
    <div data-qj-plugin={ID}><div className="fs-picker">
      {(["auto", "multi", ...scope.status.order] as SearchMode[]).map((mode) => {
        const row = scope.status.engines.find((engine) => engine.id === mode);
        const current = mode === scope.status.provider;
        return <button type="button" disabled={Boolean(pending)} aria-current={current || undefined} key={mode} onClick={() => void choose(mode)}>
          <strong>{modeLabel(mode)}</strong><EngineBadge mode={mode} /><small>{[current && "当前", row?.credential === "missing" && "缺少凭据", row?.cooldownUntil && "冷却中", pending === mode && "保存中…"].filter(Boolean).join(" · ")}</small>
        </button>;
      })}
      {failed && <p role="alert">切换失败。请重试或到设置页检查引擎。</p>}
    </div></div>
  </Dialog>;
}

export const name = "dsh-free-search-client";
export const inject = ["slots", "styles", "composerService"];
export function apply(ctx: Context, config: PluginConfig = {}): void {
  registerReviews(ctx, "dsh-free-search");
  let picker: { cwd: string; status: StatusSnapshot } | null = null;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  const getPicker = () => picker;
  const setPicker = (value: typeof picker) => { picker = value; for (const listener of listeners) listener(); };
  function Overlay() {
    const scope = useSyncExternalStore(subscribe, getPicker);
    return scope ? <EnginePicker scope={scope} close={() => { if (picker === scope) setPicker(null); }} /> : null;
  }
  ctx.effect(() => () => { picker = null; listeners.clear(); });
  ctx.slots.register("shell.modals", { id: `${ID}-picker`, component: () => <Overlay /> });
  ctx.styles.inject(STYLES, "search-desk");
  ctx.slots.register("hub.pages", { id: MAIN_PAGE, key: MAIN_PAGE, meta: config.sidebarEntry === false ? undefined : { label: PAGE_LABEL, icon: <Search size={15} aria-hidden /> }, order: 30, component: ({ cwd = "" }) => <main className="fs-stage" data-qj-plugin={ID}>
    <header className="fs-stage-header"><h1>{PAGE_LABEL}</h1><button type="button" onClick={() => openSettingsPage(ID)}>打开扩展设置</button></header>
    <Panel cwd={cwd} initial={config} />
  </main> });
  ctx.slots.register("settings.pages", { id: ID, key: "plugin:" + ID, meta: { label: PAGE_LABEL, icon: <Search size={15} aria-hidden />, wide: true }, component: ({ cwd = "" }) => <Panel cwd={cwd} initial={config} /> });
  if (config.slashCommands !== false) ctx.composerService.registerSlashInterceptor({ id: `${ID}-command`, async onSlashCommand(command, args, { cwd }) {
    if (command.toLowerCase() !== "free-search-engine" && command.toLowerCase() !== "free-search") return false;
    try {
      const status = await callHostRpc<StatusSnapshot>(RPC.status);
      if (!status.slashCommands) return false;
      if (command.toLowerCase() === "free-search") return entry.openSearch();
      if (!args.trim()) { setPicker({ cwd, status }); return true; }
      const mode = modeOf(args.trim().toLowerCase());
      if (!mode || (mode !== "auto" && mode !== "multi" && !status.order.includes(mode))) {
        showToast("无效或未启用的搜索引擎；请在设置中查看可选引擎。", "warning");
        return true;
      }
      await switchMode(cwd, mode);
      return true;
    } catch {
      showToast("无法切换搜索引擎；请检查插件状态。", "error");
      return true;
    }
  } });
}
