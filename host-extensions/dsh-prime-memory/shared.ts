export const PLUGIN_ID = "dsh-prime-memory";
export const RPC = {
  list: "dsh_prime_memory.list",
  read: "dsh_prime_memory.read",
  mutate: "dsh_prime_memory.mutate",
  pipelineStatus: "dsh_prime_memory.pipeline_status",
  pipelineChange: "dsh_prime_memory.pipeline_change",
  pipelineCancel: "dsh_prime_memory.pipeline_cancel",
  pipelineCommit: "dsh_prime_memory.pipeline_commit",
} as const;

export const LAYERS = ["L0", "L1", "L2", "L3"] as const;
export type Layer = (typeof LAYERS)[number];
export const LAYER_LABEL: Record<Layer, string> = {
  L0: "原始片段",
  L1: "原子笔记",
  L2: "场景",
  L3: "原则",
};

// String limits are UTF-16 code units, independent of the on-disk UTF-8 budget.
export const LIMITS = {
  title: 120,
  body: 4_000,
  tags: 8,
  tag: 32,
  links: 12,
  query: 200,
  workspace: 4_096,
  records: 256,
  fileBytes: 1024 * 1024,
  page: 24,
  preview: 140,
  recallQuery: 4_000,
  recallNotes: 3,
  recallBytes: 2_048,
} as const;

export type Revision = string | null;
export type Draft = { layer: Layer; title: string; body: string; tags: string[]; links: string[] };
export type Note = Draft & { id: string; createdAt: string; updatedAt: string };
export type NoteRef = Pick<Note, "id" | "title" | "layer">;
export type Hit = NoteRef & Pick<Note, "tags" | "updatedAt"> & { preview: string };
export type LibraryPage = {
  workspaceKey: string;
  hits: Hit[];
  total: number;
  nextOffset: number | null;
  counts: Record<Layer, number>;
  revision: Revision;
  recallEnabled: boolean;
};
export type NoteView = {
  workspaceKey: string;
  note: Note;
  revision: Revision;
  outgoing: NoteRef[];
  incoming: NoteRef[];
  incomingTotal: number;
};
export type Change =
  | { action: "save"; id?: string; draft: Draft }
  | { action: "delete"; id: string }
  | { action: "recall"; enabled: boolean };
export type ChangeResult = { id?: string };
export type Reply<T> = { ok: true; data: T } | { ok: false; error: string };

const SECRET_PATTERNS = [
  /-----BEGIN[ A-Z0-9]*PRIVATE KEY(?: BLOCK)?-----/i,
  /\b(?:sk-[\w-]{12,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,}|glpat-[\w-]{12,}|xox[baprs]-[\w-]{12,}|(?:sk|rk)_live_[\w]{12,}|AIza[\w-]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b/,
  /\b(?:bearer|basic)\s+[\w.+/=-]{12,}/i,
  /\beyJ[\w-]{5,}\.eyJ[\w-]{5,}\.[\w-]{8,}/,
  /\b(?:[a-z0-9]{1,32}[_-]){0,4}(?:password|passwd|pwd|(?:api|access|secret|private)[_ -]?key|token|client[_ -]?secret|secret)\b["']?\s*[:=]\s*["'`]?[\w.+/=@!$%&*#?~-]{4,}/i,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i,
];

/** A conservative blocklist, not a credential scanner or a guarantee of redaction. */
export function hasObviousSecret(text: string): boolean {
  const normalized = text.normalize("NFKC");
  return SECRET_PATTERNS.some((pattern) => pattern.test(normalized));
}

export const MODE_LABEL = { chat: "日常", work: "工作", auto: "智能", off: "关闭" } as const;
export const MEMORY_MODES = ["chat", "work", "auto", "off"] as const;
export type MemoryMode = typeof MEMORY_MODES[number];
export type MemoryRoute = { provider: string; model: string };
export type PipelineView = {
  mode: MemoryMode;
  revision: Revision;
  route: MemoryRoute | null;
  recall: boolean;
  captured: number;
  pending: number;
  threshold: number;
  lookups: number;
  hits: number;
  injected: number;
  running: boolean;
  stage: string | null;
  lastSuccess: number | null;
  issue: string | null;
  families: { family: "chat" | "work"; records: number; scenes: number; profiles: number }[];
  providers: string[];
};
export type PipelineChange = { action: "mode"; mode: "off" } |
  { action: "mode"; mode: Exclude<MemoryMode, "off">; route: MemoryRoute } | { action: "recall"; enabled: boolean };
