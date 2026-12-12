import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync,
  readSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync,
  type Stats,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { platform } from "node:process";
import {
  LIMITS, type EntryKind, type EntryRevision, type EntrySummary, type EntryView,
  type RevisionInfo, type SearchPage,
} from "./model.ts";

const STORE_DIR = "dsh-mnemon";
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class MnemonError extends Error {}

function fail(message: string): never {
  throw new MnemonError(message);
}

export function checkedParams(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!isRecord(value)) fail("Expected an arguments object.");
  if (Object.keys(value).some((key) => !keys.includes(key))) fail("Unexpected argument.");
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasFields(value: Record<string, unknown>, fields: readonly string[]): boolean {
  return Object.keys(value).length === fields.length && fields.every((key) => Object.hasOwn(value, key));
}

function validId(value: unknown): value is string {
  return typeof value === "string" && value.length <= LIMITS.id && ID.test(value);
}

function entryId(value: unknown): string {
  if (!validId(value)) fail(`Use a lowercase entry ID (letters, digits and single hyphens, up to ${LIMITS.id} characters).`);
  return value;
}

function validKind(value: unknown): value is EntryKind {
  return value === "doc" || value === "fact";
}

function validTitle(value: unknown): value is string {
  return typeof value === "string" && value.length <= LIMITS.title && value.trim() !== ""
    && !/[\x00-\x1f\x7f\u2028\u2029]/.test(value);
}

function validBody(value: unknown): value is string {
  return typeof value === "string" && value.length <= LIMITS.bodyBytes
    && Buffer.byteLength(value, "utf8") <= LIMITS.bodyBytes && value.trim() !== ""
    && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value);
}

