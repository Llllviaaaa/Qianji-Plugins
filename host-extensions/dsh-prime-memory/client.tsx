import { registerReviews, reviewedRpc } from "./review-client.tsx";
import { MemoryCapsule, MemorySettings, SETTINGS_PAGE } from "./pipeline-ui.tsx";
import type {} from "@qianji/client-slots";
import type { Context } from "@deepseek-ai/cordis";
import { callHostRpc, openPluginPage, showToast, useActiveSession, useActiveWorkspace, useFrontendService } from "@qianji/client";
import { ArrowLeft, Layers, Link2, Pencil, Plus, RefreshCw, Search as SearchIcon, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  hasObviousSecret, LAYER_LABEL, LAYERS, LIMITS, PLUGIN_ID, RPC,
  type Change, type ChangeResult, type Draft, type Layer, type LibraryPage, type NoteRef, type NoteView, type Reply, type Revision,
} from "./shared.ts";
import { AUTOMATION_STYLES, SETTINGS_STYLES, STYLES } from "./styles.ts";

const TAB = "dsh_prime_memory-panel";
const LIBRARY = "dsh-memory-explorer";

function LibraryNav({ activeView }: { activeView?: string | null }) {
  const navigation = useFrontendService("navigationService");
  const active = activeView === "plugin:" + LIBRARY;
  return <button type="button" className={`nav-item pid-sidebar-plugin-nav-btn${active ? " active" : ""}`}
    aria-current={active ? "page" : undefined} data-qj-contributed-by={PLUGIN_ID} onClick={() => {
      navigation?.emitSidebarCommand({ type: "close-popovers" });
      navigation?.emitSidebarCommand({ type: "close-preview" });
      if (!openPluginPage(LIBRARY)) showToast("无法打开记忆库。", "error");
    }}>
    <Layers size={15} strokeWidth={1.75} aria-hidden /><span className="pid-sidebar-plugin-nav-label">记忆库</span>
  </button>;
}

