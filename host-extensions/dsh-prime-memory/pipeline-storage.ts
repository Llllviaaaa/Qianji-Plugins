import { constants } from "node:fs";
import { lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import { MemoryError } from "./model.ts";
import type { Workspace } from "./store.ts";

export const PIPELINE_SUBDIR = "dsh-prime-memory-pipeline-v1";
const MAX_BYTES = 8 * 1024 * 1024;
const missing = (error: unknown) => (error as { code?: string } | null)?.code === "ENOENT";

/** Private storage separate from the established manual notebook. One Host owns its data directory. */
export class PipelineFiles<T> {
  private readonly dir: string;
  private readonly jobs = new Map<string, Promise<unknown>>();

  constructor(dataDir: string, private readonly decode: (value: unknown, key: string) => T) {
    if (!isAbsolute(dataDir)) throw new MemoryError("千机数据目录无效。");
    this.dir = join(dataDir, PIPELINE_SUBDIR);
  }

  async read(scope: Workspace): Promise<T | undefined> {
    const path = join(this.dir, `${scope.key}.json`);
    try {
      if (!(await lstat(this.dir)).isDirectory()) throw new Error();
      const info = await lstat(path);
      if (!info.isFile() || info.nlink !== 1) throw new Error();
    } catch (error) {
      if (missing(error)) return;
      throw new MemoryError("自动记忆的存储目录不可用，未保存任何更改。");
    }
    try {
      const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const info = await file.stat();
        if (!info.isFile() || info.nlink !== 1 || info.size > MAX_BYTES) throw new Error();
        const bytes = new Uint8Array(info.size + 1);
        let size = 0;
        while (size < bytes.length) {
          const { bytesRead } = await file.read(bytes, size, bytes.length - size, size);
          if (!bytesRead) break;
          size += bytesRead;
        }
        if (size !== info.size) throw new Error();
        return this.decode(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size))), scope.key);
      } finally { await file.close(); }
    } catch { throw new MemoryError("自动记忆快照无效或无法读取，已保留原快照。"); }
  }

  async transaction<R>(scope: Workspace, signal: AbortSignal, update: (before: T | undefined) => { next?: T; result: R }): Promise<R> {
    const pending = (this.jobs.get(scope.key) ?? Promise.resolve()).catch(() => {}).then(async () => {
      signal.throwIfAborted();
      const before = await this.read(scope);
      signal.throwIfAborted();
      const { next, result } = update(before);
      signal.throwIfAborted();
      if (next !== undefined) await this.replace(scope, next, signal);
      return result;
    });
    this.jobs.set(scope.key, pending);
    try { return await pending; }
    finally { if (this.jobs.get(scope.key) === pending) this.jobs.delete(scope.key); }
  }

  private async replace(scope: Workspace, next: T, signal: AbortSignal): Promise<void> {
    const file = join(this.dir, `${scope.key}.json`);
    const temp = join(this.dir, `.${scope.key}.${randomUUID()}.tmp`);
    const bytes = new TextEncoder().encode(`${JSON.stringify(next)}\n`);
    if (bytes.length > MAX_BYTES) throw new MemoryError("自动记忆存储已满，本次修改未保存。");
    let created = false;
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      if (!(await lstat(this.dir)).isDirectory()) throw new Error();
      signal.throwIfAborted();
      const handle = await open(temp, "wx", 0o600);
      created = true;
      try { await handle.writeFile(bytes); await handle.sync(); }
      finally { await handle.close(); }
      signal.throwIfAborted();
      await rename(temp, file);
      created = false;
      if (process.platform !== "win32") {
        try { const dir = await open(this.dir, "r"); try { await dir.sync(); } finally { await dir.close(); } }
        catch { /* already committed */ }
      }
    } catch (error) {
      if (signal.aborted) signal.throwIfAborted();
      throw error instanceof MemoryError ? error : new MemoryError("自动记忆保存失败，已保留原快照。");
    } finally { if (created) await unlink(temp).catch(() => {}); }
  }
}
