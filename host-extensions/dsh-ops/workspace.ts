import { constants, realpath, type BigIntStats } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { basename, dirname, join, parse, sep } from "node:path";
import { setImmediate } from "node:timers/promises";
import { promisify } from "node:util";
import type { ToolEnv } from "@qianji/tools";
import { localFs, type LocalFs } from "./directory.ts";

const canonical = promisify(realpath.native);
const windows = process.platform === "win32";
const SKIP = new Set([
  ".git", ".dsh", ".qianji", "node_modules", "dist", "out",
  ".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".config",
  "private", ".private", "keys", ".keys", "config", "configs",
  ".npmrc", ".netrc", "_netrc", ".pypirc", ".gitconfig", ".git-credentials", ".envrc", ".boto",
  ".yarnrc", ".yarnrc.yml", "auth.json", "kubeconfig",
]);
const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;
const PRIVATE = /^(?:\.env(?:$|[._-])|\.?credentials?(?:$|[._-])|\.?secrets?(?:$|[._-])|id_(?:rsa|dsa|ecdsa|ed25519)(?:$|[._-])|service[-_]account(?:$|[._-]))|\.(?:pem|key|pfx|p12|ppk|jks|keystore|kdbx)(?:\.(?:bak|old|orig))?$|^(?:config|settings|appsettings)(?:\.[\w-]+)?\.(?:jsonc?|ya?ml|toml|ini|cfg|conf|xml)$/i;

export const LIMITS = {
  pathChars: 512,
  depth: 16,
  entries: 4_096,
  searchFiles: 800,
  fileBytes: 128 * 1024,
  readBytes: 256 * 1024,
  searchBytes: 2 * 1024 * 1024,
  outputBytes: 48 * 1024,
  timeMs: 5_000,
} as const;