function integer(value: unknown, label: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    fail(`${label} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

function isLocalAbsolute(path: string): boolean {
  return isAbsolute(path) && !path.includes("\0")
    && (platform !== "win32" || /^[a-z]:[\\/]/i.test(path));
}

function canonicalDirectory(path: string, message: string): string {
  // Resolve aliases using the OS (including on-disk casing on Windows).
  // Never infer a workspace from the Host process or from a relative path.
  if (!isLocalAbsolute(path)) fail(message);
  try {
    const canonical = realpathSync.native(path);
    if (isLocalAbsolute(canonical) && statSync(canonical).isDirectory()) return canonical;
  } catch {
    // Expose a scoped error instead of the filesystem error/path.
  }
  return fail(message);
}

interface StoredEntry {
  id: string;
  revisions: EntryRevision[]; // newest first
}

interface Snapshot {
  version: 1;
  workspaceKey: string;
  entries: StoredEntry[];
}

function validRevision(value: unknown): value is EntryRevision {
  return isRecord(value) && hasFields(value, ["kind", "title", "body", "archived", "revision", "updatedAt"])
    && validKind(value.kind) && validTitle(value.title) && validBody(value.body)
    && typeof value.archived === "boolean" && typeof value.revision === "number"
    && Number.isSafeInteger(value.revision) && value.revision >= 1
    && typeof value.updatedAt === "string" && value.updatedAt.length === 24
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.updatedAt)
    && Number.isFinite(Date.parse(value.updatedAt));
}

function decodeSnapshot(bytes: Uint8Array, workspaceKey: string): Snapshot {
  const corrupt = () => fail("The project knowledge file is invalid or uses an unsupported format; it was left untouched.");
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return corrupt();
  }
  if (!isRecord(raw) || !hasFields(raw, ["version", "workspaceKey", "entries"]) || raw.version !== 1
    || raw.workspaceKey !== workspaceKey || !Array.isArray(raw.entries) || raw.entries.length > LIMITS.entries) return corrupt();

  const seen = new Set<string>();
  for (const entry of raw.entries) {
    if (!isRecord(entry) || !hasFields(entry, ["id", "revisions"]) || !validId(entry.id) || seen.has(entry.id)
      || !Array.isArray(entry.revisions) || entry.revisions.length < 1 || entry.revisions.length > LIMITS.revisions) return corrupt();
    let previous: number | undefined;
    for (const revision of entry.revisions) {
      if (!validRevision(revision) || (previous !== undefined && revision.revision !== previous - 1)) return corrupt();
      previous = revision.revision;
    }
    if (entry.revisions.length !== Math.min(entry.revisions[0].revision, LIMITS.revisions)) return corrupt();
    seen.add(entry.id);
  }
  return raw as unknown as Snapshot;
}

function statIfExists(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

function requirePrivateFile(info: Stats): void {
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) fail("The project knowledge file must be a regular file, not a symlink or hard link.");
  if (info.size > LIMITS.fileBytes) fail("The project knowledge file exceeds its size limit.");
}

function storeDirectory(dataDir: string, create: boolean): string | undefined {
  const parent = canonicalDirectory(dataDir, "Qianji's data directory is unavailable.");
  const path = join(parent, STORE_DIR);
  let info = statIfExists(path);
  if (!info && create) {
    try {
      mkdirSync(path, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    info = lstatSync(path);
  }
  if (!info) return undefined;
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync.native(path) !== path) {
    fail("The project knowledge directory must be a real directory directly under Qianji's data directory.");
  }
  return path;
}

function readSnapshot(path: string, workspaceKey: string): Snapshot | undefined {
  const before = statIfExists(path);
  if (!before) return undefined;
  requirePrivateFile(before);
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = fstatSync(fd);
    requirePrivateFile(info);
    if (info.dev !== before.dev || info.ino !== before.ino) fail("The project knowledge file changed while opening; retry.");
    // Read at most the checked size plus one byte; don't trust a stat followed by an unlimited readFile.
    const bytes = Buffer.alloc(info.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const count = readSync(fd, bytes, used, bytes.length - used, null);
      if (count === 0) break;
      used += count;
    }
    if (used !== info.size) fail("The project knowledge file changed while reading; retry.");
    return decodeSnapshot(bytes.subarray(0, used), workspaceKey);
  } finally {
    closeSync(fd);
  }
}

function writeSnapshot(path: string, stage: string, snapshot: Snapshot): void {
  const text = JSON.stringify(snapshot);
  if (Buffer.byteLength(text, "utf8") > LIMITS.fileBytes) fail("The workspace has reached its project knowledge storage limit.");

  // There is one serialized writer (the Qianji Host). A fixed stage name bounds
  // crash leftovers; it is never read as committed state, even on restart.
  const leftover = statIfExists(stage);
  if (leftover) {
    requirePrivateFile(leftover);
    unlinkSync(stage);
  }
  const fd = openSync(stage, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, text, "utf8");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(stage, path);
  } catch (error) {
    // Leave the last committed snapshot in place. The next write can clean up a stage if needed.
    try { unlinkSync(stage); } catch { /* Best effort. */ }
    throw error;
  }
}

function revisionInfo({ revision, updatedAt, archived }: EntryRevision): RevisionInfo {
  return { revision, updatedAt, archived };
}

function summary(id: string, head: EntryRevision): EntrySummary {
  return { id, kind: head.kind, title: head.title, ...revisionInfo(head) };
}

function snippet(body: string, terms: RegExp[]): string {
  const width = 160;
  let first = body.length;
  for (const term of terms) {
    const match = term.exec(body);
    if (match) first = Math.min(first, match.index);
  }
  const start = Math.min(Math.max(0, body.length - width), first === body.length ? 0 : Math.max(0, first - 32));
  return `${start ? "…" : ""}${body.slice(start, start + width)}${start + width < body.length ? "…" : ""}`;
}

// The root comes only from hostInfo.dataDir. Scope comes only from a Host-resolved
// session/workdir, never from entry IDs or a tool/RPC path argument.
export function workspaceKey(cwd: string): string {
  const canonical = canonicalDirectory(cwd, "Select a session with an existing local workspace directory.");
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function projectKnowledge(dataDir: string, cwd: string, namespace?: string): ProjectKnowledge {
  const key = workspaceKey(cwd);
  const scoped = namespace === undefined ? key : createHash("sha256").update(`${key}\0${namespace}`).digest("hex");
  return new ProjectKnowledge(dataDir, scoped);
}

class ProjectKnowledge {
  constructor(private readonly dataDir: string, private readonly key: string) {}

  private load(): Snapshot {
    const dir = storeDirectory(this.dataDir, false);
    const saved = dir ? readSnapshot(join(dir, `${this.key}.json`), this.key) : undefined;
    return saved ?? { version: 1, workspaceKey: this.key, entries: [] };
  }

  private save(snapshot: Snapshot): void {
    const dir = storeDirectory(this.dataDir, true)!;
    writeSnapshot(join(dir, `${this.key}.json`), join(dir, `${this.key}.tmp`), snapshot);
  }

  // Load once for an exact per-turn read snapshot, including retained versions.
  view() {
    const snapshot = this.load();
    return Object.freeze({
      search: (input: unknown) => this.searchIn(snapshot, input),
      read: (input: unknown) => this.readIn(snapshot, input),
    });
  }

  search(input: unknown): SearchPage {
    return this.searchIn(this.load(), input);
  }

  private searchIn(snapshot: Snapshot, input: unknown): SearchPage {
    const args = checkedParams(input, ["query", "kind", "status", "offset", "limit"]);
    const query = args.query === undefined ? "" : args.query;
    if (typeof query !== "string" || query.length > LIMITS.query) fail(`Query must be a string of at most ${LIMITS.query} characters.`);
    const { kind } = args;
    if (kind !== undefined && !validKind(kind)) fail("Kind must be doc or fact.");
    const status = args.status === undefined ? "active" : args.status;
    if (status !== "active" && status !== "archived" && status !== "all") fail("Status must be active, archived or all.");
    const limit = args.limit === undefined ? LIMITS.pageSize : integer(args.limit, "Limit", 1, LIMITS.maxPageSize);
    const offset = args.offset === undefined ? 0 : integer(args.offset, "Offset", 0, LIMITS.entries);
    const terms = query.trim().split(/\s+/u).filter(Boolean)
      .map((term) => new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu"));
    const matches = [];
    for (const entry of snapshot.entries) {
      const head = entry.revisions[0];
      if ((status !== "all" && head.archived !== (status === "archived")) || (kind && head.kind !== kind)) continue;
      const body = head.body.replace(/\s+/gu, " ").trim();
      const text = `${entry.id}\n${head.title}\n${body}`;
      if (terms.every((term) => term.test(text))) matches.push({ ...summary(entry.id, head), snippet: snippet(body, terms) });
    }
    matches.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    return { hits: matches.slice(offset, offset + limit), total: matches.length, offset, limit };
  }

  read(input: unknown): EntryView {
    return this.readIn(this.load(), input);
  }

  head(id: string): EntryRevision | undefined {
    return this.load().entries.find((entry) => entry.id === id)?.revisions[0];
  }

  private readIn(store: Snapshot, input: unknown): EntryView {
    const args = checkedParams(input, ["id", "revision"]);
    const id = entryId(args.id);
    const revision = args.revision === undefined ? undefined : integer(args.revision, "Revision", 1);
    const entry = store.entries.find((candidate) => candidate.id === id);
    if (!entry) return fail("No entry with that ID in this workspace.");
    const snapshot = revision === undefined ? entry.revisions[0] : entry.revisions.find((r) => r.revision === revision);
    if (!snapshot) return fail("That revision is not in the retained history.");
    return { id, snapshot: { ...snapshot }, history: entry.revisions.map(revisionInfo) };
  }

  preparePut(input: unknown) {
    const args = checkedParams(input, ["id", "expectedRevision", "kind", "title", "body"]);
    const id = entryId(args.id);
    const expected = integer(args.expectedRevision, "Expected revision", 0);
    const { kind, title, body } = args;
    if (!validKind(kind)) fail("Kind must be doc or fact.");
    if (!validTitle(title)) fail(`Title must be nonempty, one line, and at most ${LIMITS.title} characters.`);
    if (!validBody(body)) fail(`Body must be nonempty text of at most ${LIMITS.bodyBytes} UTF-8 bytes.`);

    return { id, expectedRevision: expected, kind, title: title.trim(), body };
  }

  put(input: unknown): EntrySummary {
    const { id, expectedRevision: expected, kind, title, body } = this.preparePut(input);
    const snapshot = this.load();
    let entry = snapshot.entries.find((candidate) => candidate.id === id);
    const head = entry?.revisions[0];
    this.checkRevision(head, expected);
    if (head?.archived) fail("Restore this entry before editing it.");
    if (head?.title === title.trim() && head.kind === kind && head.body === body) return summary(id, head);
    if (!entry) {
      if (snapshot.entries.length >= LIMITS.entries) fail(`This workspace already has ${LIMITS.entries} entries, including archived entries.`);
      entry = { id, revisions: [] };
      snapshot.entries.push(entry);
    }
    return this.commit(snapshot, entry, { title: title.trim(), body, kind, archived: false });
  }

  prepareArchive(input: unknown) {
    const args = checkedParams(input, ["id", "expectedRevision", "archived"]);
    const id = entryId(args.id);
    const expectedRevision = integer(args.expectedRevision, "Expected revision", 1);
    const { archived } = args;
    if (typeof archived !== "boolean") return fail("Archived must be a boolean.");
    return { id, expectedRevision, archived };
  }

  preview(id: string, expectedRevision: number): EntryRevision | undefined {
    const head = this.head(id);
    this.checkRevision(head, expectedRevision);
    return head;
  }

  setArchived(input: unknown): EntrySummary {
    const { id, expectedRevision: expected, archived } = this.prepareArchive(input);
    const snapshot = this.load();
    const entry = snapshot.entries.find((candidate) => candidate.id === id);
    if (!entry) return fail("No entry with that ID in this workspace.");
    const head = entry.revisions[0];
    this.checkRevision(head, expected);
    if (head.archived === archived) return summary(id, head);
    return this.commit(snapshot, entry, { ...head, archived });
  }

  private checkRevision(head: EntryRevision | undefined, expected: number): void {
    const current = head?.revision ?? 0;
    if (current !== expected) fail(`Revision conflict (current: ${current}); read the entry again before writing.`);
  }

  private commit(snapshot: Snapshot, entry: StoredEntry, fields: Omit<EntryRevision, "revision" | "updatedAt">): EntrySummary {
    const revision = (entry.revisions[0]?.revision ?? 0) + 1;
    if (!Number.isSafeInteger(revision)) fail("This entry has reached its revision limit.");
    const head: EntryRevision = { ...fields, revision, updatedAt: new Date().toISOString() };
    entry.revisions = [head, ...entry.revisions].slice(0, LIMITS.revisions);
    this.save(snapshot);
    return summary(entry.id, head);
  }
}