async function request<T>(method: string, params: Record<string, unknown>): Promise<T> {
  const result = await (method === RPC.mutate ? reviewedRpc : callHostRpc)<Reply<T>>(method, params).catch(() => {
    throw new Error("无法连接记忆服务，请重试。");
  });
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

function useRead<T>(method: string, params: Record<string, unknown> | null, generation: number) {
  const [response, setResponse] = useState<{ params: typeof params; generation: number; data?: T; error?: string }>();
  useEffect(() => {
    if (!params) return;
    let current = true;
    void request<T>(method, params).then(
      (data) => { if (current) setResponse({ params, generation, data }); },
      (error: Error) => { if (current) setResponse({ params, generation, error: error.message }); },
    );
    return () => { current = false; };
  }, [method, params, generation]);
  // Do not display stale notes, or use a stale revision, when a query changes.
  const fresh = response?.params === params && response.generation === generation ? response : undefined;
  return { ...fresh, loading: params !== null && !fresh };
}

type Stamp = { workspaceKey: string; revision: Revision };
type Editing = { stamp: Stamp; id?: string; draft: Draft; links: NoteRef[] };

function KeywordSearch({ label, onSearch }: { label: string; onSearch(query: string): void }) {
  const [text, setText] = useState("");
  return (
    <form className="pm-search" onSubmit={(event: FormEvent) => { event.preventDefault(); onSearch(text.trim()); }}>
      <input aria-label={label} placeholder={label} type="search" value={text} maxLength={LIMITS.query}
        autoComplete="off" onChange={(event) => setText(event.currentTarget.value)} />
      <button type="submit" className="pm-button" aria-label="搜索"><SearchIcon size={15} aria-hidden /></button>
    </form>
  );
}

function Pager({ page, offset, onPage }: { page: LibraryPage; offset: number; onPage(offset: number): void }) {
  if (offset === 0 && page.nextOffset === null) return null;
  return (
    <nav className="pm-line" aria-label="笔记分页">
      <button type="button" className="pm-button" disabled={offset === 0}
        onClick={() => onPage(Math.max(0, offset - LIMITS.page))}>上一页</button>
      <button type="button" className="pm-button" disabled={page.nextOffset === null}
        onClick={() => { if (page.nextOffset !== null) onPage(page.nextOffset); }}>下一页</button>
    </nav>
  );
}

function LayerMark({ layer }: { layer: Layer }) {
  return <span className="pm-layer-mark" data-layer={layer}>{layer}</span>;
}

function LinkPicker({ cwd, editing, add }: { cwd: string; editing: Editing; add(note: NoteRef): void }) {
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const args = useMemo(() => ({ cwd, query, offset }), [cwd, query, offset]);
  const { data, loading, error } = useRead<LibraryPage>(RPC.list, args, 0);
  const matches = data?.hits.filter((note) => note.id !== editing.id && !editing.links.some(({ id }) => id === note.id));
  return (
    <div className="pm-link-picker">
      <KeywordSearch label="搜索要关联的笔记" onSearch={(value) => { setQuery(value); setOffset(0); }} />
      {loading && <p role="status" className="pm-help">正在搜索笔记…</p>}
      {error && <p role="alert" className="pm-error">{error}</p>}
      {data && (matches?.length ? (
        <ul className="pm-link-list">
          {matches.map(({ id, layer, title }) => (
            <li key={id}><button type="button" className="pm-link" onClick={() => add({ id, layer, title })}>
              <LayerMark layer={layer} /><span>{title}</span><Plus size={13} aria-hidden />
            </button></li>
          ))}
        </ul>
      ) : <p className="pm-help">本页没有其他可关联的笔记。</p>)}
      {data && <Pager page={data} offset={offset} onPage={setOffset} />}
    </div>
  );
}

function NoteEditor({ cwd, value, busy, onChange, onCancel, onSave }: {
  cwd: string; value: Editing; busy: boolean;
  onChange(value: Editing): void; onCancel(): void; onSave(draft: Draft): void;
}) {
  const { draft, links } = value;
  const [tags, setTags] = useState(draft.tags.join("\n"));
  const [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState("");
  const update = (fields: Partial<Draft>) => onChange({ ...value, draft: { ...draft, ...fields } });
  const save = () => {
    const tagList = tags.split("\n").map((tag) => tag.trim()).filter(Boolean);
    if (tagList.length > LIMITS.tags || tagList.some((tag) => tag.length > LIMITS.tag)) {
      setProblem(`最多输入 ${LIMITS.tags} 个标签，每个标签最多 ${LIMITS.tag} 个字符。`);
      return;
    }
    if ([draft.title, draft.body, ...tagList].some(hasObviousSecret)) {
      setProblem("内容可能包含密码或密钥。请删除后再保存。");
      return;
    }
    setProblem("");
    onSave({ ...draft, tags: tagList, links: links.map(({ id }) => id) });
  };
  return (
    <section className="pm-sheet" aria-label={value.id ? "编辑笔记" : "新建笔记"}>
      <h3>{value.id ? "编辑笔记" : "新建笔记"}</h3>
      <p className="pm-help">只保存需要长期保留的信息。请勿写入密码、令牌或私钥。</p>
      <fieldset className="pm-fields" disabled={busy}>
        <label>层级
          <select value={draft.layer} onChange={(event) => update({ layer: event.currentTarget.value as Layer })}>
            {LAYERS.map((layer) => <option key={layer} value={layer}>{layer} — {LAYER_LABEL[layer]}</option>)}
          </select>
        </label>
        <label>标题
          <input value={draft.title} maxLength={LIMITS.title} autoComplete="off" onChange={(event) => update({ title: event.currentTarget.value })} />
        </label>
        <label>正文
          <textarea rows={7} value={draft.body} maxLength={LIMITS.body} onChange={(event) => update({ body: event.currentTarget.value })} />
        </label>
        <label>标签（每行一个）
          <textarea rows={2} value={tags} maxLength={(LIMITS.tag + 1) * LIMITS.tags} onChange={(event) => setTags(event.currentTarget.value)} />
        </label>
        <div className="pm-line">
          <strong>关联笔记</strong>
          <button type="button" className="pm-button" aria-expanded={picking && links.length < LIMITS.links}
            disabled={links.length >= LIMITS.links} onClick={() => setPicking(!picking)}>
            <Link2 size={14} aria-hidden /> {picking ? "收起" : "添加关联"}
          </button>
        </div>
        {links.length > 0 && <ul className="pm-link-list">
          {links.map((note) => (
            <li className="pm-line" key={note.id}>
              <LayerMark layer={note.layer} /><span className="pm-link-title">{note.title}</span>
              <button type="button" className="pm-button" aria-label={`移除与「${note.title}」的关联`}
                onClick={() => onChange({ ...value, links: links.filter(({ id }) => id !== note.id) })}><X size={14} aria-hidden /></button>
            </li>
          ))}
        </ul>}
        {picking && links.length < LIMITS.links && <LinkPicker cwd={cwd} editing={value}
          add={(note) => onChange({ ...value, links: [...links, note] })} />}
      </fieldset>
      {problem && <p className="pm-error" role="alert">{problem}</p>}
      <div className="pm-line">
        <button type="button" className="pm-button pm-primary" disabled={busy || !draft.title.trim() || !draft.body.trim()} onClick={save}>
          {value.id ? "保存修改…" : "保存笔记…"}
        </button>
        <button type="button" className="pm-button" disabled={busy} onClick={onCancel}>取消</button>
      </div>
    </section>
  );
}

function Neighbors({ view, open }: { view: NoteView; open(id: string): void }) {
  const groups = [
    { label: "引用本笔记", notes: view.incoming, total: view.incomingTotal },
    { label: "本笔记引用", notes: view.outgoing, total: view.outgoing.length },
  ];
  return (
    <section className="pm-neighbors" aria-label="关联笔记">
      <h4><Link2 size={15} aria-hidden /> 关联笔记</h4>
      {groups.map(({ label, notes, total }) => (
        <div key={label} className="pm-branch">
          <strong>{label} ({total})</strong>
          {notes.length === 0 ? <p className="pm-help">无</p> : (
            <ul className="pm-link-list">
              {notes.map((note) => <li key={note.id}>
                <button type="button" className="pm-link" onClick={() => open(note.id)}><LayerMark layer={note.layer} /><span>{note.title}</span></button>
              </li>)}
            </ul>
          )}
          {total > notes.length && <p className="pm-help">已显示 {notes.length} 条，共 {total} 条。</p>}
        </div>
      ))}
    </section>
  );
}

function WorkspaceLibrary({ cwd, sessionId, onClose }: { cwd: string; sessionId?: string; onClose?: () => void }) {
  const [query, setQuery] = useState("");
  const [layer, setLayer] = useState<Layer>();
  const [offset, setOffset] = useState(0);
  const [noteId, setNoteId] = useState<string>();
  const [editing, setEditing] = useState<Editing>();
  const [generation, setGeneration] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const scroll = useRef<HTMLElement>(null);
  const editingNote = editing !== undefined;
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [noteId, editingNote, offset]);
  const [error, setError] = useState("");
  const listArgs = useMemo(() => ({ cwd, query, layer, offset }), [cwd, query, layer, offset]);
  const readArgs = useMemo(() => noteId ? { cwd, id: noteId } : null, [cwd, noteId]);
  const library = useRead<LibraryPage>(RPC.list, listArgs, generation);
  const detail = useRead<NoteView>(RPC.read, readArgs, generation);
  const reload = () => { setError(""); setGeneration((value) => value + 1); };
  const open = (id?: string) => { setError(""); setNoteId(id); };

  const mutate = async (stamp: Stamp, change: Change) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await request<ChangeResult>(RPC.mutate, {
        cwd, workspaceKey: stamp.workspaceKey, revision: stamp.revision, sessionId, change,
      });
      setEditing(undefined);
      if (change.action === "save") open(result.id);
      if (change.action === "delete") { open(); setOffset(0); }
      reload();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "记忆修改失败，请重试。");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  const page = library.data;
  const view = detail.data;
  const count = page ? LAYERS.reduce((sum, item) => sum + page.counts[item], 0) : 0;
  const startNew = () => {
    if (!page) return;
    setError("");
    setEditing({ stamp: page, draft: { layer: layer ?? "L1", title: "", body: "", tags: [], links: [] }, links: [] });
  };
  return (
    <section className="pm-root" data-qj-plugin={PLUGIN_ID} ref={scroll} aria-label="Prime Memory" aria-busy={busy}>
      <header className="pm-header">
        <div className="pm-line">
          <h2>{onClose && <button type="button" aria-label="返回对话" className="pm-button" onClick={onClose}><ArrowLeft size={15} aria-hidden /></button>}<Layers size={18} aria-hidden />记忆库</h2>
          {!noteId && !editing && <button type="button" className="pm-button pm-primary" disabled={!page || busy} onClick={startNew}>
            <Plus size={15} aria-hidden /> 新建笔记
          </button>}
        </div>
        <p title={cwd} className="pm-cwd">{cwd}</p>
      </header>
      {busy && <p role="status" className="pm-help">请在千机确认窗口中核对更改。</p>}
      {error && <p role="alert" className="pm-error">{error}</p>}
      {editing ? (
        <NoteEditor cwd={cwd} value={editing} busy={busy} onChange={setEditing}
          onCancel={() => { setEditing(undefined); reload(); }}
          onSave={(draft) => void mutate(editing.stamp, { action: "save", id: editing.id, draft })} />
      ) : noteId ? (
        <>
          <div className="pm-line">
            <button type="button" className="pm-button" disabled={busy} onClick={() => open()}><ArrowLeft size={14} aria-hidden /> 返回记忆库</button>
            <button type="button" className="pm-button" disabled={busy} onClick={reload}><RefreshCw size={14} aria-hidden /> 刷新</button>
          </div>
          {detail.loading && <p role="status" className="pm-help">正在读取笔记…</p>}
          {detail.error && <p role="alert" className="pm-error">{detail.error}</p>}
          {view && <article className="pm-sheet">
            <div className="pm-line"><LayerMark layer={view.note.layer} /><span className="pm-help">{LAYER_LABEL[view.note.layer]}</span></div>
            <h3>{view.note.title}</h3>
            <p className="pm-help">更新于 {new Date(view.note.updatedAt).toLocaleString()}</p>
            {view.note.tags.length > 0 && <p className="pm-tags">{view.note.tags.join(" / ")}</p>}
            <p className="pm-body">{view.note.body}</p>
            <div className="pm-line">
              <button type="button" className="pm-button" disabled={busy} onClick={() => {
                const { layer, title, body, tags, links } = view.note;
                setError("");
                setEditing({ stamp: view, id: noteId, draft: { layer, title, body, tags, links }, links: view.outgoing });
              }}><Pencil size={14} aria-hidden /> 编辑</button>
              <button type="button" className="pm-button pm-danger" disabled={busy}
                onClick={() => void mutate(view, { action: "delete", id: noteId })}><Trash2 size={14} aria-hidden /> 删除…</button>
            </div>
            <Neighbors view={view} open={(id) => { if (!pending.current) open(id); }} />
          </article>}
        </>
      ) : (
        <>
          <div className="pm-consent">
            <p className="pm-help">此处管理本工作区的手动笔记。会话自动记忆请在输入栏的「记忆」中设置。</p>
            <button type="button" className="pm-button" disabled={!page || busy}
              title="开启后，查找到的 L1–L3 笔记片段可能发送给你选择的模型。"
              onClick={() => { if (page) void mutate(page, { action: "recall", enabled: !page.recallEnabled }); }}>
              {page ? `笔记召回 · ${page.recallEnabled ? "开" : "关"}` : "笔记召回不可用"}
            </button>
          </div>
          <div className="pm-strata" role="group" aria-label="按记忆层级筛选">
            {LAYERS.map((item) => <button className="pm-stratum" key={item} type="button" data-layer={item}
              aria-pressed={layer === item} disabled={busy} onClick={() => { setLayer(layer === item ? undefined : item); setOffset(0); }}>
              <LayerMark layer={item} /><span>{LAYER_LABEL[item]}</span><span className="pm-count">{page?.counts[item] ?? "–"}</span>
            </button>)}
          </div>
          <KeywordSearch label="搜索标题、标签或正文" onSearch={(value) => { setQuery(value); setOffset(0); }} />
          <div className="pm-line pm-results-head">
            <span role="status" className="pm-help">
              {library.loading ? "正在读取记忆库…" : page ? `已匹配 ${page.total} / ${count} 条笔记${query ? ` · “${query}”` : ""}` : "记忆库不可用"}
            </span>
            {layer && <button type="button" className="pm-button" onClick={() => { setLayer(undefined); setOffset(0); }}>全部层级</button>}
            <button type="button" className="pm-button" aria-label="刷新记忆库" disabled={busy} onClick={reload}><RefreshCw size={14} aria-hidden /></button>
          </div>
          {library.error && <p role="alert" className="pm-error">{library.error}</p>}
          {page && (page.hits.length ? (
            <ul className="pm-index">
              {page.hits.map((note) => <li key={note.id}>
                <button type="button" className="pm-record" onClick={() => open(note.id)} disabled={busy}>
                  <LayerMark layer={note.layer} />
                  <span><strong>{note.title}</strong><span className="pm-preview">{note.preview}</span>
                    {note.tags.length > 0 && <span className="pm-tags">{note.tags.join(" / ")}</span>}</span>
                </button>
              </li>)}
            </ul>
          ) : <p className="pm-empty">{count === 0 ? "本工作区还没有笔记。点击「新建笔记」写下第一条。"
            : offset > 0 ? "本页暂无笔记，请查看上一页。" : "没有匹配的笔记，请尝试其他关键词或层级。"}</p>)}
          {page && <Pager page={page} offset={offset} onPage={setOffset} />}
        </>
      )}
    </section>
  );
}

