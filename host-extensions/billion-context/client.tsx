import type { Context } from "@deepseek-ai/cordis";
import { callHostRpc, openSettingsPage, showToast, useActiveSession, useHostRpcQuery, usePluginConfig } from "@qianji/client";
import type { SlotSpec } from "@qianji/client-slots";
import { Button, Input } from "@qianji/client-primitives";
import type { PluginListResult, PluginMutationResult } from "@qianji/protocol";
import { Layers, RefreshCw, Settings2 } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { bounds, normalizeConfig, SETTINGS_ID, type PluginConfig } from "./config.ts";
import { savePreferences, scopedStatus } from "./entry.ts";
import type { Snapshot } from "./index.ts";
import { cacheSummary, parts, partNames, sumParts, type Attempt } from "./usage.ts";

declare module "@qianji/client-slots" {
  interface SlotMap {
    "dsh-context.acp": SlotSpec<{}, "single", "session">;
  }
}

const emptyConfig: PluginConfig = {};
const CSS = `
.bc-conversation { display:flex; flex:none; min-width:0; padding:0 14px; gap:16px; border-bottom:1px solid var(--qj-border-subtle); }
.bc-conversation button { background:transparent; border:0; border-radius:0; color:var(--qj-text-secondary); padding:8px 2px; font:500 13px var(--qj-font-sans); cursor:pointer; }
.bc-conversation button[aria-selected=true] { color:var(--qj-text-primary); box-shadow:inset 0 -2px var(--qj-brand-primary); }
.bc-conversation button:hover { color:var(--qj-brand-primary); }
.bc-expanded { flex:1 1 100%; min-height:0; min-width:0; overflow:auto; overscroll-behavior:contain; }
.bc-expanded:focus-visible { outline:2px solid var(--qj-brand-primary); outline-offset:2px; }
.bc-panel { display:grid; align-content:start; grid-template-columns:minmax(0,1fr); margin:auto; max-width:1050px; gap:16px; padding:16px; color:var(--qj-text-primary); overflow-wrap:anywhere; font:13px/1.5 var(--qj-font-sans); }
.bc-panel h2,.bc-panel h3,.bc-panel p,.bc-panel dl { margin:0; }
.bc-panel h2 { font-size:16px; }
.bc-panel h3 { font-size:13px; }
.bc-head { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; }
.bc-help { color:var(--qj-text-secondary); font-size:12px; line-height:1.65; }
.bc-card { display:grid; gap:8px; padding:12px; border:1px solid var(--qj-border-subtle); border-radius:var(--qj-radius-md); background:var(--qj-bg-surface); }
.bc-card > :first-child { border-bottom:1px solid var(--qj-border-subtle); padding-bottom:8px; }
.bc-counts > div { padding:7px 10px; background:var(--qj-bg-subtle); border-radius:var(--qj-radius-sm); }
.bc-counts { display:grid; grid-template-columns:repeat(auto-fit,minmax(104px,1fr)); gap:8px 16px; }
.bc-counts dt,.bc-meta { color:var(--qj-text-muted); font-size:11px; }
.bc-counts dd { margin:2px 0 0; font-size:16px; font-variant-numeric:tabular-nums; }
.bc-scale { height:8px; display:flex; overflow:hidden; background:var(--qj-bg-active); border-radius:var(--qj-radius-sm); }
.bc-scale > span { min-width:0; flex-basis:0; }
.bc-swatch { display:inline-block; width:7px; height:7px; border-radius:2px; margin-inline-end:4px; }
.bc-panel [data-part=system] { background:var(--qj-status-warning); }
.bc-panel [data-part=schemas] { background:color-mix(in srgb,var(--qj-brand-primary) 65%,var(--qj-status-danger)); }
.bc-panel [data-part=tools] { background:var(--qj-text-secondary); }
.bc-panel [data-part=text] { background:var(--qj-brand-primary); }
.bc-panel [data-part=code] { background:color-mix(in srgb,var(--qj-brand-primary),var(--qj-text-primary) 35%); }
.bc-panel [data-part=summary] { background:var(--qj-status-success); }
.bc-tag { font-weight:600; font-variant-numeric:tabular-nums; }
.bc-rows { list-style:none; margin:0; padding:0; }
.bc-rows li { padding:8px 0; border-block-start:1px solid var(--qj-border-subtle); }
.bc-panel summary { cursor:pointer; font-weight:600; }
.bc-panel summary:focus-visible { outline:2px solid var(--qj-brand-primary); outline-offset:3px; }
.bc-rows p { margin-top:6px; white-space:pre-wrap; }
.bc-settings { display:grid; gap:14px; }
.bc-settings p { margin:0; }
.bc-settings fieldset { border:0; display:grid; gap:12px; min-inline-size:0; margin:0; padding:0; }
.bc-field { min-inline-size:0; display:grid; gap:4px; }
.bc-field :is(input[type=number]) { max-inline-size:210px; }
.bc-check { display:flex; flex-wrap:wrap; align-items:center; gap:6px; }
.bc-settings .bc-head { justify-content:flex-start; }
`;

