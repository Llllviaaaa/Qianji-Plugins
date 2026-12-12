import { useState } from "react";
import { Copy, Plus, Search, StickyNote, Trash2 } from "lucide-react";
import type { Context } from "@deepseek-ai/cordis";
import { openWorkbenchTab, showToast } from "@qianji/client";

export const name = "quick-notes-client";
export const inject = ["slots", "menuService", "styles"];
const ID = "quick-notes";

interface Note {
  id: string;
  body: string;
  updated: number;
}

export function notesKey(cwd: string) {
  return "qianji.plugins.quick-notes.v1:" + cwd;
}

export function parseNotes(raw: string | null): Note[] {
  const notes: unknown = JSON.parse(raw ?? "[]");
  if (!Array.isArray(notes) || !notes.every((note) => note && typeof note.id === "string"
    && typeof note.body === "string" && Number.isFinite(note.updated))) throw new Error("便笺数据异常");
  return notes;
}

function load(key: string) {
  try {
    const original = localStorage.getItem(key);
    return { notes: parseNotes(original), original, failed: false };
  } catch {
    return { notes: [], original: null, failed: true };
  }
}

function Notebook({ cwd }: { cwd: string }) {
  const key = notesKey(cwd);
  const [book, setBook] = useState(() => load(key));
  const [selected, setSelected] = useState(book.notes[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const current = book.notes.find((note) => note.id === selected);
  const matches = book.notes.filter((note) => note.body.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  const save = (notes: Note[], deleting = false) => {
    try {
      if (localStorage.getItem(key) !== book.original) {
        throw new Error("其他窗口已修改便笺。请先复制当前内容，再重新打开面板");
      }
      const serialized = JSON.stringify(notes);
      localStorage.setItem(key, serialized);
      if (localStorage.getItem(key) !== serialized) throw new Error();
      setBook({ notes, original: serialized, failed: false });
      setError("");
      return true;
    } catch (e) {
      if (!deleting) setBook({ ...book, notes });
      setError(e instanceof Error && e.message.startsWith("其他窗口")
        ? e.message : "保存失败，请复制内容或检查存储空间后重试");
      return false;
    }
  };
  const create = () => {
    const note = { id: crypto.randomUUID(), body: "", updated: Date.now() };
    save([note, ...book.notes]);
    setSelected(note.id);
    setQuery("");
    setConfirming(false);
  };
  const copy = async () => {
    if (!current?.body) return;
    try {
      await navigator.clipboard.writeText(current.body);
      showToast("已复制便笺", "info");
    } catch {
      showToast("复制失败，请选中文字后手动复制", "error");
    }
  };
  const remove = () => {
    const remaining = book.notes.filter((note) => note.id !== selected);
    if (!save(remaining, true)) return;
    setSelected(remaining[0]?.id ?? "");
    setQuery("");
    setConfirming(false);
  };
  return (
    <section className="notebook" aria-label="便笺板" data-testid="quick-notes-panel">
      <div className="row"><StickyNote size={18} /><strong>便笺板</strong><span className="grow" />
        <button type="button" className="primary" disabled={book.failed} onClick={create}><Plus size={14} />新建便笺</button>
      </div>
      <div className="muted" title={cwd}>{cwd ? "当前工作区" : "未打开工作区"} · 仅保存在本机</div>
      {book.failed ? <div role="alert">无法读取已有便笺，未覆盖原记录。请检查本机存储。</div> : (
        <>
          <label className="search"><Search size={14} />
            <input aria-label="搜索便笺" placeholder="搜索便笺" type="search" value={query}
              onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div className="list" role="group" aria-label="便笺列表">
            {matches.map((note) => (
              <button type="button" key={note.id} aria-pressed={note.id === selected} onClick={() => {
                setSelected(note.id); setConfirming(false);
              }}>
                <span>{note.body.trim().split("\n")[0]?.slice(0, 80) || "空白便笺"}</span>
                <time>{new Date(note.updated).toLocaleDateString("zh-CN")}</time>
              </button>
            ))}
            {!matches.length && <div className="empty">{book.notes.length ? "未找到匹配便笺" : "新建一张便笺，记下想法和待办。"}</div>}
          </div>
          {current && (
            <>
              <textarea aria-label="便笺内容" placeholder="在这里写下内容，首行会用作标题" value={current.body}
                onChange={(event) => {
                  const text = event.target.value;
                  setConfirming(false);
                  save(book.notes.map((note) => note.id === selected ? { ...note, body: text, updated: Date.now() } : note));
                }} />
              {error && <div role="alert">{error} <button type="button" onClick={() => save(book.notes)}>重试保存</button></div>}
              <div className="row">
                {confirming ? (
                  <>
                    <span className="muted">删除这张便笺？</span><span className="grow" />
                    <button type="button" onClick={() => setConfirming(false)}>取消</button>
                    <button type="button" className="danger" onClick={remove}>确认删除</button>
                  </>
                ) : (
                  <>
                    <span className="muted" role="status">{error ? "尚未保存" : "已保存"} · {Array.from(current.body).length} 字符</span>
                    <span className="grow" />
                    <button type="button" disabled={!current.body} onClick={() => void copy()}><Copy size={14} />复制</button>
                    <button type="button" aria-label="删除便笺" title="删除便笺" onClick={() => setConfirming(true)}><Trash2 size={14} /></button>
                  </>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

const css = `
.notebook { height:100%; display:flex; flex-direction:column; gap:12px; padding:16px;
  box-sizing:border-box; overflow:auto; min-width:0; font:13px/1.55 var(--qj-font-sans); color:var(--qj-text-primary) }
.row,.search,button { display:flex; align-items:center; gap:8px }
.row { flex-wrap:wrap }
.grow { flex:1 }
.muted,time,.empty { font-size:12px; color:var(--qj-text-secondary) }
.empty { padding:20px 0; text-align:center }
strong { font-size:16px }
button { font:inherit; font-size:12px; color:inherit; background:var(--qj-bg-subtle); cursor:pointer;
  min-height:30px; border-radius:var(--qj-radius-sm); padding:5px 10px }
button:disabled { opacity:.5; cursor:default }
button.primary { color:var(--qj-brand-contrast); background:var(--qj-brand-primary) }
button:hover:not(:disabled) { box-shadow:inset 0 0 0 1px var(--qj-border-strong) }
.search,textarea { color:inherit; border:1px solid var(--qj-border-default); border-radius:var(--qj-radius-md);
  background:var(--qj-bg-surface); padding:8px 10px }
.search input { width:100%; min-width:0; color:inherit; font:inherit; background:transparent; border:0; outline:none }
.search:focus-within,textarea:focus,button:focus-visible { outline:2px solid var(--qj-brand-primary); outline-offset:1px }
.list { flex:none; max-height:28%; overflow:auto; display:grid; gap:4px }
.list button { font-size:13px; text-align:left; justify-content:space-between; min-width:0; background:transparent }
.list button[aria-pressed="true"] { background:var(--qj-brand-soft); color:var(--qj-brand-primary) }
.list button span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
textarea { min-height:140px; flex:1; font:14px/1.8 var(--qj-font-sans); resize:none }
.danger,[role="alert"] { color:var(--qj-status-danger) }
`;

export function apply(ctx: Context) {
  ctx.styles.inject(css, ID);
  ctx.slots.register("workbench.panes", {
    id: ID, key: ID, meta: { label: "便笺板", icon: <StickyNote size={14} /> },
    component: ({ cwd = "" }) => <Notebook key={cwd} cwd={cwd} />,
  });
  ctx.menuService.register({
    id: ID + "-open", location: "menubar.tools", label: "便笺板", onSelect: () => openWorkbenchTab(ID),
  });
}