function Panel({ cwd, sessionFile, onClose }: { cwd: string; sessionFile: string | null; onClose?: () => void }) {
  const active = useActiveSession();
  if (!cwd) return <div className="pm-root" data-qj-plugin={PLUGIN_ID}>{onClose && <div><button type="button" className="pm-button" onClick={onClose}><ArrowLeft size={15} aria-hidden />返回对话</button></div>}<p className="pm-empty">请先打开本地工作区。</p></div>;
  const sessionId = sessionFile && active.sessionFile === sessionFile && active.cwd === cwd ? active.sessionId ?? undefined : undefined;
  return <WorkspaceLibrary key={JSON.stringify([cwd, sessionId])} cwd={cwd} sessionId={sessionId} onClose={onClose} />;
}

function MemorySettingsPage({ cwd, sessionFile }: { cwd: string; sessionFile: string | null }) {
  const [view, setView] = useState<"session" | "notes">("session");
  const activeWorkspace = useActiveWorkspace();
  const workspaceCwd = cwd && activeWorkspace.cwd && cwd !== activeWorkspace.cwd ? "" : cwd || activeWorkspace.cwd;
  if (!workspaceCwd) return <div className="pm-settings-memory" data-qj-plugin={PLUGIN_ID}>
    <p role="status">请先选择本地工作区，再打开记忆设置。</p>
  </div>;
  return <div className="pm-settings-memory" data-qj-plugin={PLUGIN_ID}>
    <nav className="pm-settings-views" aria-label="记忆页面">
      <button type="button" className="pm-button" aria-pressed={view === "session"} onClick={() => setView("session")}>会话</button>
      <button type="button" className="pm-button" aria-pressed={view === "notes"} onClick={() => setView("notes")}>笔记</button>
    </nav>
    {view === "session"
      ? <MemorySettings cwd={workspaceCwd} sessionFile={sessionFile} />
      : <div className="pm-settings-library"><Panel cwd={workspaceCwd} sessionFile={sessionFile} /></div>}
  </div>;
}