const number = new Intl.NumberFormat("zh-CN");
const clock = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "medium" });
const n = (num: number | undefined) => typeof num === "number" ? number.format(num) : "未报告";
const time = (value: number | string) => { const date = new Date(value); return Number.isFinite(date.getTime()) ? clock.format(date) : "时间未知"; };
const phases = { applied: "已折叠", retired: "已退驻", restored: "已解压", stale: "已失效" } as const;
const outcomes: Record<Attempt["outcome"], string> = { pending: "请求进行中", interrupted: "中断", stop: "完成", length: "达到长度限制", "tool-use": "工具调用", refusal: "模型拒绝", error: "失败", aborted: "已取消" };

function Sent({ row, capacity }: { row: Attempt; capacity?: number }) {
  const sent = sumParts(row.sent);
  const window = capacity && Number.isFinite(capacity) && capacity > 0 ? capacity : undefined;
  return <section className="bc-card" data-kind="estimate" aria-label="发送估算">
    <div className="bc-head"><h3>最近请求 · 发送估算</h3><span className="bc-meta">{time(row.at)} · {outcomes[row.outcome]}</span></div>
    <p className="bc-tag">约 {n(sent)} token{window ? ` / 千机模型上限 ${n(window)}` : " · 模型上限未知"}</p>
    {sent > 0 && <div className="bc-scale" aria-hidden="true">
      {parts.filter((key) => row.sent[key] > 0).map((key) => <span key={key} data-part={key} style={{ flexGrow: row.sent[key] }} />)}
      {window && window > sent && <span style={{ flexGrow: window - sent }} />}
    </div>}
    <dl className="bc-counts">{parts.map((key) => <div key={key}><dt><span className="bc-swatch" data-part={key} aria-hidden="true" />{partNames[key]}</dt><dd>{n(row.sent[key])}</dd></div>)}</dl>
    <p className="bc-help">折叠前约 {n(row.before)} token，本次折叠 {row.folded} 段。</p>
    <details className="bc-help"><summary>估算范围</summary>仅估算请求文本，图片、工具参数与结果、思考和服务商封装不计入。实际用量以模型报告为准。</details>
  </section>;
}

function Billing({ rows }: { rows: Attempt[] }) {
  const u = rows.at(-1)?.usage;
  const cache = cacheSummary(rows);
  return <section className="bc-card" data-kind="billing" aria-label="适配器报告">
    <div className="bc-head"><h3>模型用量报告</h3><span className="bc-meta">最近请求</span></div>
    <dl className="bc-counts">
      <div><dt>非缓存输入</dt><dd>{n(u?.inputTokens)}</dd></div><div><dt>读缓存</dt><dd>{n(u?.cacheReadTokens)}</dd></div>
      <div><dt>写缓存</dt><dd>{n(u?.cacheWriteTokens)}</dd></div><div><dt>输出</dt><dd>{n(u?.outputTokens)}</dd></div>
    </dl>
    <details><summary>缓存明细 · {cache.withUsage}/{rows.length} 次有报告</summary>
      <p className="bc-help">保留样本的缓存读取占比：{cache.hit === null ? "未知" : `${(100 * cache.hit).toFixed(1)}%`}（按各已报告的输入桶）。不回填旧日志，不是完整账单。</p>
      <ol className="bc-rows">{rows.slice().reverse().map((row, i) => <li key={`${row.at}-${i}`}>
        <span className="bc-meta">{time(row.at)} · {row.model || "未知模型"} · {outcomes[row.outcome]}</span>
        <p className="bc-help">发送约 {n(sumParts(row.sent))} · 输入 {n(row.usage?.inputTokens)} · 读 {n(row.usage?.cacheReadTokens)} · 写 {n(row.usage?.cacheWriteTokens)} · 输出 {n(row.usage?.outputTokens)}</p>
      </li>)}</ol>
    </details>
  </section>;
}

