import { randomUUID } from "node:crypto";
import { RUNTIME_FILES, type EntrySummary, type MemoryRef, type MemoryTarget, type Settings, type Source, type Strategy } from "./model.ts";
import { checkedParams, MnemonError, projectKnowledge, workspaceKey } from "./store.ts";

type Scope = { dataDir: string; cwd: string };
type Reader = ReturnType<ReturnType<typeof projectKnowledge>["view"]>;
type SourceSnapshot = { key: string; target: MemoryTarget; reader: Reader };
type Projection = { ref: MemoryRef; text: string };
const metadata = (scope: Scope) => projectKnowledge(scope.dataDir, scope.cwd, "composition");
const STRATEGIES = ["three-tier", "general"] as const;
const SOURCES = ["runtime", "documents", "spaces"] as const satisfies readonly Source[];
const SETTINGS_ID = "configuration";
export const MAX_SPACES = 4;
export const MAX_RESULTS = 10;
export const SHARED_BYTES = 12 * 1024;
export const EVIDENCE_BYTES = 12 * 1024;
export const MAX_READ_CALLS = 20;
export const MAX_WRITE_CALLS = 8;

function invalid(message: string): never { throw new MnemonError(message); }

function names(value: unknown) {
  if (!Array.isArray(value) || value.length > MAX_SPACES || value.some((v) => !validSpace(v)) || new Set(value).size !== value.length) {
    return invalid(`Use up to ${MAX_SPACES} distinct memory space IDs (lowercase letters, digits and single hyphens).`);
  }
  return [...value] as string[];
}