export const name = `${PLUGIN_ID}-client`;
export const inject = ["slots", "styles"];

export function apply(ctx: Context): void {
  registerReviews(ctx, "dsh-prime-memory");
  ctx.styles.inject(STYLES, "library");
  ctx.styles.inject(AUTOMATION_STYLES, "automation");
  ctx.styles.inject(SETTINGS_STYLES, "settings");

  ctx.slots.register("settings.pages", {
    id: SETTINGS_PAGE, key: "plugin:" + SETTINGS_PAGE,
    meta: { label: "记忆", heading: "记忆", subtitle: "管理会话自动记忆和工作区笔记", wide: true, icon: <Layers size={15} aria-hidden /> },
    component: ({ cwd = "", sessionFile = null }) => <MemorySettingsPage cwd={cwd} sessionFile={sessionFile} />,
  });
  ctx.slots.register("composer.toolbar", {
    id: "dsh_prime_memory-mode", order: 11,
    component: ({ cwd = "", sessionFile = null, isolated }) => isolated ? null : <MemoryCapsule cwd={cwd} sessionFile={sessionFile} />,
  });
  ctx.slots.register("sidebar.nav", {
    id: LIBRARY + "-nav", order: 50, component: ({ activeView }) => <LibraryNav activeView={activeView} />,
  });
  ctx.slots.register("hub.pages", {
    id: LIBRARY, key: LIBRARY,
    component: ({ cwd = "", sessionFile = null, onClose }) => <div data-qj-plugin={PLUGIN_ID} className="pm-explorer">
      <Panel cwd={cwd} sessionFile={sessionFile} onClose={onClose} />
    </div>,
  });
  ctx.slots.register("workbench.panes", {
    id: TAB, key: TAB,
    meta: { label: "Prime Memory", icon: <Layers size={14} aria-hidden /> },
    component: ({ cwd = "", sessionFile = null }) => <Panel cwd={cwd} sessionFile={sessionFile} />,
  });
}
