import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, stat, unlink } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { LAYERS, LIMITS, type Change, type ChangeResult, type Layer, type LibraryPage, type Note, type NoteView, type Revision } from "./shared.ts";
import { hit, id, MemoryError, noteRef, object, parseNote, search, type Search } from "./model.ts";

export const STORAGE_SUBDIR = "dsh-prime-memory-v1";
export type Workspace = { readonly key: string; readonly path: string };

const absolute = (path: string) => process.platform === "win32" ? /^[a-z]:[\\/]/i.test(path) : isAbsolute(path);

export async function workspace(cwd: unknown): Promise<Workspace> {
  if (typeof cwd !== "string" || cwd.length > LIMITS.workspace || /[\x00-\x1F\x7F]/u.test(cwd) || !absolute(cwd)) {
    throw new MemoryError("请先选择已有的本地工作区目录。");
  }
  try {
    const path = await realpath(cwd);
    if (!absolute(path) || path.length > LIMITS.workspace || !(await stat(path)).isDirectory()) throw new Error();
    // realpath collapses aliases and returns on-disk casing; do not fold POSIX or case-sensitive Windows paths.
    return { key: createHash("sha256").update(path).digest("hex"), path };
  } catch {
    throw new MemoryError("当前工作区目录不可用。");
  }
}

interface Snapshot {
  version: 1;
  workspaceKey: string;
  revision: Revision;
  recallEnabled: boolean;
  notes: Note[];
}

function decode(bytes: Uint8Array, scope: Workspace): Snapshot {
  try {
    const fields = object(JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)),
      ["version", "workspaceKey", "revision", "recallEnabled", "notes"]);
    if (fields.version !== 1 || fields.workspaceKey !== scope.key || typeof fields.recallEnabled !== "boolean" ||
        !Array.isArray(fields.notes) || fields.notes.length > LIMITS.records) throw new Error();
    const notes = fields.notes.map(parseNote);
    const ids = new Set(notes.map((note) => note.id));
    if (ids.size !== notes.length || notes.some((note) => note.links.some((target) => target === note.id || !ids.has(target)))) {
      throw new Error();
    }
    return { version: 1, workspaceKey: scope.key, revision: id(fields.revision), recallEnabled: fields.recallEnabled, notes };
  } catch {
    throw new MemoryError("工作区记忆文件格式无效，原文件未变。请从可靠备份恢复后再试。");
  }
}

const missing = (error: unknown) => (error as { code?: string } | null)?.code === "ENOENT";
const readFailure = () => new MemoryError("无法读取工作区记忆文件，原文件未变。");
const stale = () => new MemoryError("记忆库已变更，请刷新后重新核对本次修改。");
const cancelled = () => new MemoryError("未确认，本次未修改记忆。");
const notFound = () => new MemoryError("本工作区中不存在这条笔记。");
const checkSignal = (signal: AbortSignal) => { if (signal.aborted) throw cancelled(); };

// Only the short read/compare/replace phase is serialized. Never hold it while waiting for a user.
const commits = new Map<string, Promise<unknown>>();
async function serialize<T>(key: string, commit: () => Promise<T>): Promise<T> {
  const pending = (commits.get(key) ?? Promise.resolve()).catch(() => {}).then(commit);
  commits.set(key, pending);
  try {
    return await pending;
  } finally {
    if (commits.get(key) === pending) commits.delete(key);
  }
}

export interface Review { title: string; message: string }

export class MemoryStore {
  private readonly directory: string;

  constructor(dataDir: string) {
    if (!isAbsolute(dataDir)) throw new MemoryError("千机未提供有效的数据目录绝对路径。");
    this.directory = join(dataDir, STORAGE_SUBDIR);
  }

  private file(scope: Workspace): string {
    return join(this.directory, `${scope.key}.json`);
  }

  private async checkDirectory(): Promise<void> {
    if (!(await lstat(this.directory)).isDirectory()) {
      throw new MemoryError("记忆存储位置不是普通目录。");
    }
  }

