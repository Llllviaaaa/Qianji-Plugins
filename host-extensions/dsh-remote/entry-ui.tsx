import { callHostRpc, openSettingsPage, openWorkbenchTab, useActiveWorkspace, useHostRpcQuery, usePluginConfig } from "@qianji/client";
import { Button, Dialog } from "@qianji/client-primitives";
import { Folder, Globe, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { PLUGIN_ID, SETTINGS_PAGE, WORKBENCH_TAB, type createEntryFlow } from "./entry-flow.ts";
import { RPC, type ProfileCatalog } from "./protocol.ts";
import { saveRemoteSettings } from "./settings-save.ts";
import { matchingProfiles, pickerState, splitEntry, updateEntry } from "./target-list.ts";

export function RemotePicker({ flow }: { flow: ReturnType<typeof createEntryFlow> }) {
  const state = useSyncExternalStore(flow.subscribe, flow.snapshot);
  return state.picker && <PickerDialog flow={flow} />;
}

function PickerDialog({ flow }: { flow: ReturnType<typeof createEntryFlow> }) {
  const catalog = useHostRpcQuery<ProfileCatalog>(RPC.profiles);
  const [selection, setSelection] = useState("");
  const [filter, setFilter] = useState("");
  const profiles = catalog.loading || catalog.error ? [] : catalog.data?.profiles ?? [];
  const { matches, hosts, directories, target } = pickerState(profiles, filter, selection);
  return <Dialog open onOpenChange={(open) => { if (!open) flow.hide(); }} title="添加工作区 · 远程"
    description="选择 SSH 主机和目录。打开面板后，确认授权才会连接。"
    footer={<>
      <Button variant="secondary" onClick={() => { flow.hide(); openSettingsPage(SETTINGS_PAGE); }}>管理目标</Button>
      <Button variant="ghost" onClick={() => flow.hide()}>取消</Button>
      <Button disabled={!target} onClick={(event) => {
        if (event.isTrusted && target && flow.choose(target.id, profiles)) openWorkbenchTab(WORKBENCH_TAB);
      }}>在远程面板打开</Button>
    </>}>
    <div data-qj-plugin={PLUGIN_ID}><div className="rw-entry">
      <input type="search" placeholder="搜索项目、主机或路径…" aria-label="搜索项目、主机或路径" value={filter}
        onChange={(event) => { setFilter(event.currentTarget.value); setSelection(""); }} />
      {hosts.length > 0 && <>
        <p className="rw-label">SSH 主机</p>
        <div className="rw-list">
          {hosts.map((host) => <button key={host} type="button" aria-pressed={target?.destination === host}
            onClick={() => setSelection(matches.find((item) => item.destination === host)?.id ?? "")}>
            <Globe size={15} aria-hidden /><bdi>{host}</bdi></button>)}
        </div>
        {target && <>
          <p className="rw-label">选择远程目录</p>
          <div className="rw-list">
            {directories.map((item) => <button key={item.id} type="button" aria-pressed={target.id === item.id}
              onClick={() => setSelection(item.id)}><Folder size={15} aria-hidden /><code dir="ltr">{item.root}</code></button>)}
          </div>
        </>}
      </>}
      <p role="status" className="rw-note">
        {catalog.loading ? "正在读取配置…" : catalog.error ? "无法读取配置。" : catalog.data?.invalidConfiguration
          ? "工作区配置无效，请先修正。" : profiles.length === 0 ? "尚无主机。请先在远程工作区设置中保存目标。"
          : !matches.length ? "没有匹配的项目或主机，试试其他关键词。" : !target ? "原选择已经失效，请重新选择。"
          : "只读访问，仅限所选根目录。"}
      </p>
      {catalog.error && <Button size="sm" variant="secondary" onClick={() => { void catalog.refetch(); }}>刷新配置</Button>}
    </div></div>
  </Dialog>;
}

export function RemoteSettings({ onOpenPicker, defaults }: { onOpenPicker: () => void; defaults: { workspaces?: string } }) {
  const { cwd } = useActiveWorkspace();
  const config = usePluginConfig(PLUGIN_ID, defaults);
  const workspaces = typeof config.workspaces === "string" ? config.workspaces : "";
  return <SettingsForm key={JSON.stringify([cwd, workspaces])} cwd={cwd} initial={workspaces} onOpenPicker={onOpenPicker} />;
}

function SettingsForm({ cwd, initial, onOpenPicker }: { cwd: string; initial: string; onOpenPicker: () => void }) {
  const catalog = useHostRpcQuery<ProfileCatalog>(RPC.profiles);
  const profiles = catalog.data?.profiles ?? [];
  const [filter, setFilter] = useState("");
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [editing, setEditing] = useState<number | null>(null);
  const [remove, setRemove] = useState<number | null>(null);
  const [fields, setFields] = useState(() => splitEntry());
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState("");
  const pending = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const fid = useId();
  const matches = matchingProfiles(profiles, filter);
  const synchronized = !!catalog.data && !catalog.error && !catalog.data.invalidConfiguration &&
    profiles.length === (saved.trim() ? saved.split(";").length : 0);
  const busy = saving || editing !== null || remove !== null || draft !== saved;
  function edit(index: number) {
    setFields(splitEntry(saved.split(";")[index]));
    setEditing(index);
    setNote("");
  }
  async function save(workspaces: string | undefined) {
    if (pending.current) return;
    if (workspaces === undefined) { setNote("请填写有效的用户、主机、端口和绝对路径。"); return; }
    if (workspaces === saved) { setEditing(null); setRemove(null); return; }
    pending.current = true;
    setSaving(true);
    setNote("");
    const live = () => mounted.current && pending.current;
    try {
      const result = await saveRemoteSettings(callHostRpc, { cwd, initial: saved, workspaces, live });
      if (!live()) return;
      if (result === "invalid") { setNote("未保存。请检查主机、目录是否有效或重复，最多 12 项。"); return; }
      if (result === "stale") { setNote("工作区、配置或插件状态已变化，请重新核对。"); return; }
      if (result === "unconfirmed") { setNote("无法确认配置生效，请检查插件状态后重试。"); return; }
      setSaved(workspaces); setDraft(workspaces); setEditing(null); setRemove(null);
      setNote("配置已保存，未发起连接。");
      await catalog.refetch();
    } catch { if (live()) setNote("无法确认配置已保存，请检查插件状态后重试。"); }
    finally { pending.current = false; if (mounted.current) setSaving(false); }
  }

  return <div className="rw-entry" data-qj-plugin={PLUGIN_ID}>
    <div className="rw-controls">
      <h3>SSH 主机</h3>
      <Button variant="ghost" size="sm" disabled={busy || catalog.loading} onClick={() => void catalog.refetch()}>
        <RefreshCw size={14} aria-hidden />刷新
      </Button>
      <Button size="sm" disabled={!synchronized || busy || profiles.length >= 12} onClick={() => edit(profiles.length)}>
        <Plus size={14} aria-hidden />添加主机
      </Button>
    </div>
    <input type="search" placeholder="搜索主机、用户或路径…" aria-label="搜索主机" disabled={remove !== null} value={filter}
      onChange={(event) => setFilter(event.currentTarget.value)} />
    {matches.length > 0 ? <ul className="rw-configured">
      {matches.map((profile) => {
        const index = profiles.indexOf(profile);
        return <li key={profile.id}>
          <Globe size={16} aria-hidden />
          <div className="rw-target-name"><bdi>{profile.destination}</bdi><code dir="ltr">{profile.root}</code></div>
          {remove === index ? <>
            <span>确认移除？</span>
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => setRemove(null)}>取消</Button>
            <Button variant="danger" size="sm" disabled={saving} onClick={(event) => { if (event.isTrusted) void save(updateEntry(saved, index)); }}>移除</Button>
          </> : <>
            <Button variant="ghost" size="sm" aria-label={"编辑 " + profile.destination + " " + profile.root}
              disabled={busy || !synchronized} onClick={() => edit(index)}><Pencil size={14} aria-hidden />编辑</Button>
            <Button variant="ghost" size="sm" aria-label={"移除 " + profile.destination + " " + profile.root}
              disabled={busy || !synchronized} onClick={() => setRemove(index)}><Trash2 size={14} aria-hidden /></Button>
          </>}
        </li>;
      })}
    </ul> : editing !== null ? null : <p role="status" className="rw-message-box">{catalog.loading ? "正在读取…" : catalog.error ? "无法读取已配置主机。"
      : catalog.data?.invalidConfiguration ? "当前配置无效，请编辑下方的原始配置。" : profiles.length ? "没有匹配的主机。" : "暂无主机。添加主机后即可选择远程目录。"}</p>}

    {editing !== null && <form className="rw-editor-form" onSubmit={(event) => {
      event.preventDefault();
      if (event.nativeEvent.isTrusted) void save(updateEntry(saved, editing, fields));
    }}>
      <h3>{editing === profiles.length ? "添加主机" : "编辑主机"}</h3>
      <div className="rw-grid">
        <label>主机<input required placeholder="build.example" autoFocus dir="ltr" value={fields.host}
          onChange={(event) => setFields({ ...fields, host: event.currentTarget.value })} /></label>
        <label>端口<input type="number" required min={1} max={65535} value={fields.port}
          onChange={(event) => setFields({ ...fields, port: event.currentTarget.value })} /></label>
        <label>用户<input required placeholder="dev" dir="ltr" value={fields.user}
          onChange={(event) => setFields({ ...fields, user: event.currentTarget.value })} /></label>
        <label>远程目录<input required placeholder="/srv/project" dir="ltr" value={fields.root}
          onChange={(event) => setFields({ ...fields, root: event.currentTarget.value })} /></label>
      </div>
      <div className="rw-controls">
        <Button type="submit" disabled={saving}>{saving ? "正在保存…" : "保存主机"}</Button>
        <Button type="button" variant="ghost" disabled={saving} onClick={() => { setEditing(null); setNote(""); }}>取消</Button>
      </div>
    </form>}
    {note && <p role="status" className="rw-note">{note}</p>}
    <p className="rw-note">仅保存只读目标，不自动连接。使用系统 OpenSSH 公钥登录，主机密钥需事先验证。</p>
    <div className="rw-controls">
      <Button variant="secondary" disabled={busy} onClick={onOpenPicker}>添加工作区 · 远程</Button>
    </div>
    <details className="rw-advanced" open={catalog.data?.invalidConfiguration || undefined}>
      <summary>编辑原始配置</summary>
      <form className="rw-entry" onSubmit={(event) => {
        event.preventDefault();
        if (event.nativeEvent.isTrusted) void save(draft);
      }}>
        <label htmlFor={fid}>只读 SSH 工作区</label>
        <textarea id={fid} rows={3} maxLength={8192} spellCheck={false} autoComplete="off" dir="ltr" value={draft}
          disabled={saving || editing !== null || remove !== null} placeholder="dev@build.example /srv/project; docs@staging.example:2222 /srv/docs"
          onChange={(event) => { setDraft(event.currentTarget.value); setNote(""); }} />
        <p className="rw-note">每项填写 <code>用户@主机[:端口] /绝对路径</code>，用英文分号分隔，最多 12 项。请勿填写密码或私钥。</p>
        <div className="rw-controls">
          <Button type="submit" disabled={saving || draft === saved}>{saving ? "正在保存…" : "保存配置"}</Button>
          <Button type="button" variant="ghost" disabled={saving || draft === saved} onClick={() => { setDraft(saved); setNote(""); }}>还原草稿</Button>
        </div>
      </form>
    </details>
  </div>;
}
