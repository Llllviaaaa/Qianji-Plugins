import { reviewedRpc } from "./review-client.tsx";
import { callHostRpc, getActiveSessionSnapshot, openSettingsPage, subscribeSessionActivity, useActiveSession, useActiveWorkspace } from "@qianji/client";
import { Popover } from "@qianji/client-primitives";
import { Settings2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { MODE_LABEL as names, MEMORY_MODES, PLUGIN_ID, RPC, type MemoryMode, type PipelineChange, type PipelineView, type Reply } from "./shared.ts";

export const SETTINGS_PAGE = "dsh_prime_memory-settings";
type Scope = { cwd: string; sessionId: string; sessionFile: string };

async function rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
  const reply = await (method === RPC.pipelineChange ? reviewedRpc : callHostRpc)<Reply<T>>(method, params).catch(() => { throw new Error("无法连接 Prime Memory Host。请重试。"); });
  if (!reply.ok) throw new Error(reply.error);
  return reply.data;
}
const matches = (scope: Scope, active = getActiveSessionSnapshot()) => scope.sessionId === active.sessionId && scope.cwd === active.cwd && scope.sessionFile === active.sessionFile;

function useScope(cwd: string, sessionFile: string | null, settings: boolean): Scope | null {
  const active = useActiveSession();
  const workspace = useActiveWorkspace();
  if (!active.sessionId || !active.sessionFile || !active.cwd || (workspace.cwd && workspace.cwd !== active.cwd)) return null;
  if (!settings && (active.cwd !== cwd || active.sessionFile !== sessionFile)) return null;
  // Settings may not pass a sessionFile. When passed, do not borrow a different active session.
  if (settings && ((sessionFile && sessionFile !== active.sessionFile) || (cwd && cwd !== active.cwd))) return null;
  return { cwd: active.cwd, sessionId: active.sessionId, sessionFile: active.sessionFile };
}

function usePipeline(scope: Scope, open: boolean, enabled: boolean) {
  const { cwd, sessionId, sessionFile } = scope;
  const [view, setView] = useState<PipelineView>();
  const [error, setError] = useState("");
  const [statusError, setStatusError] = useState("");
  const [busy, setBusy] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [reload, setReload] = useState(0);
  const running = useRef<{ operation: string; cancelled: boolean; committing: boolean } | undefined>(undefined);
  const keys = { cwd, sessionId };
  const cancel = (leaving = false) => {
    if (!running.current || (running.current.committing && !leaving)) return;
    const current = running.current;
    running.current = undefined;
    current.cancelled = true;
    void rpc(RPC.pipelineCancel, { sessionId, operation: current.operation }).catch(() => {});
    setBusy(false);
    setCommitting(false);
  };
  useLayoutEffect(() => {
    const unsubscribe = subscribeSessionActivity((active) => { if (!matches({ cwd, sessionId, sessionFile }, active)) cancel(true); });
    return () => { unsubscribe(); cancel(true); };
  }, [cwd, sessionId, sessionFile]);
  useLayoutEffect(() => {
    if (!open || !enabled) cancel(true);
  }, [open, enabled]);
  useEffect(() => {
    if (!enabled || busy) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const next = await rpc<PipelineView>(RPC.pipelineStatus, { cwd, sessionId });
        if (active && !running.current) { setView(next); setStatusError(""); }
      } catch (error) { if (active) setStatusError(error instanceof Error ? error.message : "读取失败。"); }
      if (active) timer = setTimeout(load, open ? 3_000 : 8_000);
    }
    void load();
    return () => { active = false; clearTimeout(timer); };
  }, [cwd, sessionId, open, enabled, busy, reload]);
  async function change(change: PipelineChange) {
    if (!view || statusError || running.current || !open || !enabled || !matches(scope)) return false;
    const task = { operation: crypto.randomUUID(), cancelled: false, committing: false };
    running.current = task;
    setBusy(true);
    setError("");
    const params = { ...keys, operation: task.operation };
    try {
      await rpc(RPC.pipelineChange, { ...params, revision: view.revision, recall: view.recall, change });
      if (task.cancelled || !matches(scope)) return false;
      task.committing = true;
      setCommitting(true);
      const next = await rpc<PipelineView>(RPC.pipelineCommit, params);
      if (task.cancelled || !matches(scope)) return false;
      setView(next);
      return true;
    } catch (error) {
      if (!task.cancelled) setError(error instanceof Error ? error.message : "更改失败。");
      return false;
    } finally {
      if (running.current === task) {
        running.current = undefined;
        setBusy(false);
        setCommitting(false);
        void rpc(RPC.pipelineCancel, { sessionId, operation: task.operation }).catch(() => {});
      }
    }
  }
  return { view, error: statusError || error, unavailable: !!statusError, busy, committing, change, cancel, reload: () => { setError(""); setReload((n) => n + 1); } };
}

