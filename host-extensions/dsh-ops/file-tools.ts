import { textOutput, type ToolDefinition } from "@qianji/tools";
import { LIMITS, Stopped, Work, readText, relativeLabel, relativeParts, walk, workspaceFile, workspaceRoot, type FilePolicy } from "./workspace.ts";

export const GROUP = "ops-files";
const FILE_TOOL = {
  readOnly: true,
  deferred: true,
  group: GROUP,
  groupDescription: "Find, literal search, line reads and chained file lookups in a bounded workspace.",
  timeoutMs: LIMITS.timeMs + 1_000,
} as const;
export const FIND = "ops_find";
export const READ = "ops_read";
export const MAX_PATHS = 40;
export const MAX_READ_LINES = 200;
export const READ_BYTES = 8 * 1024;
export const MAX_FILE_RESULTS = 20 * 1024;

export function json(value: unknown, error = false) {
  return textOutput(JSON.stringify(value), error || undefined);
}

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

export function only(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

export function numberBetween(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

function failure(error: unknown) {
  return json({ error: error instanceof Stopped ? error.cancelled ? "Cancelled." : "Time limit reached." : "Workspace inspection failed." }, true);
}

// Match against slash-separated workspace paths. '*' does not cross a slash;
// a segment consisting of '**' spans zero or more directories. No RegExp or shell expansion.
function segmentMatches(pattern: string, name: string): boolean {
  let p = 0, n = 0, star = -1, retry = 0;
  while (n < name.length) {
    if (pattern[p] === "*") { star = p++; retry = n; }
    else if (pattern[p] === "?" || pattern[p] === name[n]) { p++; n++; }
    else if (star !== -1) { p = star + 1; n = ++retry; }
    else return false;
  }
  while (pattern[p] === "*") p++;
  return p === pattern.length;
}

function globParts(glob: unknown): string[] | undefined {
  if (typeof glob !== "string" || !glob.length || glob.length > 128 || /[\\:\[\]{}\x00-\x1f\x7f]/.test(glob)) return;
  const parts = glob.split("/");
  if (parts.length <= LIMITS.depth && parts.every((part) => part && part !== "." && part !== "..")) return parts;
}

function globMatches(pattern: readonly string[], path: string): boolean {
  const names = path.split("/");
  let row = Array<boolean>(names.length + 1).fill(false);
  row[0] = true;
  for (const segment of pattern) {
    const next = Array<boolean>(names.length + 1).fill(false);
    next[0] = segment === "**" && row[0];
    for (let i = 1; i <= names.length; i++) {
      next[i] = segment === "**" ? row[i] || next[i - 1] : row[i - 1] && segmentMatches(segment, names[i - 1]);
    }
    row = next;
  }
  return row[names.length];
}

export function validFind(args: Record<string, unknown>): boolean {
  return only(args, ["pattern", "limit"]) && globParts(args.pattern) !== undefined &&
    (args.limit === undefined || numberBetween(args.limit, 1, MAX_PATHS));
}

export function validRead(args: Record<string, unknown>): boolean {
  return only(args, ["path", "startLine", "lineCount"]) && relativeParts(args.path) !== undefined &&
    (args.startLine === undefined || numberBetween(args.startLine, 1, LIMITS.fileBytes)) &&
    (args.lineCount === undefined || numberBetween(args.lineCount, 1, MAX_READ_LINES));
}

export const findTool = (permit: FilePolicy): ToolDefinition => ({
  ...FILE_TOOL,
  name: FIND,
  description: "Find eligible workspace file paths using a case-sensitive slash glob (e.g. **/*.ts) with *, ? and **. Returns JSON {paths,limited}.",
  parameters: {
    type: "object", additionalProperties: false, required: ["pattern"],
    properties: { pattern: { type: "string", minLength: 1, maxLength: 128 }, limit: { type: "integer", minimum: 1, maximum: MAX_PATHS, default: 20 } },
  },
  async execute(args, env) {
    if (!validFind(args)) return json({ error: "Expected a relative slash glob and an optional limit of 1–40." }, true);
    const pattern = globParts(args.pattern)!;
    const limit = (args.limit as number | undefined) ?? 20;
    const paths: string[] = [];
    const state = { entries: 0, limited: false };
    const work = new Work(env, 0, permit);
    try {
      const root = await workspaceRoot(env.cwd, work);
      if (!root?.fs.directory) return json({ error: "Bounded workspace discovery is unavailable." }, true);
      let size = 0;
      for await (const [, path] of walk(root, work, state)) {
        if (!globMatches(pattern, path)) continue;
        size += Buffer.byteLength(JSON.stringify(path)) + 1;
        if (paths.length >= limit || size > MAX_FILE_RESULTS - 64) { state.limited = true; break; }
        paths.push(path);
      }
      work.check();
    } catch (error) {
      if (!(error instanceof Stopped) || error.cancelled) return failure(error);
      state.limited = true;
    }
    return json({ paths: paths.sort(), limited: state.limited });
  },
});

const unavailable = () => json({ error: "File is private, unsupported, non-text, too large or unavailable." }, true);

export const readTool = (permit: FilePolicy): ToolDefinition => ({
  ...FILE_TOOL,
  name: READ,
  description: "Read a 1-based UTF-8 line range from an eligible workspace file. Returns JSON {path,startLine,endLine,totalLines,text,truncated}; max file 128 KiB.",
  parameters: {
    type: "object", additionalProperties: false, required: ["path"],
    properties: {
      path: { type: "string", maxLength: LIMITS.pathChars },
      startLine: { type: "integer", minimum: 1, maximum: LIMITS.fileBytes, default: 1 },
      lineCount: { type: "integer", minimum: 1, maximum: MAX_READ_LINES, default: 80 },
    },
  },
  async execute(args, env) {
    if (!validRead(args)) return json({ error: "Expected an eligible relative path and valid line range." }, true);
    const work = new Work(env, LIMITS.fileBytes, permit);
    try {
      const root = await workspaceRoot(env.cwd, work);
      const entry = root && await workspaceFile(root, relativeParts(args.path)!, work);
      const file = entry && await readText(entry, LIMITS.fileBytes, work, true);
      if (!root || !entry || !file) return unavailable();
      const lines = file.text ? file.text.split(/\r\n|\r|\n/) : [];
      if (lines.length && lines.at(-1) === "") lines.pop();
      const startLine = (args.startLine as number | undefined) ?? 1;
      const lineCount = (args.lineCount as number | undefined) ?? 80;
      const selected: string[] = [];
      let bytes = 0;
      let truncated = false;
      for (const line of lines.slice(startLine - 1, startLine - 1 + lineCount)) {
        const cost = Buffer.byteLength(line) + (selected.length ? 1 : 0);
        if (bytes + cost > READ_BYTES) { truncated = true; break; }
        bytes += cost;
        selected.push(line);
      }
      // Include a bounded prefix when even the first requested line will not fit.
      let text = selected.join("\n");
      if (truncated && !selected.length) {
        for (const char of lines[startLine - 1]) {
          bytes += Buffer.byteLength(char);
          if (bytes > READ_BYTES) break;
          text += char;
        }
      }
      work.check();
      const endLine = startLine + Math.max(selected.length, text ? 1 : 0) - 1;
      return json({ path: relativeLabel(root, entry), startLine, endLine, totalLines: lines.length, text, truncated });
    } catch (error) {
      return failure(error);
    }
  },
});

export const batchMetadata = FILE_TOOL;
