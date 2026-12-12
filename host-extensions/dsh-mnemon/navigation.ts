import type { MemoryRef } from "./model.ts";

// Public SDK session identity only. Session filenames are opaque identifiers,
// never parsed into IDs, opened as paths, or sent to the Host by this module.
export interface MemoryScope {
  sessionId: string;
  sessionFile: string | null;
  cwd: string;
}
type Selection = { sessionId: string | null; sessionFile: string | null; cwd: string };
type Slot = { sessionFile: string | null; cwd: string };
export type Intent = { id: number; scope: MemoryScope; to: "receipts" | "entry"; entry?: MemoryRef; timestamp?: number };

export function scopeFromSlot(slot: Slot, selected: Selection): MemoryScope | undefined {
  if (!selected.sessionId || !selected.sessionFile || !selected.cwd ||
      slot.sessionFile !== selected.sessionFile || slot.cwd !== selected.cwd) return undefined;
  return { sessionId: selected.sessionId, sessionFile: selected.sessionFile, cwd: selected.cwd };
}

export function canKeepIntent(scope: MemoryScope, selected: Selection, pageSlot: Slot, workspaceCwd: string) {
  // A plugin page can temporarily have no active conversation. An explicit
  // handoff survives that gap, never another selected session or workspace.
  return (!selected.sessionId || selected.sessionId === scope.sessionId)
    && (!selected.sessionFile || selected.sessionFile === scope.sessionFile)
    && (!selected.cwd || selected.cwd === scope.cwd)
    && (!workspaceCwd || workspaceCwd === scope.cwd)
    && (!pageSlot.sessionFile || pageSlot.sessionFile === scope.sessionFile)
    && (!pageSlot.cwd || pageSlot.cwd === scope.cwd);
}

export function pageScope(slot: Slot, selected: Selection, workspaceCwd: string): MemoryScope | undefined {
  if ((slot.sessionFile && slot.sessionFile !== selected.sessionFile) || (slot.cwd && slot.cwd !== selected.cwd)
    || (workspaceCwd && workspaceCwd !== selected.cwd)) return undefined;
  if (!selected.sessionId || !selected.sessionFile || !selected.cwd) return undefined;
  return { sessionId: selected.sessionId, sessionFile: selected.sessionFile, cwd: selected.cwd };
}

export function directoryWorkspace(slot: Slot, workspaceCwd: string) {
  // Use only the public selected workspace and the page's own workspace context.
  if (slot.cwd && workspaceCwd && slot.cwd !== workspaceCwd) return undefined;
  return slot.cwd || workspaceCwd || undefined;
}

export function canKeepPicked(scope: MemoryScope, selected: Selection, cwd: string | undefined, initialActiveId: string | null) {
  return scope.cwd === cwd && (!selected.sessionId || selected.sessionId === initialActiveId);
}

export function scopeArgs(scope: MemoryScope) {
  return { sessionId: scope.sessionId, scopeCwd: scope.cwd };
}

export function sameWorkspaceStamp(stored: string, expected: unknown, windows: boolean) {
  if (typeof expected !== "string" || !expected || !stored) return false;
  // Lexical check only: the optional assertion can't cause I/O on input paths.
  const stamp = (value: string) => windows ? value.replace(/\//g, "\\").replace(/\\+$/u, "").toLowerCase() : value.replace(/\/+$/u, "") || "/";
  return stamp(stored) === stamp(expected);
}

// Keep the draft within the wire limit without splitting a Unicode code point.
export function replyExcerpt(content: string, limit: number) {
  const original = content.trim();
  const encoder = new TextEncoder();
  let text = "";
  let bytes = 0;
  for (const char of original) {
    bytes += encoder.encode(char).length;
    if (bytes > limit) break;
    text += char;
  }
  return { text, truncated: text.length < original.length };
}
