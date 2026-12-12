import { reviewedRpc } from "./review-client.tsx";
import { callHostRpc } from "@qianji/client";
import { Badge, Button, Dialog, Input, Select } from "@qianji/client-primitives";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { LIMITS, RPC, type EntryView, type MemoryRef, type MemoryTarget, type Receipt, type RpcResult, type Settings } from "./model.ts";
import { scopeArgs, type Intent, type MemoryScope } from "./navigation.ts";

export const configureLabel = "确认应用";
export const memoryLabel = (target: MemoryTarget) => target.source === "documents" ? "项目档案" : target.source === "runtime" ? target.file : `空间 · ${target.space}`;
export const receiptKey = (ref: MemoryRef) => JSON.stringify([memoryLabel(ref), ref.id, ref.revision]);
export function targetOf(ref: MemoryRef): MemoryTarget {
  if (ref.source === "runtime") return { source: "runtime", file: ref.file };
  if (ref.source === "spaces") return { source: "spaces", space: ref.space };
  return { source: "documents" };
}

let requested: Intent | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export function requestMemoryNavigation(value: Intent | undefined) {
  if (expiry !== undefined) clearTimeout(expiry);
  expiry = value ? setTimeout(() => requestMemoryNavigation(undefined), 5000) : undefined;
  requested = value;
  for (const listener of listeners) listener();
}
export function useMemoryNavigation() { return useSyncExternalStore(subscribe, () => requested); }

export function Composition({ scope, initial, refresh }: { scope: MemoryScope; initial: Settings; refresh: () => void }) {
  const [draft, setDraft] = useState(initial);
  const [newSpace, setSpace] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const labels = { runtime: "运行时记忆", documents: "项目档案", spaces: "长期空间" } as const;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    const { revision, ...config } = draft;
    try {
      const result = await reviewedRpc<RpcResult<Settings>>(RPC.configure, { ...scopeArgs(scope), config, expectedRevision: revision });
      if (!result.ok) return setError(result.error === "Memory change was not confirmed." ? "已取消，未保存更改。" : result.error);
      setDraft(result.data);
      refresh();
    } catch { setError("无法连接记忆服务。"); }
    finally { setBusy(false); }
  }
  return <form className="mn-flow" onSubmit={(event) => void submit(event)}>
    <h3>记忆组合</h3>
    <p className="mn-meta">默认关闭。启用后，本工作区的模型及备用服务可收到所选资料。暂停后，已经发送的内容仍保留在会话中。</p>
    <label><input type="checkbox" checked={draft.enabled} disabled={busy} onChange={(event) => setDraft({ ...draft, enabled: event.currentTarget.checked })} />允许对话使用本工作区记忆</label>
    <label className="mn-field">主策略<Select aria-label="主策略" value={draft.strategy} disabled={busy} onValueChange={(value) => setDraft({ ...draft, strategy: value as Settings["strategy"] })} options={[
      { value: "three-tier", label: "分层 · 运行时常驻，档案和空间按需" }, { value: "general", label: "通用 · 摘要与检索共享预算" },
    ]} /></label>
    <fieldset className="mn-flow mn-group" disabled={busy}><legend>对话来源</legend>
      {(Object.keys(labels) as Array<keyof typeof labels>).map((source) => <label key={source}>
        <input type="checkbox" checked={draft.sources[source]} onChange={(event) => setDraft({ ...draft, sources: { ...draft.sources, [source]: event.currentTarget.checked } })} />{labels[source]}
      </label>)}
    </fieldset>
    <fieldset className="mn-flow mn-group" disabled={busy}><legend>活跃空间</legend>
      {draft.spaces.map((space) => <label key={space}><input type="checkbox" checked={draft.activeSpaces.includes(space)} onChange={(event) => setDraft({
        ...draft, activeSpaces: event.currentTarget.checked ? [...draft.activeSpaces, space] : draft.activeSpaces.filter((item) => item !== space),
      })} />{space}</label>)}
      {draft.spaces.length < 4 && <div className="mn-search">
        <Input aria-label="新空间 ID" placeholder="例：research" maxLength={40} value={newSpace} onChange={(event) => setSpace(event.currentTarget.value)} />
        <Button type="button" size="sm" disabled={!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(newSpace) || draft.spaces.includes(newSpace)} onClick={() => {
          setDraft({ ...draft, spaces: [...draft.spaces, newSpace], activeSpaces: [...draft.activeSpaces, newSpace] }); setSpace("");
        }}>添加空间</Button>
      </div>}
    </fieldset>
    {error && <p role="alert" className="mn-notice mn-error">{error}</p>}
    <div className="mn-actions mn-editor-actions"><Button type="submit" size="sm" variant="primary" disabled={busy}>{busy ? "等待确认…" : configureLabel}</Button></div>
  </form>;
}