function validSpace(value: unknown): value is string {
  return typeof value === "string" && value.length <= 40 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function config(input: unknown): Omit<Settings, "revision"> {
  const { enabled, strategy, sources, spaces, activeSpaces } = checkedParams(input, ["enabled", "strategy", "sources", "spaces", "activeSpaces"]);
  if (typeof enabled !== "boolean" || !STRATEGIES.includes(strategy as Strategy)) return invalid("Invalid memory strategy or opt-in value.");
  const sourceValues = checkedParams(sources, SOURCES);
  const flags = Object.fromEntries(SOURCES.map((source) => {
    const flag = sourceValues[source];
    if (typeof flag !== "boolean") return invalid("Choose which memory sources are enabled.");
    return [source, flag];
  })) as Settings["sources"];
  const all = names(spaces);
  const active = names(activeSpaces);
  if (active.some((name) => !all.includes(name))) return invalid("An active memory space must exist in this workspace.");
  return { enabled, strategy: strategy as Strategy, sources: flags, spaces: all, activeSpaces: active };
}

export function settings(scope: Scope): Settings {
  const head = metadata(scope).head(SETTINGS_ID);
  return head ? { ...config(JSON.parse(head.body)), revision: head.revision } : {
    enabled: false, strategy: "three-tier", sources: { runtime: true, documents: true, spaces: true },
    spaces: ["long-term"], activeSpaces: ["long-term"], revision: 0,
  };
}

export function setSettings(scope: Scope, next: Omit<Settings, "revision">, expectedRevision: unknown): Settings {
  const { revision } = metadata(scope).put({ id: SETTINGS_ID, title: "Composition settings", kind: "fact", body: JSON.stringify(next), expectedRevision });
  return { ...next, revision };
}

export function memoryTarget(input: unknown, configured: readonly string[]): MemoryTarget {
  const { source, file, space } = checkedParams(input, ["source", "file", "space"]);
  if (source === "documents" && space === undefined && file === undefined) return { source };
  if (source === "runtime" && space === undefined && RUNTIME_FILES.includes(file as never)) return { source, file: file as typeof RUNTIME_FILES[number] };
  if (source === "spaces" && file === undefined && validSpace(space) && configured.includes(space)) return { source, space };
  return invalid("Choose a valid memory destination in this workspace.");
}

export function targetId(target: MemoryTarget): string | undefined {
  return target.source === "runtime" ? (target.file === "USER.md" ? "user" : "memory") : undefined;
}

export function sourceKey(target: MemoryTarget): string {
  return target.source === "runtime" ? `runtime:${target.file}` : target.source === "spaces" ? `space:${target.space}` : "documents";
}

export function sourceStore(scope: Scope, target: MemoryTarget) {
  return projectKnowledge(scope.dataDir, scope.cwd, target.source === "runtime" ? "runtime" : target.source === "spaces" ? `space:${target.space}` : undefined);
}

export function entryRef(target: MemoryTarget, value: Pick<EntrySummary, "id" | "revision" | "title">): MemoryRef {
  return { ...target, id: value.id, revision: value.revision, title: value.title };
}

function snapshotSources(scope: Scope, selected: Settings) {
  const targets: MemoryTarget[] = [
    ...(selected.sources.runtime ? RUNTIME_FILES.map((file) => ({ source: "runtime" as const, file })) : []),
    ...(selected.sources.documents ? [{ source: "documents" as const }] : []),
    ...(selected.sources.spaces ? selected.activeSpaces.map((space) => ({ source: "spaces" as const, space })) : []),
  ];
  const sources: SourceSnapshot[] = [];
  const unavailable: string[] = [];
  // USER.md and MEMORY.md share the same underlying commit and are snapped once.
  let runtime: Reader | undefined;
  for (const target of targets) {
    const key = sourceKey(target);
    try {
      const reader = target.source === "runtime" ? (runtime ??= sourceStore(scope, target).view()) : sourceStore(scope, target).view();
      sources.push(Object.freeze({ key, target: Object.freeze(target), reader }));
    } catch { unavailable.push(key); }
  }
  return { sources, unavailable };
}

export function compose(scope: Scope, selected: Settings, turn: number) {
  if (!selected.enabled) return undefined;
  const { sources, unavailable } = snapshotSources(scope, selected);
  const candidates: Projection[] = [];
  for (const { target, reader } of sources) {
    if (target.source === "runtime") {
      const id = targetId(target)!;
      if (!reader.search({ query: id }).hits.some((hit) => hit.id === id)) continue;
      const { snapshot: { body, revision, title } } = reader.read({ id });
      candidates.push({ ref: entryRef(target, { id, revision, title }), text: body });
    } else if (selected.strategy === "general") {
      for (const hit of reader.search({ limit: 2 }).hits) candidates.push({ ref: entryRef(target, hit), text: hit.snippet });
    }
  }
  const projections: Readonly<MemoryRef>[] = [];
  const lines: string[] = [];
  // General's runtime text and archive/space excerpts share a budget with routed evidence.
  for (const { ref, text } of candidates) {
    const line = JSON.stringify({ source: sourceKey(ref), id: ref.id, revision: ref.revision, title: ref.title, text });
    const bytes = Buffer.byteLength(line) + 1;
    const cap = selected.strategy === "general" ? SHARED_BYTES / 2 : 9 * 1024;
    let segment = line;
    if (bytes + Buffer.byteLength(lines.join("\n")) > cap) {
      // Preserve valid JSON and avoid splitting surrogate pairs.
      segment = JSON.stringify({ source: sourceKey(ref), id: ref.id, revision: ref.revision, title: ref.title, text: [...text].slice(0, 480).join(""), clipped: true });
      if (Buffer.byteLength(segment) + 1 + Buffer.byteLength(lines.join("\n")) > cap) continue;
    }
    lines.push(segment);
    projections.push(Object.freeze(ref));
  }
  const projection = lines.join("\n");
  return Object.freeze({ id: randomUUID(), turn, key: workspaceKey(scope.cwd), strategy: selected.strategy,
    sources: Object.freeze(sources), unavailable: Object.freeze(unavailable), projections: Object.freeze(projections), projection,
    tools: Object.freeze(sources.flatMap(({ target }) => target.source === "documents" ? DOC_TOOLS : target.source === "runtime" ? RUNTIME_TOOLS : SPACE_TOOLS)),
    evidenceBytes: selected.strategy === "general" ? SHARED_BYTES - Buffer.byteLength(projection) : EVIDENCE_BYTES,
  });
}

export type View = NonNullable<ReturnType<typeof compose>>;
export const DOC_TOOLS = ["dsh_mnemon_search", "dsh_mnemon_read", "dsh_mnemon_put", "dsh_mnemon_set_archived"] as const;
export const RUNTIME_TOOLS = ["dsh_mnemon_runtime_read", "dsh_mnemon_runtime_put"] as const;
export const SPACE_TOOLS = ["dsh_mnemon_space_search", "dsh_mnemon_space_read", "dsh_mnemon_space_put"] as const;
export const MNEMON_TOOLS = new Set<string>([...DOC_TOOLS, ...RUNTIME_TOOLS, ...SPACE_TOOLS]);
