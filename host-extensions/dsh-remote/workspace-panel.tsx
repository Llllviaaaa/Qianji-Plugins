import { reviewedRpc } from "./review-client.tsx";
import { callHostRpc, openSettingsPage, useHostRpcQuery } from "@qianji/client";
import { ArrowLeft, ChevronDown, ChevronRight, FileText, Folder, Globe, Link2, Lock, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ChangeEvent } from "react";
import {
  PREVIEW_BYTES, RPC, SEARCH_BUDGET, SEARCH_IGNORED_DIRS, SEARCH_QUERY_LENGTH, RemoteFault,
  type DirectoryView, type EntryKind, type OpenWorkspace, type ProfileCatalog, type RemoteError,
  type Reply, type SearchOptions, type SearchResult, type TextPreview,
} from "./protocol.ts";
import { approveAndLoad, createEntryFlow, findTarget, SETTINGS_PAGE } from "./entry-flow.ts";
import { appendBatch, LIMIT_LABEL, SEARCH_LABEL, type SearchHistory } from "./search-results.ts";

const ERRORS: Record<RemoteError, string> = {
  changed: "远程目录或正在检索的文件已变化。请重新开始搜索。",
  invalid_request: "此路径或请求不受支持。请返回上一级目录。",
  unknown_profile: "找不到此配置。请刷新配置列表。",
  expired: "只读访问已结束。请重新打开工作区。",
  busy: "另一项 SSH 操作尚未结束。请稍后重试。",
  not_approved: "未获得打开许可。请重试并确认千机的提示。",
  ssh_unavailable: "未找到系统 OpenSSH 客户端，或无法启动它。",
  host_key: "无法验证主机密钥。请通过可信渠道核对密钥及本机的 known_hosts，然后重试。",
  authentication: "SSH 公钥认证失败。请检查账户和本机的 SSH 密钥或系统代理。",
  sftp_unavailable: "服务器未提供 SFTP 子系统。请联系服务器管理员。",
  connection: "连接失败。请检查主机、端口及千机宿主连接，然后重试。",
  cancelled: "操作已取消。请重试。",
  timeout: "SSH 操作超时。请检查网络和服务器状态。",
  protocol: "服务器未返回可识别的 SFTP v3 响应。",
  limit: "服务器的响应超过读取限制。请选择较小的目录或文件。",
  outside_root: "路径不在配置的根目录内，或包含符号链接。请使用真实路径。",
  wrong_kind: "条目已变更，或不是可打开的目录或普通文件。请刷新目录。",
  not_found: "找不到远程条目。请检查配置路径或刷新目录。",
  permission: "远程账户无权读取此条目。",
  remote_error: "服务器未完成读取。请刷新目录或检查服务器设置。",
  not_text: "无法预览此文件。仅支持 UTF-8 纯文本。",
};

const KIND_LABEL: Record<EntryKind, string> = {
  directory: "目录", file: "文本预览", link: "符号链接 · 不跟随", other: "不支持",
};

// Prefix non-root routes so even a remote folder named `constructor` cannot
// collide with properties inherited by the renderer's cache object.
const routeKey = (trail: string[]) => trail.length ? `/${trail.join("/")}` : "";

type FileView = { path: string[]; body: TextPreview; line?: number };