function Panel({ sessionId }: { sessionId: string }) {
  const active = useActiveSession();
  const model = active.sessionId === sessionId ? active.model : null;
  const watch = useHostRpcQuery<{ sessionId: string; version: string }>("billion_context.status", { sessionId, watch: true }, { refreshIntervalMs: 10_000 });
  const version = scopedStatus(sessionId, watch.data)?.version;
  const query = useHostRpcQuery<Snapshot>("billion_context.status", { sessionId, version }, { enabled: !!version && version !== "unloaded" });
  const data = version && version !== "unloaded" ? scopedStatus(sessionId, query.data) : undefined;
  const error = watch.error ?? query.error;
  const loading = watch.loading || query.loading || (!error && !!version && version !== "unloaded" && query.data === undefined);
  const refresh = () => !version || version === "unloaded" || watch.error ? watch.refetch() : query.refetch();
  const latest = data?.attempts.at(-1);
  const capacity = latest && model?.provider === latest.provider && model?.id === latest.model ? model.contextWindow : undefined;
  return <div className="bc-panel">
    <header className="bc-head">
      <h2>上下文压缩</h2>
      <div className="bc-head">
      <Button type="button" size="sm" variant="ghost" onClick={() => openSettingsPage(SETTINGS_ID)}>
        <Settings2 size={13} aria-hidden="true" /> 设置
      </Button>
      <Button type="button" size="sm" variant="secondary" disabled={loading} onClick={() => void refresh()}>
        <RefreshCw size={13} aria-hidden="true" /> 刷新
      </Button>
      </div>
    </header>
    {loading && !data && <p role="status" className="bc-help">正在读取当前会话…</p>}
    {error && <p role="alert" className="bc-help">读取失败：{error}</p>}
    {!error && !loading && !data && <p className="bc-help">会话未在宿主载入，请切回该会话后刷新。</p>}
    {data && <>
      {latest ? <><Sent row={latest} capacity={capacity} /><Billing rows={data.attempts} /></>
        : <p className="bc-help">{data.captureAttempts ? "暂无请求样本；只在当前会话载入期间捕获最近的正常请求。" : "当前已关闭请求统计。"}</p>}
      <section className="bc-card" aria-label="当前历史状态">
        <h3>当前历史文本 · 约 {n(data.estimatedBefore)} → {n(data.estimatedAfter)} token</h3>
        <details className="bc-help"><summary>查看范围和命令</summary>历史估算包含工具与思考文本。折叠和退驻会保留原始日志。用 <code>/acp</code> 查看范围，用 <code>/acp-cache</code> 查询用量。</details>
        {data.spans.length === 0 ? <p className="bc-help">暂无折叠记录。</p> :
          <ul className="bc-rows">{data.spans.slice().reverse().map((span) => <li key={span.id}>
            <details><summary>{span.coveredByCompaction ? "原生压缩已覆盖" : phases[span.phase]} · {span.blockId ?? span.id} · {span.title}</summary>
              {span.phase === "stale" ? <p className="bc-help">{span.coveredByCompaction
                ? "千机已将这段历史纳入原生摘要。原始日志仍保留，ACP 无法撤销原生压缩。"
                : "当前范围与原记录不匹配，已停止替换。请核对分支、原文或折叠上限。"}</p>
                : <p className="bc-meta">#{span.start}–{span.end} · 常驻摘要在有效时预计缩短 {n(span.savedTokens)} token</p>}
              <p className="bc-help">{span.summary}</p>
            </details>
          </li>)}</ul>}
        {!!data.lifecycle.length && <details><summary>最近折叠与模型事件</summary>
          <ul className="bc-rows">{data.lifecycle.map((event) => <li key={event.seq}>
            <span className="bc-tag">{event.action}{event.block ? ` · ${event.block}` : ""}</span>
            <p className="bc-meta">{time(event.at)}{event.savings ? ` · 摘要预计节约 ${n(event.savings)} token` : ""}</p>
          </li>)}</ul>
        </details>}
      </section>
    </>}
  </div>;
}

function ConversationContext({ sessionId }: { sessionId: string }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return <>
    <div className="bc-conversation" role="tablist" aria-label="会话视图" onKeyDown={(event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "End" || (event.key !== "Home" && !open);
      setOpen(next);
      event.currentTarget.children[next ? 1 : 0]?.focus();
    }}>
      <button role="tab" type="button" tabIndex={open ? -1 : 0} aria-selected={!open} onClick={() => setOpen(false)}>聊天</button>
      <button role="tab" type="button" tabIndex={open ? 0 : -1} aria-selected={open} aria-controls={open ? bodyId : undefined} onClick={() => setOpen(true)}>ACP Context</button>
    </div>
    {open && <section id={bodyId} className="bc-expanded" tabIndex={0} role="tabpanel" aria-label="ACP Context">
      <Panel sessionId={sessionId} />
    </section>}
  </>;
}

function Settings({ cwd }: { cwd: string }) {
  const prefs = normalizeConfig(usePluginConfig<PluginConfig>(SETTINGS_ID, emptyConfig));
  return <SettingsForm key={JSON.stringify([cwd, prefs])} cwd={cwd} prefs={prefs} />;
}

function SettingsForm({ cwd, prefs }: { cwd: string; prefs: Required<PluginConfig> }) {
  const [captureAttempts, setCapture] = useState(prefs.captureAttempts);
  const [hint, setHint] = useState(String(prefs.autoHintTokens));
  const [span, setSpan] = useState(String(prefs.maxSpanChars));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const numbers = { autoHintTokens: Number(hint), maxSpanChars: Number(span) };
    const config = normalizeConfig({ ...numbers, captureAttempts });
    if (numbers.autoHintTokens !== config.autoHintTokens || numbers.maxSpanChars !== config.maxSpanChars) {
      setError("请输入范围内的整数。");
      return;
    }
    pending.current = true;
    setBusy(true); setError("");
    try {
      await savePreferences({
        list: (args) => callHostRpc<PluginListResult>("plugin.list", { ...args }),
        configure: (args) => callHostRpc<PluginMutationResult>("plugin.configure", { ...args }),
      }, cwd, prefs, config, () => mounted.current);
      // A successful native reload can replace this form. Avoid updating a stale local draft.
      if (mounted.current) showToast("上下文压缩偏好已保存。", "success");
    } catch { if (mounted.current) setError("无法确认设置已保存。请刷新偏好并检查插件状态。"); }
    finally { pending.current = false; if (mounted.current) setBusy(false); }
  }
  return <form className="bc-settings" data-qj-plugin={SETTINGS_ID} onSubmit={save}>
    <p className="bc-help">更改偏好会清空临时请求样本，保留会话日志和折叠记录。</p>
    <fieldset disabled={busy}>
      <label className="bc-check"><input type="checkbox" checked={captureAttempts} onChange={(event) => setCapture(event.currentTarget.checked)} />保留最近的请求估算与适配器计数</label>
      {([ ["autoHintTokens", "提示压缩的估算阈值（token）", hint, setHint], ["maxSpanChars", "单段折叠的序列化字符上限", span, setSpan] ] as const).map(([key, label, value, set]) =>
        <label className="bc-field" key={key}>{label}
          <Input type="number" min={bounds[key].min} max={bounds[key].max} step={1} value={value} required onChange={(event) => set(event.currentTarget.value)} />
        </label>)}
    </fieldset>
    <div className="bc-head">
      <Button type="submit" size="sm" variant="primary" disabled={busy}>{busy ? "保存中…" : "保存偏好"}</Button>
      {error && <p role="alert" className="bc-help">{error}</p>}
    </div>
  </form>;
}

