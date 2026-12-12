import { Buffer } from "node:buffer";
import { TextDecoder } from "node:util";
import { isComponent, isWithinRoot, joinRemote } from "./profiles.ts";
import {
  DIRECTORY_ENTRIES, PREVIEW_BYTES, RemoteFault,
  type DirectoryEntry, type DirectoryView, type SearchOptions,
  type SearchResult, type TextPreview,
} from "./protocol.ts";
import { READ_CHUNK, type ReadonlySftp } from "./sftp.ts";
import { scanBatch, type SearchCursor } from "./search-batch.ts";

const MAX_DIRECTORY_PACKETS = 32;
const SEARCH_PACKET_PAGES = 8;
const DISALLOWED_TEXT = /[\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f-\u009f]/u;

export class RemoteWorkspace {
  private readonly sftp: ReadonlySftp;
  private readonly root: string;

  constructor(sftp: ReadonlySftp, root: string) {
    this.sftp = sftp;
    this.root = root;
  }

  private async verify(path: string, kind: "directory" | "file"): Promise<void> {
    const resolved = await this.sftp.realpath(path);
    // Disallow symlink and alias resolution, even to another path inside the root.
    // Also require the configured root itself to be canonical on this server.
    if (resolved !== path || !isWithinRoot(this.root, resolved)) throw new RemoteFault("outside_root");
    const reported = await this.sftp.lstat(path);
    if (reported === "link") throw new RemoteFault("outside_root");
    if (reported !== kind) throw new RemoteFault("wrong_kind");
  }

  private async target(trail: string[], kind: "directory" | "file"): Promise<string> {
    const target = joinRemote(this.root, trail);
    if (!isWithinRoot(this.root, target)) throw new RemoteFault("outside_root");
    // Check ancestors from the top down before resolving the target. Only metadata
    // is queried here; OPENDIR/OPEN/READ stay under the configured root.
    const parts = target.slice(1).split("/");
    let prefix = "";
    for (const part of parts.slice(0, -1)) {
      prefix += `/${part}`;
      if (await this.sftp.lstat(prefix) !== "directory") throw new RemoteFault("outside_root");
    }
    await this.verify(target, kind);
    return target;
  }

  private async usingHandle<T>(handle: Buffer, use: () => Promise<T>): Promise<T> {
    // On failure, don't send another packet to a possibly desynchronized stream.
    // Transport teardown closes the SSH session and releases its remote handles.
    const result = await use();
    await this.sftp.close(handle);
    return result;
  }

  list(trail: string[]): Promise<DirectoryView> {
    return this.listDirectory(trail, MAX_DIRECTORY_PACKETS);
  }

  private async listDirectory(trail: string[], packetPages: number): Promise<DirectoryView> {
    const path = await this.target(trail, "directory");
    const handle = await this.sftp.openDirectory(path);
    return this.usingHandle(handle, async () => {
      await this.verify(path, "directory");
      const entries: DirectoryEntry[] = [];
      const seen = new Set<string>();
      let omitted = 0;
      let limited = true;
      pages: for (let i = 0; i < packetPages; i++) {
        const page = await this.sftp.readDirectory(handle);
        if (page === null) { limited = false; break; }
        for (const { name, kind } of page) {
          if (name === "." || name === "..") continue;
          if (!isComponent(name)) { omitted++; continue; }
          if (seen.has(name)) continue;
          // Prevent rendering a path as navigable if it exceeds the path budget.
          try { joinRemote(this.root, [...trail, name]); } catch { omitted++; continue; }
          if (entries.length === DIRECTORY_ENTRIES) break pages;
          seen.add(name);
          entries.push({ name, kind });
        }
      }
      // Don't release data if the path changed during the read.
      await this.verify(path, "directory");
      entries.sort((a, b) => Number(b.kind === "directory") - Number(a.kind === "directory") || a.name.localeCompare(b.name));
      return { path: trail, entries, limited, omitted };
    });
  }

  async preview(trail: string[]): Promise<TextPreview> {
    if (trail.length === 0) throw new RemoteFault("invalid_request");
    const path = await this.target(trail, "file");
    const handle = await this.sftp.openFile(path);
    const { data, bytes, truncated } = await this.usingHandle(handle, async () => {
      if (await this.sftp.fstat(handle) !== "file") throw new RemoteFault("wrong_kind");
      await this.verify(path, "file");
      const chunks: Buffer[] = [];
      let size = 0;
      // One lookahead byte, independent of the server's reported size.
      while (size <= PREVIEW_BYTES) {
        const chunk = await this.sftp.readFile(handle, size, Math.min(READ_CHUNK, PREVIEW_BYTES + 1 - size));
        if (chunk === null) break;
        chunks.push(chunk);
        size += chunk.length;
        // Small partial reads are legal, but do not allow a peer to force
        // tens of thousands of round trips for one preview.
        if (chunks.length >= 32 && size <= PREVIEW_BYTES) throw new RemoteFault("limit");
      }
      const truncated = size > PREVIEW_BYTES;
      const bytes = Math.min(size, PREVIEW_BYTES);
      const data = Buffer.concat(chunks, size).subarray(0, bytes);
      await this.verify(path, "file");
      return { data, bytes, truncated };
    });
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let text: string;
    try { text = decoder.decode(data, { stream: truncated }); }
    catch { throw new RemoteFault("not_text"); }
    if (DISALLOWED_TEXT.test(text)) throw new RemoteFault("not_text");
    return { text, bytes, truncated };
  }

  async search(trail: string[], options: SearchOptions, signal: AbortSignal): Promise<SearchResult> {
    return (await this.searchBatch(trail, options, signal)).result;
  }

  searchBatch(trail: string[], options: SearchOptions, signal: AbortSignal, resume?: SearchCursor) {
    return scanBatch({
      list: (path) => this.listDirectory(path, SEARCH_PACKET_PAGES),
      verify: (path, kind) => this.target(path, kind),
      preview: (path) => this.preview(path),
    }, trail, options, signal, resume);
  }
}