function NumberedPreview({ preview }: { preview: FileView }) {
  const lines = useMemo(() => preview.body.text.replace(/\r\n|\r/gu, "\n").split("\n"), [preview.body.text]);
  const active = preview.line != null && preview.line <= lines.length;
  const target = useRef<HTMLSpanElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const gutter = useMemo(() => lines.map((_, index) => index + 1).join("\n"), [lines]);
  useEffect(() => { (target.current ?? region.current)?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [preview]);
  const index = (preview.line ?? 1) - 1;
  return <>
    <p className="rw-caption">
      {preview.body.truncated ? `仅显示前 ${PREVIEW_BYTES / 1024} KiB` : `${preview.body.bytes.toLocaleString()} 字节`}
      {" · 只读 UTF-8"}
      {preview.line && (active ? ` · 第 ${preview.line} 行` : " · 文件已变化，原行号不可用")}
    </p>
    {preview.body.text === "" ? <p className="rw-empty">没有可显示的文本。</p> :
      <div className="rw-preview" ref={region} tabIndex={0} dir="ltr" role="region" aria-label="文件文本预览">
        <pre className="rw-gutter" aria-hidden="true">{gutter}</pre>
        <pre className="rw-code">{active ? <>
          {index > 0 && `${lines.slice(0, index).join("\n")}\n`}
          <span className="rw-target" ref={target}>{lines[index] || " "}</span>
          {index + 1 < lines.length && `\n${lines.slice(index + 1).join("\n")}`}
        </> : lines.join("\n")}</pre>
      </div>}
  </>;
}

async function request<T>(method: string, parameters: Record<string, unknown>): Promise<T> {
  const reply = await (method === RPC.open ? reviewedRpc : callHostRpc)<Reply<T>>(method, parameters);
  if (!reply.ok) throw new RemoteFault(reply.error);
  return reply.value;
}

function release(access: string): void {
  void callHostRpc(RPC.close, { access }).catch(() => { /* the Host also expires/revokes grants */ });
}

function formatPath(root: string, trail: string[]): string {
  return trail.length ? `${root === "/" ? "" : root}/${trail.join("/")}` : root;
}

function EntryIcon({ kind }: { kind: EntryKind }) {
  const Icon = kind === "directory" ? Folder : kind === "link" ? Link2 : FileText;
  return <Icon size={15} aria-hidden />;
}

const operationId = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),
  (byte) => byte.toString(16).padStart(2, "0")).join("");

export function WorkspaceEntry({ flow }: { flow: ReturnType<typeof createEntryFlow> }) {
  const state = useSyncExternalStore(flow.subscribe, flow.snapshot);
  return <WorkspacePanel key={state.generation} initialProfile={state.profileId} />;
}