export function Editor({ scope, targets, seed, text, close, saved, truncated }: { scope: MemoryScope; targets: MemoryTarget[]; seed?: EntryView; text?: string;
  close: () => void; saved: (ref: MemoryRef) => void; truncated?: boolean }) {
  const [selected, setSelected] = useState(0);
  const [id, setId] = useState(() => seed?.id ?? (text ? "note-" + crypto.randomUUID() : ""));
  const [title, setTitle] = useState(seed?.snapshot.title ?? text?.split(/\r?\n/u)[0].trim().slice(0, 60) ?? "");
  const [kind, setKind] = useState(seed?.snapshot.kind ?? (text ? "fact" : "doc"));
  const [body, setBody] = useState(seed?.snapshot.body ?? text ?? "");
  const [confirming, setConfirming] = useState(false);
  const [runtimeRevision, setRuntimeRevision] = useState<number | undefined>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const target = targets[selected];
  const bytes = new TextEncoder().encode(body).length;
  async function loadCurrent() {
    setBusy(true); setError(""); setRuntimeRevision(undefined);
    try {
      const result = await callHostRpc<RpcResult<EntryView>>(RPC.sourceRead, { ...scopeArgs(scope), ...target });
      if (result.ok) { setRuntimeRevision(result.data.snapshot.revision); }
      else if (result.error === "No entry with that ID in this workspace.") setRuntimeRevision(0);
      else setError(result.error === "Memory change was not confirmed." ? "已取消，未保存更改。" : result.error);
    } catch { setError("无法读取当前版。"); }
    finally { setBusy(false); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !body.trim() || bytes > LIMITS.bodyBytes) return;
    setBusy(true); setConfirming(true); setError("");
    try {
      const result = await reviewedRpc<RpcResult<MemoryRef>>(RPC.save, {
        ...scopeArgs(scope), ...target, body, expectedRevision: seed?.snapshot.revision ?? runtimeRevision ?? 0,
        ...(target.source !== "runtime" && { id, title }), ...(target.source === "documents" && { kind }),
      });
      if (!result.ok) return setError(result.error === "Memory change was not confirmed." ? "已取消，未保存更改。" : result.error);
      saved(result.data);
    } catch { setError("无法连接记忆服务。"); }
    finally { setBusy(false); setConfirming(false); }
  }
  const form = <form className="mn-flow" onSubmit={(event) => void submit(event)}>
    {!text && <div className="mn-line"><h3>{seed ? "编辑当前版" : "保存到记忆"}</h3><Button type="button" size="sm" variant="ghost" disabled={busy} onClick={close}>取消</Button></div>}
    <p className="mn-meta">请只保留你想记住的内容，并移除密码和密钥。保存前千机会再次确认。</p>
    {truncated && <p className="mn-meta">回复过长，只载入了开头 {LIMITS.bodyBytes} 字节以内的文字。</p>}
    <label className="mn-field">存入位置<Select aria-label="目标" value={String(selected)} disabled={busy || targets.length === 1} onValueChange={(value) => { setSelected(Number(value)); setRuntimeRevision(undefined); }} options={targets.map((item, index) => ({ label: memoryLabel(item), value: String(index) }))} /></label>
    {target.source !== "runtime" && <div className="mn-flow">
      {!text && <label className="mn-field">条目 ID<Input aria-label="条目 ID" placeholder="条目 ID，例如 release-checklist" required maxLength={LIMITS.id} pattern="[a-z0-9]+(-[a-z0-9]+)*" readOnly={Boolean(seed)} disabled={busy} value={id} onChange={(event) => setId(event.currentTarget.value)} /></label>}
      <label className="mn-field">标题<Input aria-label="标题" placeholder="标题" required maxLength={LIMITS.title} disabled={busy} value={title} onChange={(event) => setTitle(event.currentTarget.value)} /></label>
      {target.source === "documents" && <label className="mn-field">类型<Select aria-label="类型" value={kind} disabled={busy} onValueChange={(value) => setKind(value as typeof kind)} options={[{ label: "文档", value: "doc" }, { label: "事实", value: "fact" }]} /></label>}
    </div>}
    {target.source === "runtime" && !seed && <div className="mn-flow">
      <p className="mn-meta">运行时槽位保存的是整份文本。如果已有内容，请从运行时页面打开并编辑现有条目；本表单只创建空槽位。</p>
      {runtimeRevision === undefined && <Button type="button" size="sm" disabled={busy} onClick={() => void loadCurrent()}>检查槽位</Button>}
      {Boolean(runtimeRevision) && <Badge variant="warning">已存在 · 第 {runtimeRevision} 版</Badge>}
    </div>}
    <label className="mn-field">内容<textarea className="mn-textarea" aria-label="记忆正文" autoFocus={Boolean(text)} rows={text ? 6 : 8} maxLength={LIMITS.bodyBytes} value={body} required disabled={busy} onChange={(event) => setBody(event.currentTarget.value)} /></label>
    <p className="mn-meta">{bytes} / {LIMITS.bodyBytes} UTF-8 字节{seed ? ` · 基于第 ${seed.snapshot.revision} 版` : ""}</p>
    {error && <p role="alert" className="mn-notice mn-error">{error}</p>}
    <div className="mn-actions mn-editor-actions">
      {text && <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={close}>取消</Button>}
      <Button type="submit" variant="primary" size="sm" disabled={busy || !body.trim() || bytes > LIMITS.bodyBytes || (target.source === "runtime" && !seed && runtimeRevision !== 0)}>{busy ? "等待确认…" : "确认保存"}</Button>
    </div>
  </form>;
  if (!text) return form;
  // Keep edits in this component, above the portal. The native approval occupies
  // the conversation dock and must remain clickable until answered.
  return <Dialog open={!confirming} onOpenChange={(open) => { if (!open && !busy) close(); }} title="存入记忆" hideCloseButton={busy}>
    <div className="mn-save mn-flow" data-qj-plugin="dsh-mnemon">{form}</div>
  </Dialog>;
}

