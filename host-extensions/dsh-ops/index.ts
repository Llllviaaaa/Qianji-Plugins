import type { Context } from "@deepseek-ai/cordis";
import { textOutput, type ToolOutput } from "@qianji/tools";
import { batchTool } from "./batch.ts";
import { batchMetadata, findTool, readTool } from "./file-tools.ts";
import { LIMITS, Stopped, Work, readText, relativeLabel, relativeParts, walk, workspaceDirectory, workspaceFile, workspaceRoot, type FilePolicy } from "./workspace.ts";

export interface PluginConfig {
  maxFiles?: number;
  maxChars?: number;
}

export const name = "dsh-ops";
export const inject = ["tools"];

const QUERY_CHARS = 512;
const HIT_CHARS = 180;
const MAX_HITS = 40;
const NOTE = "[Limit reached. Results may be incomplete.]";
const TRAILER_BYTES = 384;
const UNAVAILABLE = "Workspace is unavailable or not a supported local directory.";

function integer(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isSafeInteger(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

function prefix(text: string, chars: number): string {
  if (text.length <= chars) return text;
  const last = text.charCodeAt(chars - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? chars - 1 : chars);
}

class Result {
  private readonly blocks: string[] = [];
  remaining = LIMITS.outputBytes - 2 - TRAILER_BYTES;

  add(block: string): boolean {
    const cost = Buffer.byteLength(block) + 2;
    if (cost > this.remaining) return false;
    this.remaining -= cost;
    this.blocks.push(block);
    return true;
  }

  output(fallback: string, limited: boolean, detail = ""): ToolOutput {
    const body = this.blocks.length ? this.blocks.join("\n\n") : fallback;
    const trailer = [limited ? NOTE : "", detail].filter(Boolean).join(" ");
    if (!trailer) return textOutput(body);
    return textOutput(body + "\n\n" + (Buffer.byteLength(trailer) <= TRAILER_BYTES ? trailer : NOTE));
  }

  stopped(error: unknown, fallback: string): ToolOutput {
    if (!(error instanceof Stopped)) return textOutput("Workspace inspection failed.", true);
    if (error.cancelled) return textOutput("Workspace inspection cancelled.", true);
    return this.output(fallback, true);
  }
}

export function apply(ctx: Context, config: PluginConfig = {}): void {
  const maxFiles = integer(config.maxFiles, 12, 1, 40);
  const maxChars = integer(config.maxChars, 12_000, 500, 80_000);
  const timeoutMs = LIMITS.timeMs + 1_000;

  const permit: FilePolicy = (path, cwd) => {
    // Optional cooperating policy: no match never disables Ops' own checks.
    // Resolve at use time so an updated deny list also applies to a running scan.
    const policy: undefined | { check(path: string, cwd: string): string | undefined } = ctx.get("ccSafetyNetPathPolicy");
    return policy === undefined || !policy.check(path, cwd);
  };
  const discover = findTool(permit);
  const lineRead = readTool(permit);
  ctx.tools.register({ ...discover });
  ctx.tools.register({ ...lineRead });
  ctx.tools.register(batchTool(ctx.tools, discover, lineRead));

  ctx.tools.register({
    name: "ops_read_many",
    description: "Preview several relative UTF-8 files in one call (48 KiB shared). Use read for specific lines. Private or linked paths skipped.",
    readOnly: true,
    timeoutMs,
    parameters: {
      type: "object",
      properties: { paths: { type: "array", items: { type: "string" }, minItems: 1, maxItems: maxFiles } },
      required: ["paths"],
    },
    async execute(args, env) {
      if (!Array.isArray(args.paths) || !args.paths.length) return textOutput("Provide a non-empty paths array.", true);
      const work = new Work(env, LIMITS.readBytes, permit);
      const result = new Result();
      const fallback = "No file previews.";
      const count = Math.min(maxFiles, args.paths.length);
      let completed = 0;
      let clipped = 0;
      try {
        const root = await workspaceRoot(env.cwd, work);
        if (!root) return textOutput(UNAVAILABLE, true);
        for (let index = 0; index < count; index++) {
          work.check();
          if (work.bytesLeft === 0) break;
          const parts = relativeParts(args.paths[index]);
          const entry = parts && await workspaceFile(root, parts, work);
          const skip = `#${index + 1}: skipped (private, unsupported, non-text or unavailable).`;
          let block = skip;
          if (entry) {
            // Reserve room for every remaining input. A short or skipped file
            // returns its unused share to subsequent previews. Keep the index
            // even when a long UTF-8 filename would consume an entire share.
            const pending = count - index;
            const share = Math.floor(result.remaining / pending);
            const label = `#${index + 1}: ${relativeLabel(root, entry)}\n`;
            const heading = Buffer.byteLength(label) <= share - 96 ? label : `#${index + 1}:\n`;
            const available = Math.min(share - Buffer.byteLength(heading) - 32, Math.floor(work.bytesLeft / pending));
            if (available <= 0) break;
            const preview = await readText(entry, Math.min(maxChars * 3, available), work, false);
            if (preview) {
              const text = prefix(preview.text, maxChars);
              const truncated = preview.clipped || text !== preview.text;
              if (truncated) clipped++;
              block = heading + (text || (preview.clipped ? "" : "(empty file)")) +
                (truncated ? "\n[Preview truncated.]" : "");
            }
          }
          if (!result.add(block)) break;
          completed++;
        }
        work.check();
        const next = completed < args.paths.length ? `Resume with input #${completed + 1} in a new batch.` : "";
        const more = clipped ? `${clipped} preview(s) truncated. Request fewer files or specific lines.` : "";
        return result.output(fallback, Boolean(next), [next, more].filter(Boolean).join(" "));
      } catch (error) {
        return result.stopped(error, fallback);
      }
    },
  });

  ctx.tools.register({
    ...batchMetadata,
    name: "ops_search",
    description: "Case-sensitive literal in eligible workspace text up to 128 KiB per file. Optional relative directory. Reports partial coverage. Prefer grep for general code search.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: QUERY_CHARS },
        directory: { type: "string", minLength: 1, maxLength: LIMITS.pathChars },
        limit: { type: "integer", minimum: 1, maximum: MAX_HITS, default: 20 },
      },
      required: ["query"],
    },
    async execute(args, env) {
      const query = args.query;
      if (typeof query !== "string" || !query.length || query.length > QUERY_CHARS || /[\r\n\0]/.test(query)) {
        return textOutput("Provide a non-empty single-line query of up to 512 characters.", true);
      }
      const limit = integer(args.limit, 20, 1, MAX_HITS);
      const parts = args.directory === undefined ? [] : relativeParts(args.directory);
      if (!parts || parts.length >= LIMITS.depth) return textOutput("Provide an eligible relative directory or omit it.", true);
      const work = new Work(env, LIMITS.searchBytes, permit);
      const result = new Result();
      const fallback = "No literal matches in the scanned text.";
      const state = { entries: 0, limited: false };
      let files = 0;
      let hits = 0;
      let large = 0;
      let unreadable = 0;
      let scanned = 0;
      let stop = "";
      try {
        const root = await workspaceRoot(env.cwd, work);
        if (!root) return textOutput(UNAVAILABLE, true);
        if (!root.fs.directory) return textOutput("Bounded directory scanning is unavailable on this runtime.", true);
        const dir = parts.length ? await workspaceDirectory(root, parts, work) : root;
        if (!dir) return textOutput("Directory is unavailable or outside eligible scope.", true);
        const base = parts.length ? relativeLabel(root, dir) + "/" : "";
        scan: for await (const [entry, path] of walk(dir, work, state, base, parts.length)) {
          if (files++ >= LIMITS.searchFiles) { stop = "File count cap."; break; }
          if (entry.stat.size > BigInt(LIMITS.fileBytes)) { large++; continue; }
          if (work.bytesLeft === 0 || entry.stat.size > BigInt(work.bytesLeft)) { stop = "Read budget exhausted."; break; }
          const file = await readText(entry, LIMITS.fileBytes, work, true);
          if (!file) { unreadable++; continue; }
          scanned++;
          const lines = file.text.split(/\r\n|\r|\n/);
          for (let index = 0; index < lines.length; index++) {
            if (index % 128 === 0) work.check();
            const line = lines[index];
            const match = line.indexOf(query);
            if (match === -1) continue;
            let start = Math.max(0, match - 36);
            const first = line.charCodeAt(start);
            if (start && first >= 0xdc00 && first <= 0xdfff) start--;
            const excerpt = prefix(line.slice(start), HIT_CHARS);
            const tagged = `${path}:${index + 1}: ${start ? "…" : ""}${excerpt}${start + excerpt.length < line.length ? "…" : ""}`;
            if (!result.add(tagged)) { stop = "Output cap."; break scan; }
            if (++hits >= limit) { stop = "Hit cap."; break scan; }
          }
        }
        work.check();
        const reasons = [
          state.limited ? "Directory scan incomplete." : "", stop,
          large ? `Over 128 KiB: ${large}.` : "",
          unreadable ? `Non-text or unavailable: ${unreadable}.` : "",
        ].filter(Boolean);
        const partial = reasons.length > 0;
        return result.output(fallback, partial,
          partial ? `Scanned ${scanned} text file(s). ${reasons.join(" ")} Narrow the directory or query. Missing hits are inconclusive.` : "");
      } catch (error) {
        return result.stopped(error, fallback);
      }
    },
  });
}
