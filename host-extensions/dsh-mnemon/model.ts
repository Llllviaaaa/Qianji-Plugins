// Shared wire types; the client does not import the filesystem store.
export const LIMITS = {
  id: 64,
  title: 120,
  bodyBytes: 4 * 1024,
  query: 160,
  entries: 64,
  revisions: 6,
  fileBytes: 4 * 1024 * 1024,
  pageSize: 20,
  maxPageSize: 30,
} as const;

export const RPC = {
  search: "dsh_mnemon.search",
  read: "dsh_mnemon.read",
  state: "dsh_mnemon.state",
  turnReceipts: "dsh_mnemon.turn_receipts",
  sessions: "dsh_mnemon.sessions",
  configure: "dsh_mnemon.configure",
  sourceSearch: "dsh_mnemon.source_search",
  sourceRead: "dsh_mnemon.source_read",
  save: "dsh_mnemon.save",
} as const;

export interface MemorySessionOption {
  id: string;
  updatedAt: string;
}
export type RpcResult<T> = { ok: true; data: T } | { ok: false; error: string };
export type EntryKind = "doc" | "fact";
export type StatusFilter = "active" | "archived" | "all";

export interface RevisionInfo {
  revision: number;
  updatedAt: string;
  archived: boolean;
}

export interface EntryRevision extends RevisionInfo {
  kind: EntryKind;
  title: string;
  body: string;
}

export interface EntrySummary extends RevisionInfo {
  id: string;
  kind: EntryKind;
  title: string;
}

export interface SearchHit extends EntrySummary {
  snippet: string;
}

export interface SearchPage {
  hits: SearchHit[];
  total: number;
  offset: number;
  limit: number;
}

export const RUNTIME_FILES = ["USER.md", "MEMORY.md"] as const;
export type RuntimeFile = typeof RUNTIME_FILES[number];
export type Source = "runtime" | "documents" | "spaces";
export type Strategy = "three-tier" | "general";
export type MemoryTarget = { source: "runtime"; file: RuntimeFile } | { source: "documents" } | { source: "spaces"; space: string };
export type MemoryRef = MemoryTarget & { id: string; revision: number; title: string };
export interface Settings {
  enabled: boolean;
  strategy: Strategy;
  sources: Record<Source, boolean>;
  spaces: string[];
  activeSpaces: string[];
  revision: number;
}
export interface Receipt {
  id: string;
  turn: number;
  strategy: Strategy;
  at: string;
  injected: MemoryRef[];
  read: MemoryRef[];
  written: MemoryRef[];
  unavailable: string[];
  model?: string;
}
export interface MemoryState {
  settings: Settings;
  receipts: Receipt[];
  lastSave?: MemoryRef;
}

export interface EntryView {
  id: string;
  snapshot: EntryRevision;
  history: RevisionInfo[];
}