function allowedName(name: string): boolean {
  return name.length > 0 && name.length <= 255 && !/[\\/:*?"<>|\x00-\x1f\x7f]/.test(name) &&
    !/[. ]$/.test(name) && !DEVICE.test(name.split(".", 1)[0].trim()) &&
    !SKIP.has(name.toLowerCase()) && !PRIVATE.test(name);
}

export function relativeParts(value: unknown): string[] | undefined {
  if (typeof value !== "string" || value.length === 0 || value.length > LIMITS.pathChars) return;
  const parts = value.split(/[\\/]/).filter((part) => part !== ".");
  if (parts.length > 0 && parts.length <= LIMITS.depth && parts.every(allowedName)) return parts;
  return undefined;
}

export class Stopped extends Error {
  constructor(readonly cancelled: boolean) { super(cancelled ? "Cancelled" : "Time limit reached"); }
}

export type FilePolicy = (path: string, cwd: string) => boolean;

export class Work {
  readonly deadline = performance.now() + LIMITS.timeMs;
  constructor(readonly env: ToolEnv, public bytesLeft: number, private readonly permit?: FilePolicy) {}

  permits(path: string): boolean {
    this.check();
    return this.permit?.(path, this.env.cwd) ?? true;
  }

  check(): void {
    if (this.env.signal.aborted || this.env.steeringSignal?.aborted) throw new Stopped(true);
    if (performance.now() >= this.deadline) throw new Stopped(false);
  }

  async inspect<T>(operation: () => Promise<T>): Promise<T | undefined> {
    this.check();
    let value: T | undefined;
    try { value = await operation(); } catch { /* no OS paths or errors in tool output */ }
    this.check();
    return value;
  }
}

interface Entry {
  path: string;
  stat: BigIntStats;
  fs: LocalFs;
}

function regularFile(stat: BigIntStats): boolean {
  // A second hard-link name could alias a skipped credential file.
  return stat.isFile() && stat.nlink === 1n;
}

async function child(parent: Entry, name: string, work: Work): Promise<Entry | undefined> {
  if (!allowedName(name)) return;
  const target = join(parent.path, name);
  if (!work.permits(target)) return;
  const { fs } = parent;
  if (fs.plain && !fs.plain(target)) return;
  const stat = await work.inspect(() => lstat(target, { bigint: true }));
  // lstat does not follow the last component; Windows NTFS junctions also report as links.
  if (!stat || stat.isSymbolicLink() || (!stat.isDirectory() && !regularFile(stat))) return;
  const path = await work.inspect(() => canonical(target));
  if (!path || dirname(path) !== parent.path || (path !== target && !work.permits(path))) return;
  const actual = basename(path);
  // Insist on the canonical parent exactly, even on Windows. A leaf may differ only in
  // case, not via an 8.3 alias, and the policy applies to the actual name as well.
  if (!allowedName(actual) || (windows ? actual.toLowerCase() !== name.toLowerCase() : actual !== name)) return;
  return { path, stat, fs };
}

export async function workspaceRoot(cwd: string, work: Work): Promise<Entry | undefined> {
  if (cwd.length > 1024 || !(windows ? /^[a-z]:[\\/]/i.test(cwd) : cwd.startsWith("/")) || !work.permits(cwd)) return;
  // Walk the supplied absolute path without normalizing away an ancestor (e.g. link/..).
  const anchor = parse(cwd).root;
  const parts = cwd.slice(anchor.length).split(windows ? /[\\/]/ : "/").filter(Boolean);
  if (parts.length > 64 || !parts.every(allowedName)) return;
  const fs = await work.inspect(localFs);
  if (!fs || (fs.localDrive && !fs.localDrive(anchor.replace("/", "\\")))) return;
  const path = await work.inspect(() => canonical(anchor));
  if (!path || (windows ? path.toLowerCase() !== anchor.replace("/", "\\").toLowerCase() : path !== anchor)) return;
  if (fs.plain && !fs.plain(path)) return;
  const stat = await work.inspect(() => lstat(path, { bigint: true }));
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return;
  let dir: Entry = { path, stat, fs };
  for (const part of parts) {
    const entry = await child(dir, part, work);
    if (!entry?.stat.isDirectory()) return;
    dir = entry;
  }
  return dir;
}

async function resolveEntry(root: Entry, parts: readonly string[], work: Work): Promise<Entry | undefined> {
  let parent = root;
  for (let index = 0; index < parts.length; index++) {
    const entry = await child(parent, parts[index], work);
    if (!entry || entry.stat.dev !== root.stat.dev) return;
    if (index === parts.length - 1) return entry;
    if (!entry.stat.isDirectory()) return;
    parent = entry;
  }
  return undefined;
}

export async function workspaceFile(root: Entry, parts: readonly string[], work: Work): Promise<Entry | undefined> {
  const entry = await resolveEntry(root, parts, work);
  return entry && regularFile(entry.stat) ? entry : undefined;
}

export async function workspaceDirectory(root: Entry, parts: readonly string[], work: Work): Promise<Entry | undefined> {
  const entry = await resolveEntry(root, parts, work);
  return entry?.stat.isDirectory() ? entry : undefined;
}

function sameEntry(a: BigIntStats, b: BigIntStats): boolean {
  return a.ino !== 0n && a.dev === b.dev && a.ino === b.ino;
}

async function stillAt(entry: Entry, work: Work): Promise<boolean> {
  if (!work.permits(entry.path)) return false;
  if (entry.fs.plain && !entry.fs.plain(entry.path)) return false;
  const now = await work.inspect(() => lstat(entry.path, { bigint: true }));
  return now !== undefined && !now.isSymbolicLink() && sameEntry(entry.stat, now) &&
    (entry.stat.isDirectory() ? now.isDirectory() : regularFile(now)) &&
    await work.inspect(() => canonical(entry.path)) === entry.path;
}

export interface WalkState { entries: number; limited: boolean }

export async function* walk(dir: Entry, work: Work, state: WalkState, prefix = "", depth = 0): AsyncGenerator<[Entry, string]> {
  if (!dir.fs.directory || !await stillAt(dir, work)) { state.limited = true; return; }
  let handle;
  try { handle = await dir.fs.directory(dir.path); } catch { state.limited = true; return; }
  if (!handle) { state.limited = true; return; }
  try {
    if (!await stillAt(dir, work)) { state.limited = true; return; }
    const cursor = handle;
    while (state.entries < LIMITS.entries) {
      const name = await work.inspect(async () => cursor.next());
      if (name === undefined) { state.limited = true; return; }
      if (name === null) return;
      if (name === "." || name === "..") continue;
      if (++state.entries % 32 === 0) await work.inspect(() => setImmediate());
      if (!allowedName(name)) continue;
      const label = prefix + name;
      if (label.length > LIMITS.pathChars) { state.limited = true; continue; }
      const entry = await child(dir, name, work);
      if (!entry || entry.stat.dev !== dir.stat.dev) continue;
      if (entry.stat.isDirectory()) {
        if (depth + 1 < LIMITS.depth) yield* walk(entry, work, state, `${prefix}${basename(entry.path)}/`, depth + 1);
        else state.limited = true;
      } else {
        yield [entry, prefix + basename(entry.path)];
      }
    }
    state.limited = true;
  } finally {
    try { await handle.close(); } catch { /* do not echo filesystem errors */ }
  }
}

/** Reserve actual read requests, not just bytes in successful output. */
export async function readText(entry: Entry, maxBytes: number, work: Work, whole: boolean): Promise<{
  text: string;
  clipped: boolean;
} | undefined> {
  work.check();
  const ceiling = Math.min(maxBytes, work.bytesLeft, LIMITS.fileBytes);
  const size = entry.stat.size;
  const clipped = size > BigInt(ceiling);
  if (clipped && (whole || ceiling === 0)) return;
  const length = clipped ? ceiling : Number(size);
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  if (!await stillAt(entry, work)) return;
  const file = await open(entry.path, flags).catch(() => undefined);
  if (!file) return;
  try {
    const sameFile = (stat: BigIntStats | undefined) => stat !== undefined && regularFile(stat) &&
      sameEntry(entry.stat, stat) && size === stat.size && entry.stat.mtimeNs === stat.mtimeNs && entry.stat.ctimeNs === stat.ctimeNs;
    if (!sameFile(await work.inspect(() => file.stat({ bigint: true }))) || !await stillAt(entry, work)) return;
    const buffer = Buffer.alloc(length);
    for (let pos = 0; pos < length;) {
      work.check();
      const count = Math.min(16 * 1024, length - pos);
      work.bytesLeft -= count;
      const read = await work.inspect(() => file.read(buffer, pos, count, pos));
      if (read?.bytesRead !== count) return;
      pos += count;
    }
    if (!sameFile(await work.inspect(() => file.stat({ bigint: true }))) || !await stillAt(entry, work)) return;
    try {
      // On a clipped prefix, TextDecoder can withhold a partial final UTF-8 character.
      const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer, { stream: clipped });
      if (!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return { text, clipped };
    } catch { /* invalid UTF-8 is not text */ }
    return undefined;
  } finally {
    await file.close().catch(() => undefined);
  }
}

export function relativeLabel(root: Entry, entry: Entry): string {
  return entry.path.slice(root.path.endsWith(sep) ? root.path.length : root.path.length + 1).split(sep).join("/");
}