export const name = "billion-context-client";
export const inject = ["slots", "styles"];

export function apply(ctx: Context): void {
  ctx.styles.inject(CSS, "panel");
  ctx.slots.register("settings.pages", {
    id: SETTINGS_ID, key: `plugin:${SETTINGS_ID}`,
    meta: { label: "上下文压缩", subtitle: "ACP 请求统计与折叠偏好", icon: <Layers size={14} aria-hidden="true" /> },
    component: ({ cwd }) => <Settings cwd={cwd ?? ""} />,
  });
  ctx.slots.register("dsh-context.acp", {
    id: "billion-context:panel",
    component: ({ sessionId }) => <Panel key={sessionId} sessionId={sessionId} />,
  });
  ctx.slots.register("conversation.header", {
    id: "billion-context.session-context",
    order: 40,
    // Context offers a shared tab strip. Fall back to a standalone strip on unload or in a side chat.
    component: ({ sessionId }) => {
      const active = useActiveSession();
      if (!sessionId || (sessionId === active.sessionId && ctx.slots.inspectSlot("conversation.header").candidates.some(
        (entry) => entry.id === "dsh-context:conversation-entries" && !entry.abdicated,
      ))) return null;
      return <ConversationContext key={sessionId} sessionId={sessionId} />;
    },
  });
}
