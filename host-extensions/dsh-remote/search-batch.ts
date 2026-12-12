import { createHash } from "node:crypto";
import {
  RemoteFault, SEARCH_BUDGET, SEARCH_IGNORED_DIRS,
  type DirectoryView, type SearchLimit, type SearchOptions, type SearchResult, type TextPreview,
} from "./protocol.ts";

// The cursor stays in the host. Keep only bounded traversal state and hashes,
// never SSH handles, listings, file contents, or a client-selected resume path.
interface Frame {
  path: string[];
  offset: number;
  childIndex: number;
  digest?: string;
  line?: { index: number; digest: string };
}
export type SearchCursor = Frame[];
export interface SearchBatch {
  result: SearchResult;
  pending?: SearchCursor;
}

interface Reader {
  list(path: string[]): Promise<DirectoryView>;
  verify(path: string[], kind: "file" | "directory"): Promise<string>;
  preview(path: string[]): Promise<TextPreview>;
}

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const SLICE_MS = 12_000; // yield between entries, ahead of the transport's hard deadline

export async function scanBatch(reader: Reader, trail: string[], options: SearchOptions,
  signal: AbortSignal, resume?: SearchCursor): Promise<SearchBatch> {
  const check = () => { if (signal.aborted) throw new RemoteFault("cancelled"); };
  const deadline = Date.now() + SLICE_MS;
  const fold = (text: string) => options.caseSensitive ? text : text.toLowerCase();
  const needle = fold(options.query);
  const fileName = fold(options.fileName ?? "");
  const matchesFile = (name: string) => !fileName || fold(name).includes(fileName);
  const ignore = new Set<string>(SEARCH_IGNORED_DIRS);
  const result: SearchResult = { hits: [], directories: 0, entries: 0, files: 0, skipped: 0, limits: [] };
  const limits = new Set<SearchLimit>();
  // Clone progress so a cancellation or connection failure can retry this batch.
  const stack: SearchCursor = resume?.map((frame) => ({ ...frame })) ?? [{ path: trail, offset: 0, childIndex: 0 }];
  const listings = new Map<Frame, DirectoryView & { children: string[] }>();
  let entryChecks = 0;
  let directoryReads = 0;
  let fileReads = 0;
  function done(limit?: SearchLimit): SearchBatch {
    check();
    if (limit) limits.add(limit);
    // Only show a denominator when every remaining directory was listed.
    // Never extrapolate from one folder to an unknown tree.
    if (limit && options.mode === "content" && !limits.has("depth") && !limits.has("partial_directory")) {
      let remaining = 0;
      let known = true;
      for (const frame of stack) {
        const view = listings.get(frame);
        if (!view || frame.childIndex < view.children.length || view.limited) { known = false; break; }
        remaining += view.entries.slice(frame.offset + (frame.line ? 1 : 0))
          .filter(({ name, kind }) => kind === "file" && matchesFile(name)).length;
      }
      if (known) result.remainingFiles = remaining;
    }
    result.limits = [...limits];
    return limit ? { result, pending: stack } : { result };
  }

  // Depth-first so even very wide projects retain at most eight frames.
  while (stack.length) {
    check();
    const frame = stack[stack.length - 1];
    const listing = listings.get(frame);
    if (listing && frame.offset === listing.entries.length && frame.childIndex === listing.children.length) {
      stack.pop();
      listings.delete(frame);
      continue;
    }
    if (result.hits.length >= SEARCH_BUDGET.matches) return done("matches");
    if (entryChecks >= SEARCH_BUDGET.entries) return done("entries");
    if ((result.entries || fileReads) && Date.now() >= deadline) return done("time");
    if (!listing) {
      if (directoryReads >= SEARCH_BUDGET.directories) return done("directories");
      const view = await reader.list(frame.path);
      check();
      directoryReads++;
      const signature = digest(view);
      if (frame.digest && frame.digest !== signature) throw new RemoteFault("changed");
      if (!frame.digest) {
        result.directories++;
        result.skipped += view.omitted;
        if (view.limited) limits.add("partial_directory");
        frame.digest = signature;
      }
      const children = view.entries.filter(({ kind, name }) =>
        kind === "directory" && !(options.skipCommon && ignore.has(name))).map(({ name }) => name);
      if (children.length && stack.length >= SEARCH_BUDGET.depth) {
        limits.add("depth");
        children.length = 0;
      }
      listings.set(frame, { ...view, children });
      continue;
    }
    // Search names and files in the current directory before entering a child.
    if (frame.offset === listing.entries.length) {
      const name = listing.children[frame.childIndex++];
      stack.push({ path: [...frame.path, name], offset: 0, childIndex: 0 });
      continue;
    }

    const { name, kind } = listing.entries[frame.offset];
    const content = kind === "file" && options.mode === "content";
    const skip = (kind === "directory" && options.skipCommon && ignore.has(name)) ||
      (content && !matchesFile(name));
    if (content && !skip && fileReads >= SEARCH_BUDGET.files) return done("files");
    entryChecks++;
    if (!frame.line) result.entries++;
    if (skip || (kind !== "file" && kind !== "directory")) {
      result.skipped++;
      frame.offset++;
      continue;
    }

    const path = [...frame.path, name];
    const matchesKind = options.mode === "name" ||
      (options.mode === "files" && kind === "file") || (options.mode === "directories" && kind === "directory");
    const label = needle.includes("/") ? path.slice(trail.length).join("/") : name;
    if (matchesKind && fold(label).includes(needle)) {
      await reader.verify(path, kind);
      check();
      result.hits.push({ kind, path });
    }
    if (!content) { frame.offset++; continue; }

    fileReads++;
    if (!frame.line) result.files++;
    let body: TextPreview;
    try { body = await reader.preview(path); }
    catch (fault) {
      // Only non-text files, after a checked, closed read, are safe to skip.
      if (!(fault instanceof RemoteFault) || fault.code !== "not_text") throw fault;
      if (frame.line) throw new RemoteFault("changed");
      result.skipped++;
      frame.offset++;
      continue;
    }
    check();
    if (frame.line && frame.line.digest !== digest(body)) throw new RemoteFault("changed");
    if (body.truncated) limits.add("partial_file");
    const lines = body.text.split(/\r\n|\n|\r/u);
    if (body.truncated) lines.pop();
    for (let line = frame.line?.index ?? 0; line < lines.length; line++) {
      const text = lines[line];
      const index = fold(text).indexOf(needle);
      if (index < 0) continue;
      if (result.hits.length >= SEARCH_BUDGET.matches) {
        frame.line = { index: line, digest: digest(body) };
        return done("matches");
      }
      const start = Math.min(Math.max(0, index - 48), Math.max(0, text.length - 240));
      const end = start + 240;
      const excerpt = (start > 0 ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
      result.hits.push({ kind: "line", path, line: line + 1, excerpt });
    }
    frame.line = undefined;
    frame.offset++;
  }
  return done();
}