function WorkspacePanel({ initialProfile }: { initialProfile: string }) {
  const query = useHostRpcQuery<ProfileCatalog>(RPC.profiles);
  const profiles = query.data?.profiles ?? [];
  const [selection, setSelection] = useState(initialProfile);
  const profile = query.error ? undefined : findTarget(profiles, selection);
  const [workspace, setWorkspace] = useState<OpenWorkspace | null>(null);
  const [directory, setDirectory] = useState<DirectoryView | null>(null);
  const [tree, setTree] = useState<Record<string, DirectoryView>>({});
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([""]));
  const [preview, setPreview] = useState<FileView | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [scope, setScope] = useState<"root" | "folder">("folder");
  const [options, setOptions] = useState<SearchOptions>({ query: "", mode: "name", caseSensitive: false, skipCommon: true });
  const [fileName, setFileName] = useState("");
  const [results, setResults] = useState<SearchHistory | null>(null);
  const [lastSearch, setLastSearch] = useState<{ path: string[]; options: SearchOptions } | null>(null);
  const [searching, setSearching] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [searchStatus, setSearchStatus] = useState("");
  const searchJob = useRef<{ access: string; searchId: string } | null>(null);
  const [activity, setActivity] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controlId = useId();
  const viewId = useId();

  const current = useRef<OpenWorkspace | null>(null);
  const opening = useRef<string | null>(null);
  const pending = useRef(false);
  const revision = useRef(0);
  const forget = useCallback(() => {
    revision.current++;
    pending.current = false;
    if (opening.current) {
      void callHostRpc(RPC.cancelOpen, { requestId: opening.current }).catch(() => { /* late approval is discarded too */ });
      opening.current = null;
    }
    if (current.current) release(current.current.access);
    current.current = null;
  }, []);
  useEffect(() => forget, [forget]);

  const disconnect = useCallback((message: string | null = null) => {
    forget();
    setWorkspace(null);
    setDirectory(null);
    setTree({});
    setExpanded(new Set([""]));
    setPreview(null);
    setSearchOpen(false);
    setOptions({ query: "", mode: "name", caseSensitive: false, skipCommon: true });
    setScope("folder");
    setFileName("");
    setResults(null);
    setLastSearch(null);
    setSearchStatus("");
    setSearching(false);
    setStopping(false);
    searchJob.current = null;
    setActivity(null);
    setError(message);
  }, [forget]);

  useEffect(() => {
    if (!workspace) return;
    const timer = setTimeout(() => disconnect(ERRORS.expired), Math.max(0, workspace.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [workspace, disconnect]);

  async function run(label: string, work: (ticket: number) => Promise<void>): Promise<void> {
    if (pending.current) return;
    pending.current = true;
    const ticket = ++revision.current;
    setActivity(label);
    setError(null);
    try { await work(ticket); }
    catch (cause) {
      if (ticket !== revision.current) return;
      if (cause instanceof RemoteFault && cause.code === "expired") disconnect(ERRORS.expired);
      else setError(cause instanceof RemoteFault ? ERRORS[cause.code] : ERRORS.connection);
    } finally {
      if (ticket === revision.current) {
        pending.current = false;
        setActivity(null);
      }
    }
  }

  async function load(access: string, trail: string[], ticket: number) {
    const listing = await request<DirectoryView>(RPC.list, { access, trail });
    if (ticket === revision.current) displayDirectory(listing);
  }

  function displayDirectory(listing: DirectoryView) {
    const trail = listing.path;
    setDirectory(listing);
    setExpanded((old) => {
      const key = routeKey(trail);
      const next = new Set(old);
      next.delete(key);
      next.add(key);
      const oldest = [...next].find((folder) => folder !== "" && folder !== key);
      if (next.size > 48 && oldest !== undefined) next.delete(oldest);
      return next;
    });
    setTree((old) => {
      const key = routeKey(trail);
      const next = { ...old };
      delete next[key];
      next[key] = listing;
      const folders = Object.keys(next);
      const oldest = folders.find((folder) => folder !== "" && folder !== key);
      if (folders.length > 48 && oldest !== undefined) delete next[oldest];
      return next;
    });
    setPreview(null);
  }

  function open(reconnect = false) {
    const target = reconnect ? current.current?.profile : profile;
    if (!target || pending.current || (!reconnect && current.current)) return;
    if (reconnect) disconnect();
    void run("请在千机确认是否打开此工作区…", async (ticket) => {
      const requestId = operationId();
      opening.current = requestId;
      try {
        await approveAndLoad({ request, profileId: target.id, requestId,
          live: () => ticket === revision.current, release,
          onOpen(opened) {
            opening.current = null;
            current.current = opened;
            setWorkspace(opened);
            setActivity("正在连接并读取根目录…");
          },
          onDirectory: displayDirectory,
        });
      } finally { if (opening.current === requestId) opening.current = null; }
    });
  }

  function browse(trail: string[]) {
    const access = current.current?.access;
    if (access) void run("正在读取目录…", (ticket) => load(access, trail, ticket));
  }

  function openFile(trail: string[], line?: number) {
    const access = current.current?.access;
    if (!access) return;
    void run("正在读取文本预览…", async (ticket) => {
      const body = await request<TextPreview>(RPC.preview, { access, trail });
      if (ticket === revision.current) setPreview({ path: trail, body, line });
    });
  }

  const trail = directory?.path ?? [];
  const path = formatPath(workspace?.profile.root ?? profile?.root ?? "/", preview?.path ?? trail);
  const visibleFolder = !!tree[""] && trail.every((name, index) => {
    const parent = tree[routeKey(trail.slice(0, index))];
    const key = routeKey(trail.slice(0, index + 1));
    return parent?.entries.some((entry) => entry.kind === "directory" && entry.name === name) &&
      expanded.has(key) && !!tree[key];
  });
  const busy = activity !== null;

  function startSearch(action: "start" | "retry" | "next" = "start") {
    const access = current.current?.access;
    const previous = action === "next" ? results : null;
    if (action === "next" && (!lastSearch || !previous?.continuation)) return;
    const saved = action !== "start" ? lastSearch : null;
    const settings = saved?.options ?? (options.mode === "content" && fileName.trim() ? { ...options, fileName: fileName.trim() } : options);
    const start = saved?.path ?? (scope === "root" ? [] : trail);
    if (!access || pending.current || !settings.query.trim()) return;
    const searchId = operationId();
    void run("正在递归搜索…", async (ticket) => {
      const job = { access, searchId };
      searchJob.current = job;
      setSearching(true);
      setStopping(false);
      setSearchStatus("");
      if (!previous) setResults(null);
      setLastSearch({ path: start, options: settings });
      try {
        const body = await request<SearchResult>(RPC.search, {
          ...job, trail: start, options: settings, ...(previous ? { continuation: previous.continuation } : {}),
        });
        if (ticket === revision.current) setResults(appendBatch(previous, body));
      } catch (cause) {
        if (cause instanceof RemoteFault && cause.code === "cancelled") {
          if (ticket === revision.current) setSearchStatus(previous ? "已停止本批搜索，可继续上次进度。" : "搜索已停止。可重新开始搜索。");
        } else if (previous && cause instanceof RemoteFault && (cause.code === "changed" || cause.code === "invalid_request")) {
          if (ticket === revision.current) setResults({ ...previous, continuation: undefined });
          throw cause;
        } else throw cause;
      } finally {
        if (ticket === revision.current) {
          searchJob.current = null;
          setSearching(false);
          setStopping(false);
        }
      }
    });
  }

  function stopSearch() {
    const job = searchJob.current;
    if (!job || stopping) return;
    setStopping(true);
    void request(RPC.stopSearch, job).catch(() => {
      if (searchJob.current !== job) return;
      setStopping(false);
      setError("未能停止搜索。请重试，或关闭访问。");
    });
  }

  function renderTree(listing: DirectoryView, head = false) {
    return <ul className={head ? "rw-entries" : "rw-branch"} aria-label={head ? "远程目录树" : undefined}>
      {listing.entries.map((entry) => {
        const next = [...listing.path, entry.name];
        const key = routeKey(next);
        const folder = entry.kind === "directory";
        const accessible = folder || entry.kind === "file";
        const unfolded = folder && expanded.has(key);
        const selected = routeKey(preview?.path ?? trail) === key;
        const row = <><EntryIcon kind={entry.kind} /><bdi className="rw-filename">{entry.name}</bdi>
          {folder ? (unfolded ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />)
            : !accessible && <small>{KIND_LABEL[entry.kind]}</small>}</>;
        return <li key={entry.name}>{accessible
          ? <button type="button" className="rw-row" title={entry.name} disabled={busy}
              aria-current={selected ? "true" : undefined}
              aria-expanded={folder ? unfolded : undefined}
              aria-label={`${entry.name}，${KIND_LABEL[entry.kind]}`}
              onClick={(event) => {
                if (!event.isTrusted) return;
                if (!folder) { openFile(next); return; }
                if (unfolded && routeKey(trail) === key) {
                  setExpanded((old) => { const changed = new Set(old); changed.delete(key); return changed; });
                } else if (tree[key]) {
                  setDirectory(tree[key]);
                  setExpanded((old) => new Set([...old, key]));
                  setPreview(null);
                  setError(null);
                } else browse(next);
              }}>{row}</button>
          : <div className="rw-row rw-inactive" title={entry.name}>{row}</div>}
          {unfolded && tree[key] && renderTree(tree[key])}
        </li>;
      })}
      {listing.limited && <li className="rw-note">· 仅显示部分内容</li>}
      {listing.omitted > 0 && <li className="rw-note">· {listing.omitted} 个名称不受支持</li>}
      {listing.entries.length === 0 && <li className="rw-note">这个目录没有可显示的条目。</li>}
    </ul>;
  }

  return (
    <section className="rw-shell" aria-label="SSH 远程工作区">
      <header className="rw-header">
        <div className="rw-heading"><Globe size={16} aria-hidden /><h2>远程工作区</h2></div>
        <span className="rw-badge"><Lock size={12} aria-hidden /> 只读 SSH</span>
      </header>
      <div className="rw-setup">
        {profiles.length > 0 && <>
          <label htmlFor={controlId}>工作区配置</label>
          <div className="rw-controls">
            <select id={controlId} value={workspace?.profile.id ?? profile?.id ?? ""} disabled={busy}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => {
                setSelection(event.currentTarget.value);
                disconnect();
              }}>
              {!profile && !workspace && <option value="">请选择目标</option>}
              {profiles.map((item) => <option key={item.id} value={item.id}>{item.destination} · {item.root}</option>)}
            </select>
            {workspace
              ? <button type="button" onClick={() => disconnect()}>关闭访问</button>
              : busy ? <button type="button" onClick={() => disconnect()}>取消打开</button>
                : <button type="button" className="rw-primary" disabled={!profile || query.loading} onClick={(event) => { if (event.isTrusted) open(); }}>打开</button>}
          </div>
          {!workspace && <p className="rw-note">{selection && !profile ? "原选择已失效，请重新选择。" : "打开前需确认。仅浏览、搜索和预览，不会保存文件。"}</p>}
        </>}
        {!workspace && <>
          {(query.error || profiles.length === 0) && (
            <p className="rw-note" role={query.error || query.data?.invalidConfiguration ? "alert" : "status"}>
              {query.error ? "无法读取工作区配置。请检查宿主连接，然后重试。"
                : query.loading ? "正在读取工作区配置…"
                  : query.data?.invalidConfiguration ? "工作区配置格式有误。请检查每项的主机和绝对根路径。"
                    : "还没有 SSH 工作区。请在插件设置中添加已验证主机的工作区。"}
            </p>
          )}
          <div className="rw-actions">
            <button type="button" disabled={busy} onClick={() => openSettingsPage(SETTINGS_PAGE)}>远程工作区设置</button>
            <button type="button" disabled={busy || query.loading} onClick={() => void query.refetch()}><RefreshCw size={13} aria-hidden />刷新配置</button>
          </div>
        </>}
      </div>

      {workspace && <>
        <div className="rw-location">
          <div className="rw-endpoint"><span>{workspace.profile.destination}</span><span>只读访问已授权</span></div>
          <code dir="ltr" title={path}>{path}</code>
        </div>
        <div className="rw-tools" aria-controls={viewId}>
          <button type="button" disabled={busy || trail.length === 0}
            onClick={(event) => { if (event.isTrusted) browse(trail.slice(0, -1)); }}>
            <ArrowLeft size={14} aria-hidden />上一级
          </button>
          <button type="button" disabled={busy} onClick={(event) => { if (event.isTrusted) browse(trail); }}>
            <RefreshCw size={13} aria-hidden />刷新目录
          </button>
          <button type="button" aria-expanded={searchOpen} disabled={searching} onClick={() => setSearchOpen(!searchOpen)}>
            <Search size={14} aria-hidden />搜索
          </button>
          <button type="button" disabled={busy} onClick={(event) => { if (event.isTrusted) open(true); }}>重新连接</button>
        </div>
      </>}

      {activity && <p className="rw-message" role="status">{activity}</p>}
      {error && <p className="rw-error" role="alert">{error}</p>}
      {workspace && <div id={viewId} className="rw-view">
        {searchOpen && <section className="rw-search" aria-label="递归搜索">
          <form onSubmit={(event) => { event.preventDefault(); if (event.nativeEvent.isTrusted) startSearch(); }}>
            <div className="rw-controls">
              <input aria-label="搜索文字" placeholder="输入文件名或内容…" type="search"
                value={options.query} maxLength={SEARCH_QUERY_LENGTH} disabled={busy}
                onChange={(event) => setOptions({ ...options, query: event.currentTarget.value })} />
              <select aria-label="搜索模式" value={options.mode} disabled={busy}
                onChange={(event) => {
                  const mode = event.currentTarget.value;
                  if (mode === "name" || mode === "files" || mode === "directories" || mode === "content") {
                    setOptions({ ...options, mode });
                  }
                }}>
                <option value="name">文件 / 目录名</option><option value="files">文件名</option>
                <option value="directories">目录名</option><option value="content">文本内容</option>
              </select>
              {searching ? <button type="button" disabled={stopping} onClick={(event) => { if (event.isTrusted) stopSearch(); }}>
                {stopping ? "正在停止…" : "停止"}</button>
                : <button type="submit" className="rw-primary" disabled={busy || !options.query.trim()}>开始搜索</button>}
            </div>
            <label className="rw-scope">范围 <select aria-label="搜索范围" value={scope} disabled={busy}
              onChange={(event) => setScope(event.currentTarget.value === "root" ? "root" : "folder")}>
              <option value="folder">当前目录</option><option value="root">工作区根目录</option>
            </select> <bdi>{formatPath(workspace.profile.root, scope === "root" ? [] : trail)}</bdi></label>
            {options.mode === "content" && <>
              <label className="rw-controls">文件名包含
                <input type="search" disabled={busy} value={fileName} placeholder="可选，例如 .ts 或 README"
                  maxLength={SEARCH_QUERY_LENGTH} onChange={(event) => setFileName(event.currentTarget.value)} />
              </label>
              <p className="rw-note">每批最多读取 {SEARCH_BUDGET.files} 个文件，每个文件只查前 {PREVIEW_BYTES / 1024} KiB 的完整行。</p>
            </>}
            <details><summary>搜索选项</summary>
              <label><input type="checkbox" disabled={busy} checked={options.caseSensitive}
                onChange={(event) => setOptions({ ...options, caseSensitive: event.currentTarget.checked })} /> 区分大小写</label>
              <label title={SEARCH_IGNORED_DIRS.join(", ")}><input type="checkbox" disabled={busy} checked={options.skipCommon}
                onChange={(event) => setOptions({ ...options, skipCommon: event.currentTarget.checked })} /> 跳过常见生成目录</label>
            </details>
          </form>
          {searchStatus && <p role="status" className="rw-note">{searchStatus}</p>}
          {!searching && lastSearch && <div className="rw-resultbar">
            {results && <span role="status">{results.totalHits} 项 · {results.batches} 批 · {results.continuation ? "还有未查的内容" : results.limits.length ? "部分结果" : "扫描结束"}</span>}
            {results?.continuation && <button type="button" className="rw-primary" disabled={busy}
              onClick={(event) => { if (event.isTrusted) startSearch("next"); }}>继续搜索下一批</button>}
            <button type="button" disabled={busy} onClick={(event) => { if (event.isTrusted) startSearch("retry"); }}>重试上次搜索</button>
          </div>}
          {results && lastSearch && <>
            <p className="rw-note">{SEARCH_LABEL[lastSearch.options.mode]}「<bdi>{lastSearch.options.query}</bdi>」 · <bdi>{formatPath(workspace.profile.root, lastSearch.path)}</bdi>
              {lastSearch.options.fileName && <> · 文件名包含「<bdi>{lastSearch.options.fileName}</bdi>」</>}
            </p>
            <p className="rw-note">已查 {results.directories} 个目录、{results.entries} 个条目
              {lastSearch.options.mode === "content" && <>，尝试读取 {results.files}
                {results.remainingFiles != null && <> / {results.files + results.remainingFiles}</>} 个文件</>}，跳过 {results.skipped} 项。</p>
            <details><summary>扫描详情</summary>
              <p className="rw-note">{lastSearch.options.caseSensitive ? "区分" : "忽略"}大小写。最多递归 {SEARCH_BUDGET.depth} 层。
                {lastSearch.options.skipCommon && <>跳过 {SEARCH_IGNORED_DIRS.join("、")}。</>}
                仅检索可读取的普通文件和目录，跳过链接、特殊条目和不支持的名称。内容搜索还会跳过非文本文件。</p>
              {results.limits.length > 0 && <p className="rw-note">达到限制：{results.limits.map((limit) => LIMIT_LABEL[limit]).join("、")}。
                {results.continuation ? "继续时沿用上次的范围和选项。" : "可以缩小范围后重试。"}</p>}
            </details>
            {results.totalHits > results.hits.length && <p className="rw-note">仅显示最近 {results.hits.length} 条命中。</p>}
            {results.hits.length === 0 && <p className="rw-note">已查范围内没有匹配结果。</p>}
            <ul className="rw-results" aria-label="搜索结果">
              {results.hits.map((hit) => {
                const line = hit.kind === "line" ? hit.line : undefined;
                const label = hit.path.join("/");
                return <li key={`${label}:${line ?? ""}`}><button type="button" className="rw-row" disabled={busy}
                  title={label} onClick={(event) => {
                    if (!event.isTrusted) return;
                    if (hit.kind === "directory") browse(hit.path); else openFile(hit.path, line);
                  }}><EntryIcon kind={hit.kind === "directory" ? "directory" : "file"} />
                  <span className="rw-hit"><bdi className="rw-filename">{label}{line ? `:${line}` : ""}</bdi>
                    {hit.kind === "line" && <bdi className="rw-snippet">{hit.excerpt}</bdi>}</span>
                  <ChevronRight size={13} aria-hidden />
                </button></li>;
              })}
            </ul>
          </>}
        </section>}
        <div className="rw-workspace">
          <section className="rw-explorer" aria-label="远程文件浏览器">
            <p className="rw-caption"><Folder size={13} aria-hidden /> 文件树</p>
            {tree[""] && renderTree(tree[""], true)}
            {directory && !visibleFolder && <>
              <p className="rw-caption"><bdi title={formatPath(workspace.profile.root, trail)}>{trail.join("/")}</bdi></p>
              {renderTree(directory, true)}
            </>}
          </section>
          <section className="rw-editor" aria-label="只读文本编辑区">
            <div className="rw-filebar"><FileText size={14} aria-hidden />
              <bdi className="rw-filename" title={preview?.path.join("/")}>{preview?.path.at(-1) ?? "文本预览"}</bdi>
              {preview && <button type="button" onClick={() => { setPreview(null); setError(null); }}>关闭预览</button>}
            </div>
            {preview ? <NumberedPreview preview={preview} /> : <p className="rw-empty">打开文件或搜索结果，在此查看文本。</p>}
          </section>
        </div>
      </div>}
    </section>
  );
}