function Control({ pipeline, openSettings }: { pipeline: ReturnType<typeof usePipeline>; openSettings?: () => void }) {
  const { view, error, unavailable, busy, committing, change, cancel } = pipeline;
  const [draft, setDraft] = useState<{ mode: Exclude<MemoryMode, "off">; provider: string; model: string }>();
  // Local edits never opt in. Closing the panel clears them.
  function pick(mode: MemoryMode) {
    if (!view) return;
    if (mode === "off") { setDraft(undefined); if (view.mode !== mode) void change({ action: "mode", mode }); }
    else setDraft({ mode, provider: view.route && view.providers.includes(view.route.provider) ? view.route.provider : "", model: view.route?.model ?? "" });
  }
  return <section className="pm-automation" aria-label="会话记忆">
    <header><strong>会话记忆</strong>{openSettings && <button className="pm-button" type="button" title="记忆设置" aria-label="记忆设置" disabled={busy} onClick={openSettings}><Settings2 size={14} /></button>}</header>
    <div className="pm-mode-rail" role="group" aria-label="会话记忆档位">
      {MEMORY_MODES.map((mode) => <button type="button" key={mode} data-pending={draft?.mode === mode} aria-pressed={view?.mode === mode} disabled={!view || busy || unavailable} onClick={() => pick(mode)}>{names[mode]}</button>)}
    </div>
    {!view && !error && <p role="status">正在读取会话记忆状态…</p>}
    {view && <>
      <div className="pm-memory-grid"><span>L0 已捕获 <b>{view.captured}</b></span><span>待蒸馏 <b>{view.pending}/{view.threshold}</b></span>
        <span>召回命中 <b>{view.hits}/{view.lookups}</b></span><span>引用条数 <b>{view.injected}</b></span></div>
      <div className="pm-memory-row"><span>{view.mode === "off" ? "未启用自动化" : view.recall ? "捕获、蒸馏与召回" : "只写 · 召回关闭"}</span>
        <button type="button" className="pm-button" role="switch" aria-checked={view.recall} disabled={view.mode === "off" || busy || unavailable}
          onClick={() => void change({ action: "recall", enabled: !view.recall })}>自动召回 · {view.recall ? "开" : "关"}</button></div>
      {view.mode !== "off" && view.route && <p className="pm-route">蒸馏路由：{view.route.provider} / {view.route.model}</p>}
      {view.families.map(({ family, records, scenes, profiles }) => <p key={family}>{names[family]}：L1 {records} · L2 {scenes} · L3 {profiles}</p>)}
      {view.running && <p role="status">{view.stage ?? "正在准备"} · 蒸馏中</p>}
      {view.issue && <p role="status">{view.issue}</p>}
    </>}
    {draft && <form onSubmit={(event: FormEvent) => {
      event.preventDefault();
      if (!draft.provider || !draft.model.trim()) return;
      void change({ action: "mode", mode: draft.mode, route: { provider: draft.provider, model: draft.model.trim() } }).then((ok) => { if (ok) setDraft(undefined); });
    }}>
      <strong>配置「{names[draft.mode]}」蒸馏</strong>
      <label>配置的供应商<select required disabled={busy} value={draft.provider} onChange={(event) => setDraft({ ...draft, provider: event.currentTarget.value })}>
        <option value="">选择供应商…</option>{view?.providers.map((id) => <option key={id} value={id}>{id}</option>)}
      </select></label>
      <label>模型 ID<input required maxLength={128} autoComplete="off" spellCheck={false} disabled={busy} value={draft.model} onChange={(event) => setDraft({ ...draft, model: event.currentTarget.value })} /></label>
      <p>启用前将显示千机确认。变更档位或路由会重置 L0 采集窗口和自动召回。</p>
      <div className="pm-memory-row"><button type="submit" className="pm-button" disabled={busy || !draft.provider || !draft.model.trim()}>申请启用</button>
        <button type="button" className="pm-button" disabled={committing} onClick={() => { cancel(); setDraft(undefined); }}>取消</button></div>
    </form>}
    {busy && !draft && !committing && <button type="button" className="pm-button" onClick={() => cancel()}>取消待确认更改</button>}
    {committing && <p role="status">正在保存已确认的更改…</p>}
    {error && <div role="alert">{error} <button type="button" className="pm-button" onClick={pipeline.reload}>刷新</button></div>}
  </section>;
}

