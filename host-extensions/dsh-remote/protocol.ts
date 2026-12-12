export const RPC = {
  profiles: "dsh_remote.profiles",
  validateProfiles: "dsh_remote.validateProfiles",
  open: "dsh_remote.open",
  cancelOpen: "dsh_remote.cancelOpen",
  list: "dsh_remote.list",
  preview: "dsh_remote.preview",
  search: "dsh_remote.search",
  stopSearch: "dsh_remote.stopSearch",
  close: "dsh_remote.close",
} as const;

export const PREVIEW_BYTES = 64 * 1024;
export const DIRECTORY_ENTRIES = 400;
export const SEARCH_QUERY_LENGTH = 160;
export const SEARCH_BUDGET = { directories: 32, entries: 1000, files: 32, depth: 8, matches: 80 } as const;
export const SEARCH_IGNORED_DIRS = [".git", "node_modules", ".venv", "dist", "build"] as const;

export interface SearchOptions {
  query: string;
  mode: "name" | "files" | "directories" | "content";
  caseSensitive: boolean;
  skipCommon: boolean;
  fileName?: string;
}

export type SearchHit =
  | { path: string[]; kind: "directory" | "file" }
  | { path: string[]; kind: "line"; line: number; excerpt: string };

export type SearchLimit = "directories" | "entries" | "files" | "depth" | "matches" | "partial_directory" | "partial_file" | "time";

export interface SearchResult {
  hits: SearchHit[];
  directories: number;
  entries: number;
  files: number;
  skipped: number;
  limits: SearchLimit[];
  continuation?: string;
  remainingFiles?: number;
}

export interface ProfileSummary {
  id: string;
  destination: string;
  root: string;
}

export interface ProfileCatalog {
  profiles: ProfileSummary[];
  invalidConfiguration: boolean;
}

export type EntryKind = "directory" | "file" | "link" | "other";
export interface DirectoryEntry {
  name: string;
  kind: EntryKind;
}

export interface DirectoryView {
  path: string[];
  entries: DirectoryEntry[];
  limited: boolean;
  omitted: number;
}

export interface TextPreview {
  text: string;
  bytes: number;
  truncated: boolean;
}

export interface OpenWorkspace {
  access: string;
  profile: ProfileSummary;
  expiresAt: number;
}

export type RemoteError =
  | "invalid_request" | "unknown_profile" | "expired" | "busy" | "not_approved" | "changed"
  | "ssh_unavailable" | "host_key" | "authentication" | "sftp_unavailable" | "connection"
  | "cancelled" | "timeout" | "protocol" | "limit" | "outside_root" | "wrong_kind"
  | "not_found" | "permission" | "remote_error" | "not_text";

export type Reply<T> = { ok: true; value: T } | { ok: false; error: RemoteError };

export class RemoteFault extends Error {
  readonly code: RemoteError;

  constructor(code: RemoteError) {
    super(code);
    this.code = code;
  }
}
