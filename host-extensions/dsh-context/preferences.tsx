import { callHostRpc, openSettingsPage, showToast, usePluginConfig } from "@qianji/client";
import type { PluginListResult, PluginMutationResult } from "@qianji/protocol";
import { savePreferences } from "./preferences-save.ts";
import { Settings2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { defaults, ranges, type Preferences } from "./dashboard.ts";
import { normalizePreferences, SETTINGS_ID } from "./interactions.ts";

export function ContextSettingsButton({ beforeOpen }: { beforeOpen?: () => void }) {
  return <button type="button" className="dsh-button" onClick={() => {
    beforeOpen?.();
    if (!openSettingsPage(SETTINGS_ID)) showToast("请从设置 → 扩展 → 上下文偏好设置打开。", "warning");
  }}><Settings2 size={14} aria-hidden="true" />上下文偏好设置</button>;
}

export function ContextSettings({ cwd }: { cwd: string }) {
  const persisted = normalizePreferences(usePluginConfig<Preferences>(SETTINGS_ID, defaults));
  return <SettingsForm key={JSON.stringify([cwd, persisted])} cwd={cwd} initial={persisted} />;
}

function SettingsForm({ cwd, initial }: { cwd: string; initial: Required<Preferences> }) {
  const [draft, setDraft] = useState(initial);
  const [limit, setLimit] = useState(String(initial.recentSessions));
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const saving = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const checks = [
    ["contextTab", "会话顶部 · 上下文"], ["contextSidebar", "右侧工作台 · 上下文"],
    ["fleetTab", "会话顶部 · 编队"], ["insightsPage", "左侧主导航 · 上下文洞察"],
    ["captureRequests", "在内存中捕获请求结构"],
  ] as const;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const recentSessions = Number(limit);
    if (!Number.isSafeInteger(recentSessions) || recentSessions < 5 || recentSessions > 200) return setStatus("会话上限须为 5–200 的整数。");
    saving.current = true;
    setBusy(true);
    setStatus("");
    try {
      await savePreferences({
        list: (params) => callHostRpc<PluginListResult>("plugin.list", { ...params }),
        configure: (params) => callHostRpc<PluginMutationResult>("plugin.configure", { ...params }),
      }, cwd, { ...draft, recentSessions }, () => mounted.current);
      if (mounted.current) setStatus("已保存。");
    } catch { if (mounted.current) setStatus("无法确认上下文偏好已保存，请重试。"); }
    finally { saving.current = false; if (mounted.current) setBusy(false); }
  }
  return <div className="dsh-explorer dsh-preferences" data-qj-plugin="dsh-context">
    <p className="dsh-muted">这些入口可分别显示或隐藏。关闭会话顶部和右侧入口不影响 /context；隐藏编队入口不影响右侧上下文内的 Agent 网络。</p>
    <form onSubmit={save} className="dsh-section">
      <fieldset disabled={busy}><legend>显示与捕获</legend>
        {checks.map(([field, label]) => <label key={field}><input type="checkbox" checked={draft[field]} onChange={(e) => setDraft({ ...draft, [field]: e.target.checked })} />{label}</label>)}
      </fieldset>
      <fieldset disabled={busy}><legend>默认视图</legend>
        <label>洞察默认范围 <select value={draft.defaultRange} onChange={(e) => { const value = ranges.find((range) => String(range) === e.target.value); if (value) setDraft({ ...draft, defaultRange: value }); }}>{ranges.map((value) => <option key={value} value={value}>{value === 1 ? "今天" : `近 ${value} 天`}</option>)}</select></label>
        <label>时间线默认显示 <select value={draft.timelineMode} onChange={(e) => setDraft({ ...draft, timelineMode: e.target.value === "delta" ? "delta" : "total" })}><option value="total">Total</option><option value="delta">Delta</option></select></label>
        <label>近期会话上限 <input type="number" min={5} max={200} step={1} required value={limit} onChange={(e) => setLimit(e.target.value)} /></label>
      </fieldset>
      <div className="dsh-filters"><button className="dsh-button" type="submit" disabled={busy}>{busy ? "保存中…" : "保存偏好"}</button><span role="status">{status}</span></div>
    </form>
  </div>;
}