  async load(scope: Workspace): Promise<Snapshot> {
    const empty = (): Snapshot => ({ version: 1, workspaceKey: scope.key, revision: null, recallEnabled: false, notes: [] });
    const file = this.file(scope);
    try {
      await this.checkDirectory();
      const info = await lstat(file);
      if (!info.isFile() || info.nlink !== 1) throw readFailure();
    } catch (error) {
      if (missing(error)) return empty();
      throw error instanceof MemoryError ? error : readFailure();
    }

    try {
      const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const info = await handle.stat();
        if (!info.isFile() || info.nlink !== 1) throw readFailure();
        if (info.size > LIMITS.fileBytes) throw new MemoryError("工作区记忆文件超出大小限制，原文件未变。");
        // Read no more than the size we checked plus one byte, even if the file grows after stat().
        const bytes = new Uint8Array(info.size + 1);
        let length = 0;
        while (length < bytes.length) {
          const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
          if (!bytesRead) break;
          length += bytesRead;
        }
        if (length !== info.size) throw readFailure();
        return decode(bytes.subarray(0, length), scope);
      } finally {
        await handle.close();
      }
    } catch (error) {
      // Only a missing lstat above is an empty store; a file that disappears mid-read is an error.
      throw error instanceof MemoryError ? error : readFailure();
    }
  }

  async list(scope: Workspace, options: Search): Promise<LibraryPage> {
    const { revision, recallEnabled, notes } = await this.load(scope);
    const counts: Record<Layer, number> = { L0: 0, L1: 0, L2: 0, L3: 0 };
    for (const note of notes) counts[note.layer]++;
    const matches = search(notes, options);
    const end = options.offset + options.limit;
    return { workspaceKey: scope.key, revision, recallEnabled, counts, total: matches.length,
      hits: matches.slice(options.offset, end).map(hit), nextOffset: end < matches.length ? end : null };
  }

  async read(scope: Workspace, noteId: string): Promise<NoteView> {
    const { revision, notes } = await this.load(scope);
    const map = new Map(notes.map((note) => [note.id, note]));
    const note = map.get(noteId);
    if (!note) throw notFound();
    const incoming = notes.filter((source) => source.links.includes(noteId));
    return { workspaceKey: scope.key, revision, note,
      outgoing: note.links.map((target) => noteRef(map.get(target)!)),
      incoming: incoming.slice(0, LIMITS.page).map(noteRef), incomingTotal: incoming.length };
  }

  async mutate(scope: Workspace, expected: Revision, change: Change, approve: (review: Review) => Promise<boolean>, signal: AbortSignal): Promise<ChangeResult> {
    checkSignal(signal);
    const before = await this.load(scope);
    if (before.revision !== expected) throw stale();
    const proposal = planChange(before, change);
    if (!proposal) return {};
    const bytes = new TextEncoder().encode(`${JSON.stringify(proposal.snapshot)}\n`);
    if (bytes.length > LIMITS.fileBytes) throw new MemoryError("此修改会超出工作区记忆文件大小上限。请先精简或删除笔记。");
    checkSignal(signal);
    const approved = await approve({ title: proposal.review.title, message: `工作区：${scope.path}\n\n${proposal.review.message}` });
    if (approved !== true) throw cancelled();

    return serialize(this.file(scope), async () => {
      checkSignal(signal);
      if ((await this.load(scope)).revision !== expected) throw stale();
      checkSignal(signal);
      await this.replace(scope, bytes, signal);
      return proposal.result;
    });
  }

  private async replace(scope: Workspace, bytes: Uint8Array, signal: AbortSignal): Promise<void> {
    const file = this.file(scope);
    const temp = join(this.directory, `.${scope.key}.${randomUUID()}.tmp`);
    let created = false;
    try {
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      await this.checkDirectory();
      checkSignal(signal);
      const handle = await open(temp, "wx", 0o600);
      created = true;
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      checkSignal(signal);
      await rename(temp, file);
      created = false;
      if (process.platform !== "win32") {
        // Some file systems do not support syncing directories. Rename is already committed.
        try {
          const dir = await open(this.directory, "r");
          try { await dir.sync(); } finally { await dir.close(); }
        } catch { /* best effort */ }
      }
    } catch (error) {
      throw error instanceof MemoryError ? error : new MemoryError("记忆修改保存失败，已保留原文件。");
    } finally {
      if (created) await unlink(temp).catch(() => {});
    }
  }
}

function planChange(before: Snapshot, change: Change): { snapshot: Snapshot; review: Review; result: ChangeResult } | undefined {
  const snapshot: Snapshot = { ...before, revision: randomUUID() };
  if (change.action === "recall") {
    if (before.recallEnabled === change.enabled) return;
    snapshot.recallEnabled = change.enabled;
    return { snapshot, result: {}, review: change.enabled
      ? { title: "开启笔记召回？", message: "千机可能在系统提示词中向你选择的模型发送本工作区中匹配的 L1–L3 笔记片段。L0 不参与召回。手动笔记库不会采集聊天内容，/memory 自动记忆需要单独授权。" }
      : { title: "关闭笔记召回？", message: "之后的模型请求不再自动附带本记忆库的笔记。已发送给模型的内容无法撤回。" } };
  }

  const existing = change.id ? before.notes.find((note) => note.id === change.id) : undefined;
  if (change.id && !existing) throw notFound();
  if (change.action === "delete") {
    if (!existing) throw notFound();
    const incoming = before.notes.filter((note) => note.links.includes(change.id)).length;
    const now = new Date().toISOString();
    snapshot.notes = before.notes.filter((note) => note.id !== change.id).map((note) => note.links.includes(change.id)
      ? { ...note, links: note.links.filter((link) => link !== change.id), updatedAt: now } : note);
    return { snapshot, result: { id: change.id }, review: { title: "删除这条笔记？",
      message: `${existing.layer} · ${existing.title}\n笔记编号：${change.id}\n\n同时移除其他笔记指向这里的 ${incoming} 条关联。删除后无法恢复。` } };
  }

  if (!existing && before.notes.length >= LIMITS.records) throw new MemoryError("本工作区已达到笔记数量上限，请先删除不需要的笔记。");
  const byId = new Map(before.notes.map((note) => [note.id, note]));
  const { draft } = change;
  if (draft.links.some((target) => target === change.id || !byId.has(target))) {
    throw new MemoryError("只能关联本工作区中其他已保存的笔记。");
  }
  const now = new Date().toISOString();
  const note = { ...draft, id: existing?.id ?? randomUUID(), createdAt: existing?.createdAt ?? now, updatedAt: now };
  snapshot.notes = existing ? before.notes.map((item) => item.id === note.id ? note : item) : [...before.notes, note];
  const links = draft.links.map((target) => `${byId.get(target)!.title} (${target})`).join("\n");
  return { snapshot, result: { id: note.id }, review: { title: existing ? "保存对这条笔记的修改？" : "保存这条笔记？",
    message: `${draft.layer} · ${draft.title}${existing ? `\n笔记编号：${existing.id}` : ""}\n\n${draft.body}\n\n标签：${draft.tags.join("、") || "无"}\n关联笔记：\n${links || "无"}` } };
}