export function ReceiptList({ receipts, lastSave, open }: { receipts: Receipt[]; lastSave?: MemoryRef; open: (ref: MemoryRef) => void }) {
  const link = (ref: MemoryRef) => <Button key={receiptKey(ref)} size="sm" type="button" variant="ghost" onClick={() => open(ref)}>{memoryLabel(ref)} / {ref.title} · 第 {ref.revision} 版</Button>;
  return <section className="mn-flow" aria-label="回合记忆回执">
    <h3>当前会话 · 回合记忆回执</h3>
    <p className="mn-meta">显示最近已结束的模型回合。注入与读取是实际提供的资料，不代表模型引用；回执不跨 Host 重启保存。</p>
    {lastSave && <div className="mn-flow"><Badge variant="success">刚才手动保存</Badge>{link(lastSave)}</div>}
    {!receipts.length && <p role="status" className="mn-notice">暂无记忆回执。启用后完成一轮对话以查看。</p>}
    {receipts.map((item, index) => <details className="mn-receipt" key={item.id} open={index === 0 ? true : undefined}>
      <summary>{new Date(item.at).toLocaleTimeString()} · 第 {item.turn} 个模型回合 · {item.strategy === "three-tier" ? "分层" : "通用"}</summary>
      <p className="mn-meta">{item.model}</p>
      {([['注入', item.injected], ['读取', item.read], ['写入', item.written]] as const).map(([label, refs]) => <div className="mn-flow" key={label}>
        <p className="mn-meta">{label} · {refs.length}</p>{refs.map(link)}
      </div>)}
      {item.unavailable.length > 0 && <p className="mn-meta">不可用：{item.unavailable.join("、")}</p>}
    </details>)}
  </section>;
}