function Capsule({ scope }: { scope: Scope }) {
  const [open, setOpen] = useState(false);
  const pipeline = usePipeline(scope, open, true);
  const { view, unavailable } = pipeline;
  const face = unavailable ? "⚠" : !view ? "…" : view.mode === "off" ? "关" : view.recall ? names[view.mode] : "只写";
  return <div data-qj-plugin={PLUGIN_ID}>
    <Popover open={open} onOpenChange={(value) => { if (!value) pipeline.cancel(true); setOpen(value); }} side="top" align="center" sideOffset={8}
      contentStyle={pipeline.busy ? { display: "none" } : undefined}
      role="dialog" ariaLabel="会话记忆" closeOnOutsideClick={!pipeline.busy} closeOnEscape={!pipeline.busy} trigger={<button type="button" className="pm-memory-pill"
        data-mode={unavailable ? "off" : view?.mode ?? "off"} aria-expanded={open} title={unavailable ? "档位读取失败，点击重试" : "本会话记忆域与档位（点击切换）"}>记忆 · {face}</button>}
      content={open ? <div data-qj-plugin={PLUGIN_ID}><Control pipeline={pipeline} openSettings={() => { pipeline.cancel(true); setOpen(false); openSettingsPage("plugin:" + SETTINGS_PAGE); }} /></div> : null} />
  </div>;
}

export function MemoryCapsule({ cwd, sessionFile }: { cwd: string; sessionFile: string | null }) {
  const scope = useScope(cwd, sessionFile, false);
  return scope ? <Capsule key={`${scope.cwd}\u0000${scope.sessionId}`} scope={scope} /> : null;
}

function SettingsControl({ scope }: { scope: Scope }) {
  const pipeline = usePipeline(scope, true, true);
  return <Control pipeline={pipeline} />;
}
export function MemorySettings({ cwd, sessionFile }: { cwd: string; sessionFile: string | null }) {
  const scope = useScope(cwd, sessionFile, true);
  return <div className="pm-settings-memory">
    <p>自动记忆默认关闭，只针对当前已确认的工作区与会话。手动笔记库的保存和召回设置独立。</p>
    {scope ? <><p title={scope.cwd}>当前工作区：{scope.cwd}</p><SettingsControl key={`${scope.cwd}\u0000${scope.sessionId}`} scope={scope} /></> : <p role="status">请先打开一个主会话，再进入记忆设置。这里不会自动创建会话或代选工作区。</p>}
  </div>;
}
