import { registerReviews } from "./review-client.tsx";
import type {} from "@qianji/client-slots";
import type { Context } from "@deepseek-ai/cordis";
import { getActiveSessionSnapshot, openPluginPage, showToast, useActiveSession, useActiveWorkspace, useHostRpcQuery, type WorkbenchSlotContext } from "@qianji/client";
import { Badge, Button, Dialog, IconButton, Input, Select } from "@qianji/client-primitives";
import { ArrowLeft, History, RefreshCw, Search } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { LIMITS, RPC, RUNTIME_FILES, type EntryView, type MemoryRef, type MemorySessionOption, type MemoryState, type MemoryTarget, type Receipt, type RpcResult, type SearchPage } from "./model.ts";
import { Composition, Editor, memoryLabel, receiptKey, ReceiptList, requestMemoryNavigation, targetOf, useMemoryNavigation } from "./memory-ui.tsx";
import { canKeepIntent, canKeepPicked, directoryWorkspace, pageScope, replyExcerpt, scopeArgs, scopeFromSlot, type Intent, type MemoryScope } from "./navigation.ts";
import { panelCss } from "./styles.ts";

function BrainIcon({ size = 15 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 6a3.2 3.2 0 0 0-6.4-.3A4.2 4.2 0 0 0 3.7 12a4.1 4.1 0 0 0 1.8 6.6 3.4 3.4 0 0 0 6.5-1.3V6Zm0 0a3.2 3.2 0 0 1 6.4-.3 4.2 4.2 0 0 1 1.9 6.3 4.1 4.1 0 0 1-1.8 6.6 3.4 3.4 0 0 1-6.5-1.3" />
    <path d="M5.6 5.7c0 1.4.8 2.2 2 2.6m10.8-2.6c0 1.4-.8 2.2-2 2.6M4 12c1.4.7 2.5.6 3.5-.3m13 .3c-1.4.7-2.5.6-3.5-.3M12 16c-.5-1.2-1.5-1.8-2.7-1.8M12 16c.5-1.2 1.5-1.8 2.7-1.8"/>
  </svg>;
}

const PAGE_ID = "dsh_mnemon-memory";
let intentId = 0;
const kinds = [{ value: "", label: "全部类型" }, { value: "doc", label: "文档" }, { value: "fact", label: "事实" }];
const statuses = [{ value: "active", label: "未归档" }, { value: "archived", label: "已归档" }, { value: "all", label: "全部状态" }];

function kindLabel(kind: EntryView["snapshot"]["kind"]): string {
  return kind === "doc" ? "文档" : "事实";
}

function Refresh({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return <IconButton type="button" size="sm" variant="ghost" aria-label="刷新档案" tooltip="刷新档案"
    disabled={busy} onClick={onClick}><RefreshCw size={14} /></IconButton>;
}

function Notice({ error, children }: { error?: string | null; children: string }) {
  return error ? <p className="mn-notice mn-error" role="alert">{error}</p>
    : <p className="mn-notice" role="status">{children}</p>;
}

function CatalogPage({ scope, target, query, kind, status, offset, setOffset, openEntry }: {
  scope: MemoryScope; target: MemoryTarget; query: string; kind: string; status: string; offset: number;
  setOffset: (offset: number) => void; openEntry: (id: string) => void;
}) {
  const result = useHostRpcQuery<RpcResult<SearchPage>>(RPC.sourceSearch, { ...scopeArgs(scope), ...target, query, kind: kind || undefined, status, offset });
  const page = result.data?.ok ? result.data.data : undefined;
  const error = result.error ?? (result.data?.ok === false ? result.data.error : null);
  return (
    <section className="mn-flow" aria-label="档案目录" aria-busy={result.loading}>
      <div className="mn-line">
        <h3>{page ? `${page.total} 条档案` : "档案目录"}</h3>
        <Refresh busy={result.loading} onClick={() => void result.refetch()} />
      </div>
      {error || !page ? <Notice error={error}>正在读取档案…</Notice> : (
        <>
          {page.hits.length ? (
            <ul className="mn-index">
              {page.hits.map((hit) => (
                <li key={hit.id}>
                  <button type="button" className="mn-entry" onClick={() => openEntry(hit.id)}>
                    <span className="mn-line mn-entry-name"><strong>{hit.title}</strong><Badge>{kindLabel(hit.kind)}</Badge></span>
                    <span className="mn-meta">{hit.id} / 第 {hit.revision} 版{hit.archived ? " / 已归档" : ""}</span>
                    {hit.snippet && <span className="mn-snippet">{hit.snippet}</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : <Notice>{query || kind || status !== "active" ? "没有匹配的档案。试试其他关键词或筛选条件。" : "还没有条目。点击「新建条目」，或在对话中点击回复下方的脑形图标。"}</Notice>}
          {(offset > 0 || page.total > page.limit) && (
            <div className="mn-line" aria-label="分页">
              <Button type="button" size="sm" variant="secondary" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - page.limit))}>上一页</Button>
              <span className="mn-meta">{page.hits.length ? `${offset + 1}–${offset + page.hits.length}` : "0"} / {page.total}</span>
              <Button type="button" size="sm" variant="secondary" disabled={offset + page.limit >= page.total} onClick={() => setOffset(offset + page.limit)}>下一页</Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Snapshot({ snapshot }: { snapshot: EntryView["snapshot"] }) {
  return (
    <div className="mn-flow">
      <div className="mn-actions">
        <Badge>{kindLabel(snapshot.kind)}</Badge>
        {snapshot.archived && <Badge variant="warning">已归档</Badge>}
        <time className="mn-meta" dateTime={snapshot.updatedAt}>{new Date(snapshot.updatedAt).toLocaleString()}</time>
      </div>
      <h3>{snapshot.title}</h3>
      {/* Render Markdown source as text. No HTML, image fetches, or executable links. */}
      <pre className="mn-notes">{snapshot.body}</pre>
    </div>
  );
}

function HistoricalSnapshot({ scope, target, id, revision }: { scope: MemoryScope; target: MemoryTarget; id: string; revision: number }) {
  const { data, error } = useHostRpcQuery<RpcResult<EntryView>>(RPC.sourceRead, { ...scopeArgs(scope), ...target, id, revision });
  return data?.ok && !error ? <Snapshot snapshot={data.data.snapshot} />
    : <Notice error={error ?? (data?.ok === false ? data.error : null)}>正在读取历史版本…</Notice>;
}

function Reader({ scope, target, id, initialRevision, close }: { scope: MemoryScope; target: MemoryTarget; id: string; initialRevision?: number; close?: () => void }) {
  const [version, setVersion] = useState(initialRevision ? String(initialRevision) : "latest");
  const [editing, setEditing] = useState(false);
  const result = useHostRpcQuery<RpcResult<EntryView>>(RPC.sourceRead, { ...scopeArgs(scope), ...target, id });
  const entry = result.data?.ok ? result.data.data : undefined;
  // A receipt can point to the current revision. Keep its pin if a newer one arrives.
  const selected = entry && version === String(entry.snapshot.revision) ? "latest" : version;
  const error = result.error ?? (result.data?.ok === false ? result.data.error : null);
  if (editing && entry) return <Editor scope={scope} targets={[target]} seed={entry} close={() => setEditing(false)} saved={() => {
    setVersion("latest"); setEditing(false); void result.refetch();
  }} />;
  return (
    <section className="mn-flow" aria-label="档案正文" aria-busy={result.loading}>
      <div className="mn-line">
        {close ? <Button type="button" size="sm" variant="ghost" onClick={close}><ArrowLeft size={14} />返回目录</Button> : <span>{memoryLabel(target)}</span>}
        <Refresh busy={result.loading} onClick={() => { setVersion("latest"); void result.refetch(); }} />
      </div>
      {error || !entry ? <Notice error={error}>正在读取正文…</Notice> : (
        <>
          <div className="mn-line mn-reader-meta">
            <code className="mn-meta">{id}</code>
            <Select aria-label="版本" value={selected} onValueChange={setVersion} options={[
              { value: "latest", label: `当前 · 第 ${entry.snapshot.revision} 版` },
              ...(selected !== "latest" && !entry.history.some((item) => String(item.revision) === version)
                ? [{ value: version, label: `第 ${version} 版（已不在保留范围）` }] : []),
              ...entry.history.filter((r) => r.revision !== entry.snapshot.revision)
                .map((r) => ({ value: String(r.revision), label: `第 ${r.revision} 版${r.archived ? "（已归档）" : ""}` })),
            ]} />
            {!entry.snapshot.archived && <Button type="button" size="sm" onClick={() => setEditing(true)}>编辑当前版</Button>}
          </div>
          {selected === "latest" ? <Snapshot snapshot={entry.snapshot} />
            : <HistoricalSnapshot key={version} scope={scope} target={target} id={id} revision={Number(version)} />}
        </>
      )}
    </section>
  );
}

function WorkspaceArchive({ scope, target, newEntry }: { scope: MemoryScope; target: MemoryTarget; newEntry: () => void }) {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("active");
  const [offset, setOffset] = useState(0);
  const [entry, setEntry] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  function navigate(id: string | null) {
    if (scroller.current) {
      scroller.current.scrollTop = 0;
      scroller.current.focus({ preventScroll: true });
    }
    setEntry(id);
  }

  return (
    <div className="mn-flow" ref={scroller} tabIndex={0} role="region" aria-label={entry ? "档案正文" : "浏览档案"}>
      {entry ? <Reader key={entry} scope={scope} target={target} id={entry} close={() => navigate(null)} /> : (
        <div className="mn-flow">
          <form className="mn-flow" role="search" onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            setQuery(draft.trim());
            setOffset(0);
          }}>
            <div className="mn-search">
              <Input type="search" value={draft} maxLength={LIMITS.query} aria-label="搜索档案" placeholder="搜索标题、编号或正文"
                onChange={(event: ChangeEvent<HTMLInputElement>) => setDraft(event.currentTarget.value)} />
              <Button type="submit" size="sm" variant="primary"><Search size={14} />搜索</Button>
            </div>
            <div className="mn-actions">
              <Select aria-label="类型" options={kinds} value={kind} onValueChange={(value) => { setKind(value); setOffset(0); }} />
              <Select aria-label="归档状态" options={statuses} value={status} onValueChange={(value) => { setStatus(value); setOffset(0); }} />
              <Button type="button" size="sm" variant="secondary" onClick={newEntry}>新建条目</Button>
              {query && <Button type="button" size="sm" variant="ghost" onClick={() => { setDraft(""); setQuery(""); setOffset(0); }}>清除搜索</Button>}
            </div>
          </form>
          <CatalogPage key={JSON.stringify([query, kind, status, offset])} scope={scope} target={target} query={query}
            kind={kind} status={status} offset={offset} setOffset={(next) => { navigate(null); setOffset(next); }} openEntry={navigate} />
        </div>
      )}
    </div>
  );
}

const pages = [
  ["status", "状态"], ["runtime", "运行时记忆"], ["documents", "项目档案"], ["spaces", "记忆空间"], ["receipts", "回执"], ["composition", "组合"],
] as const;
type Page = typeof pages[number][0];

function Overview({ state, go }: { state: MemoryState; go: (page: Page) => void }) {
  const { settings, receipts } = state;
  const details = {
    runtime: "USER.md · MEMORY.md",
    documents: "索引与归档",
    spaces: `已激活 ${settings.activeSpaces.length} / ${settings.spaces.length} 个空间`,
  };
  return <section className="mn-flow" aria-label="记忆状态">
    <div className="mn-line">
      <h3>{settings.strategy === "three-tier" ? "分层策略" : "通用策略"}</h3>
      <Button type="button" size="sm" variant="secondary" onClick={() => go("composition")}>去配置</Button>
    </div>
    <p className="mn-meta">{settings.enabled ? "新回合将按所选策略使用已开启的记忆来源。" : "对话记忆已关闭。可手动浏览和存入记忆，或前往配置启用。"}</p>
    <div className="mn-index">
      {pages.map(([name, label]) => name === "runtime" || name === "documents" || name === "spaces" ?
        <button key={name} type="button" className="mn-entry" onClick={() => go(name)}>
          <span className="mn-line"><strong>{label}</strong><Badge>{settings.enabled && settings.sources[name] ? "已启用" : "仅手动"}</Badge></span>
          <span className="mn-meta">{details[name]}</span>
        </button> : null)}
      <button type="button" className="mn-entry" onClick={() => go("receipts")}>
        <span className="mn-line"><strong>回合记忆</strong><span className="mn-meta">{receipts.length} 条回执</span></span>
      </button>
    </div>
  </section>;
}

function ReplyReceipts({ scope, timestamp, open }: { scope: MemoryScope; timestamp: number; open: (ref: MemoryRef) => void }) {
  const result = useHostRpcQuery<RpcResult<Receipt[]>>(RPC.turnReceipts, { ...scopeArgs(scope), timestamp });
  if (result.error || !result.data?.ok || !result.data.data.length) return null;
  const byKind = (kind: "injected" | "read" | "written") => {
    const unique = new Map<string, MemoryRef>();
    if (result.data?.ok) for (const row of result.data.data) {
      for (const ref of row[kind]) unique.set(receiptKey(ref), ref);
    }
    return [...unique.values()];
  };
  const groups = [["注入", byKind("injected")], ["读取", byKind("read")], ["写入", byKind("written")]] as const;
  return <details data-qj-plugin="dsh-mnemon" className="mn-turn" aria-label="本轮记忆">
    <summary>本轮记忆 · {groups.map(([label, refs]) => `${label} ${refs.length}`).join(" · ")}</summary>
    {groups.map(([label, refs]) => refs.length ? <div key={label} className="mn-actions">
      <span>{label}</span>
      {refs.map((ref) => <Button type="button" key={receiptKey(ref)} size="sm" variant="ghost" onClick={() => open(ref)}>
        {memoryLabel(ref)} / {ref.title} · 第 {ref.revision} 版
      </Button>)}
    </div> : null)}
    {groups.every(([, refs]) => !refs.length) && <p>本轮没有使用或写入记忆条目。</p>}
  </details>;
}

function ReplyFooter({ slot, timestamp }: { slot: WorkbenchSlotContext; timestamp: number }) {
  const scope = scopeFromSlot(slot, useActiveSession());
  return scope ? <ReplyReceipts key={JSON.stringify([scope.sessionId, scope.cwd, timestamp])} scope={scope}
    timestamp={timestamp} open={(ref) => openForSlot(slot, ref)} /> : null;
}

function MemoryWorkspace({ scope, initial }: { scope: MemoryScope; initial?: Intent }) {
  const result = useHostRpcQuery<RpcResult<MemoryState>>(RPC.state, scopeArgs(scope), { refreshIntervalMs: 2500 });
  const [page, setPage] = useState<Page>(initial?.entry?.source ?? (initial?.to === "receipts" ? "receipts" : "status"));
  const [file, setFile] = useState<typeof RUNTIME_FILES[number]>(initial?.entry?.source === "runtime" ? initial.entry.file : "MEMORY.md");
  const [space, setSpace] = useState(initial?.entry?.source === "spaces" ? initial.entry.space : "");
  const [entry, setEntry] = useState<MemoryRef | undefined>(initial?.entry);
  const [draft, setDraft] = useState<MemoryTarget>();
  const error = result.error ?? (result.data?.ok === false ? result.data.error : null);
  if (!result.data?.ok || error) return <div className="mn-main"><Notice error={error}>正在读取记忆状态…</Notice>
    {error && <Refresh busy={result.loading} onClick={() => void result.refetch()} />}</div>;
  const { settings, receipts, lastSave } = result.data.data;
  const selectedSpace = settings.spaces.includes(space) ? space : settings.spaces[0];
  const target: MemoryTarget = page === "runtime" ? { source: "runtime", file } : page === "spaces"
    ? { source: "spaces", space: selectedSpace } : { source: "documents" };
  function go(next: Page) { setPage(next); setEntry(undefined); setDraft(undefined); }
  return <>
    <nav className="mn-nav" aria-label="记忆页面">
      {pages.map(([name, label]) => <button key={name} type="button" className="mn-tab"
        aria-pressed={page === name} onClick={() => go(name)}>{label}</button>)}
      <Badge variant={settings.enabled ? "brand" : "neutral"}>{settings.enabled ? "已启用对话记忆" : "仅手动管理"}</Badge>
    </nav>
    <main className="mn-main mn-flow" key={page}>
      {entry ? <Reader key={receiptKey(entry)} scope={scope} target={targetOf(entry)} id={entry.id} initialRevision={entry.revision} close={() => setEntry(undefined)} />
        : draft ? <Editor scope={scope} targets={[draft]} close={() => setDraft(undefined)} saved={(ref) => {
          setDraft(undefined); setEntry(ref); void result.refetch();
        }} />
        : page === "status" ? <Overview state={result.data.data} go={go} />
        : page === "composition" ? <Composition scope={scope} key={settings.revision} initial={settings} refresh={() => void result.refetch()} />
        : page === "receipts" ? <>
          {initial?.timestamp !== undefined && <ReplyReceipts scope={scope} timestamp={initial.timestamp} open={setEntry} />}
          <div className="mn-actions"><Refresh busy={result.loading} onClick={() => void result.refetch()} /></div><ReceiptList receipts={receipts} lastSave={lastSave} open={setEntry} /></>
        : target.source === "runtime" ? <>
          <div className="mn-actions">{RUNTIME_FILES.map((name) => <Button key={name} type="button" size="sm"
            variant={file === name ? "secondary" : "ghost"} aria-pressed={file === name} onClick={() => setFile(name)}>
            {name === "USER.md" ? "用户画像" : "工作记忆"} · {name}
          </Button>)}</div>
          <RuntimeBox key={target.file} scope={scope} target={target} create={() => setDraft(target)} />
        </> : target.source === "spaces" && !selectedSpace ? <>
          <Notice>还没有记忆空间。</Notice><Button type="button" size="sm" onClick={() => go("composition")}>添加空间</Button>
        </> : <>
          {target.source === "spaces" && <div className="mn-line">
            <Select aria-label="记忆空间" value={selectedSpace} onValueChange={setSpace} options={settings.spaces.map((value) => ({ label: value, value }))} />
            <Badge>{settings.activeSpaces.includes(target.space) ? "已激活" : "未激活"}</Badge>
            <Button type="button" size="sm" variant="ghost" onClick={() => go("composition")}>管理空间</Button>
          </div>}
          <WorkspaceArchive key={memoryLabel(target)} scope={scope} target={target} newEntry={() => setDraft(target)} />
        </>}
    </main>
  </>;
}

function RuntimeBox({ scope, target, create }: { scope: MemoryScope; target: Extract<MemoryTarget, { source: "runtime" }>; create: () => void }) {
  const result = useHostRpcQuery<RpcResult<EntryView>>(RPC.sourceRead, { ...scopeArgs(scope), ...target });
  if (result.data?.ok) return <Reader scope={scope} target={target} id={result.data.data.id} />;
  if (result.data?.ok === false && result.data.error === "No entry with that ID in this workspace.") return <div className="mn-flow">
    <Notice>{`${target.file} 尚未创建。`}</Notice><Button type="button" size="sm" onClick={create}>创建运行时记忆</Button>
  </div>;
  return <Notice error={result.error ?? (result.data?.ok === false ? result.data.error : undefined)}>正在读取运行时记忆…</Notice>;
}

function SessionPicker({ cwd, choose }: { cwd: string; choose: (scope: MemoryScope) => void }) {
  const result = useHostRpcQuery<RpcResult<MemorySessionOption[]>>(RPC.sessions, { scopeCwd: cwd });
  const sessions = result.data?.ok ? result.data.data : undefined;
  const error = result.error ?? (result.data?.ok === false ? result.data.error : null);
  const [id, setId] = useState("");
  const available = sessions?.some((row) => row.id === id) && !error && !result.loading;
  return <div className="mn-flow">
    <div className="mn-line"><h3>选择会话</h3><Refresh busy={result.loading} onClick={() => void result.refetch()} /></div>
    {error ? <Notice error={error}>无法读取会话目录。</Notice> : !sessions ? <Notice>正在读取此工作区的会话…</Notice> : sessions.length === 0
      ? <Notice>当前工作区没有可用的主会话。请在千机打开或创建会话，再返回此页。</Notice>
      : <form className="mn-flow" onSubmit={(event) => { event.preventDefault(); if (available) choose({ sessionId: id, sessionFile: null, cwd }); }}>
        <p className="mn-meta">只在此页绑定记忆范围，不切换对话。最多显示最近 64 个未归档的主会话；列表不显示会话标题或正文。</p>
        <Select aria-label="选择本工作区会话" value={available ? id : ""} onValueChange={setId} options={[
          { value: "", label: "请选择会话" }, ...sessions.map((row) => {
            const date = new Date(row.updatedAt);
            return { value: row.id, label: `${Number.isNaN(date.valueOf()) ? "时间未知" : date.toLocaleString()} · ${row.id}` };
          }),
        ]} />
        <Button type="submit" size="sm" variant="primary" disabled={!available}>打开会话记忆</Button>
      </form>}
  </div>;
}

function Panel({ cwd: routeCwd, sessionFile, onClose }: WorkbenchSlotContext & { onClose?: () => void }) {
  const active = useActiveSession();
  const workspace = useActiveWorkspace();
  const pending = useMemoryNavigation();
  const [handoff, setHandoff] = useState<Intent | undefined>();
  const [blocked, setBlocked] = useState(false);
  const [picked, setPicked] = useState<{ scope: MemoryScope; initialActiveId: string | null } | undefined>();
  const slot = { cwd: routeCwd, sessionFile };
  const currentCwd = directoryWorkspace(slot, workspace.cwd);
  const validPick = picked && canKeepPicked(picked.scope, active, currentCwd, picked.initialActiveId);
  useEffect(() => { if (picked && !validPick) { setBlocked(true); setPicked(undefined); } }, [picked, validPick]);
  const carried = pending ?? handoff;
  const sameScope = carried && canKeepIntent(carried.scope, active, slot, workspace.cwd);
  useEffect(() => {
    if (carried && !sameScope) {
      setBlocked(true);
      setHandoff(undefined);
      requestMemoryNavigation(undefined);
    } else if (pending) {
      setBlocked(false);
      setPicked(undefined);
      setHandoff(pending);
      requestMemoryNavigation(undefined);
    }
  }, [carried, pending, sameScope]);
  const scope = carried ? (sameScope ? carried.scope : undefined) : picked ? (validPick ? picked.scope : undefined) : blocked ? undefined : pageScope(slot, active, workspace.cwd);
  const cwd = scope?.cwd ?? currentCwd;
  function choose(value: MemoryScope) {
    setHandoff(undefined); setBlocked(false); setPicked({ scope: value, initialActiveId: getActiveSessionSnapshot().sessionId });
  }
  return (
    <section className="mn-panel" aria-label="记忆系统" data-qj-plugin="dsh-mnemon">
      <header className="mn-spine">
        <div className="mn-line"><h2>{onClose && <IconButton type="button" size="sm" aria-label="返回对话" tooltip="返回对话" onClick={onClose}><ArrowLeft size={16} /></IconButton>}<BrainIcon size={18} />记忆系统</h2>
          {scope && currentCwd && <Button type="button" size="sm" variant="ghost" title={scope.sessionId} onClick={() => { setPicked(undefined); setHandoff(undefined); setBlocked(true); }}>选择其他会话</Button>}</div>
        <p className="mn-scope" title={cwd}>{cwd || "尚未选择工作区"}</p>
      </header>
      {scope ? <MemoryWorkspace key={JSON.stringify([scope.sessionId, scope.sessionFile, scope.cwd, carried?.id])} scope={scope} initial={sameScope ? carried : undefined} />
        : <div className="mn-main mn-flow">
          {(blocked || carried) && <Notice>会话或工作区已变更，此前绑定已关闭。</Notice>}
          {currentCwd ? <SessionPicker key={currentCwd} cwd={currentCwd} choose={choose} />
            : <Notice>请先选择要管理记忆的本地工作区。</Notice>}
        </div>}
    </section>
  );
}

function openForSlot(slot: WorkbenchSlotContext, entry?: MemoryRef, timestamp?: number) {
  const scope = scopeFromSlot(slot, getActiveSessionSnapshot());
  if (!scope) {
    showToast("此入口已不属于当前会话。请回到目标会话再试。", "warning");
    return;
  }
  requestMemoryNavigation({ id: ++intentId, scope, to: entry ? "entry" : "receipts", entry, timestamp });
  if (!openPluginPage(PAGE_ID)) {
    requestMemoryNavigation(undefined);
    showToast("无法打开记忆系统。", "error");
  }
}

function SaveReply({ scope, contentText, close }: { scope: MemoryScope; contentText: string; close: () => void }) {
  const result = useHostRpcQuery<RpcResult<MemoryState>>(RPC.state, scopeArgs(scope));
  const [saved, setSaved] = useState<MemoryRef>();
  const settings = result.data?.ok ? result.data.data.settings : undefined;
  const error = result.error ?? (result.data?.ok === false ? result.data.error : null);
  const excerpt = replyExcerpt(contentText, LIMITS.bodyBytes);
  const targets: MemoryTarget[] = [
    { source: "documents" }, ...RUNTIME_FILES.map((file) => ({ source: "runtime" as const, file })),
    ...(settings?.spaces ?? []).map((space) => ({ source: "spaces" as const, space })),
  ];
  if (!saved && !error && settings) return <Editor scope={scope} targets={targets} text={excerpt.text}
    close={close} saved={setSaved} truncated={excerpt.truncated} />;
  return <Dialog open onOpenChange={(open) => { if (!open) close(); }} title="存入记忆">
    <div className="mn-save mn-flow" data-qj-plugin="dsh-mnemon">
      {saved ? <>
        <p role="status">已存入{memoryLabel(saved)} · {saved.title}</p>
        <div className="mn-actions"><Button type="button" size="sm" onClick={() => openForSlot(scope, saved)}>查看记忆</Button>
          <Button type="button" size="sm" variant="ghost" onClick={close}>关闭</Button></div>
      </> : <Notice error={error}>正在加载记忆来源…</Notice>}
    </div>
  </Dialog>;
}

function MessageMemory({ slot, contentText, timestamp }: { slot: WorkbenchSlotContext; contentText: string; timestamp: number }) {
  const active = useActiveSession();
  const scope = scopeFromSlot(slot, active);
  const [draft, setDraft] = useState<MemoryScope>();
  if (!scope) return null;
  return <>
    <IconButton type="button" size="sm" variant="ghost" aria-label="当前会话记忆回执" tooltip="当前会话记忆回执" onClick={() => openForSlot(slot, undefined, timestamp)}><History size={14} /></IconButton>
    {contentText.trim() && <IconButton type="button" size="sm" variant="ghost" aria-label="将此回复保存为记忆草稿" tooltip="保存到记忆" onClick={() => {
      const current = scopeFromSlot(slot, getActiveSessionSnapshot());
      if (current && current.sessionId === scope.sessionId) setDraft(current);
      else showToast("请回到目标会话再试。", "warning");
    }}><BrainIcon /></IconButton>}
    {draft && draft.sessionId === scope.sessionId && draft.cwd === scope.cwd && draft.sessionFile === scope.sessionFile &&
      <SaveReply scope={draft} contentText={contentText} close={() => setDraft(undefined)} />}
  </>;
}

export const name = "dsh-mnemon-client";
export const inject = ["slots", "styles"];

export function apply(ctx: Context): void {
  registerReviews(ctx, "dsh-mnemon");
  ctx.styles.inject(panelCss, "project-archive");
  ctx.effect(() => () => requestMemoryNavigation(undefined));

  ctx.slots.register("hub.pages", {
    id: PAGE_ID, key: PAGE_ID, order: 30,
    meta: { label: "记忆系统", icon: <BrainIcon /> },
    component: ({ cwd = "", sessionFile = null, onClose }) => <Panel cwd={cwd} sessionFile={sessionFile} onClose={onClose} />,
  });
  ctx.slots.register("conversation.turnFooter", {
    id: "dsh_mnemon-turn", order: 90,
    component: ({ message, cwd = "", sessionFile = null }) => message.role === "assistant" && !message.isStreaming && !message.isAborted && !message.isError
      ? <ReplyFooter slot={{ cwd, sessionFile }} timestamp={message.timestamp} /> : null,
  });
  ctx.slots.register("conversation.message.actions", {
    id: "dsh_mnemon-message", order: 90,
    component: ({ message, contentText, cwd, sessionFile }) => message.role === "assistant" && !message.isStreaming && !message.isAborted && !message.isError
      ? <MessageMemory key={message.id} slot={{ cwd, sessionFile }} contentText={contentText} timestamp={message.timestamp} /> : null,
  });
}
