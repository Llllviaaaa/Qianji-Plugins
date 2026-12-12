import { randomUUID } from "node:crypto";
import { id, object } from "./model.ts";
import { FAMILIES, ROUTE_ID, SESSION_ID, CAPTURE_MAX, sanitized, type Capture, type Family, type Mode, type Route } from "./pipeline-model.ts";

export type Document = { title: string; body: string };
export type Atom = Document & { id: string; session: string; sources: number[]; index: number };
export type Bucket = { epoch: number; count: number; integrated: number; distilled: number; atoms: Atom[]; scenes: Document[]; profile: Document | null };
export type SessionMemory = { mode: Mode; recall: boolean; route: Route; from: number; cursor: number; captured: Capture[]; batches: number; generation: string };
export type State = { version: 1; key: string; sessions: Record<string, SessionMemory>; buckets: Record<Family, Bucket> };
export const MAX_SESSIONS = 64;
export const MAX_CAPTURED = 40;
export const MAX_ATOMS = 64;
export const BATCH = 6;
export const MAX_SCENES = 4;
export const blankBucket = (): Bucket => ({ epoch: 0, count: 0, integrated: 0, distilled: 0, atoms: [], scenes: [], profile: null });
export const blankState = (key: string): State => ({ version: 1, key, sessions: Object.create(null), buckets: { chat: blankBucket(), work: blankBucket() } });
export const allowed = (mode: Mode): readonly Family[] => mode === "auto" ? FAMILIES : mode === "off" ? [] : [mode];
export const integer = (n: unknown, min = 0): number => {
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < min) throw new Error("Invalid numeric field");
  return n;
};
export const string = (value: unknown, pattern: RegExp): string => {
  if (typeof value !== "string" || !pattern.test(value)) throw new Error("Invalid identifier");
  return value;
};
export function route(value: unknown): Route {
  const { provider, model } = object(value, ["provider", "model"]);
  return { provider: string(provider, ROUTE_ID), model: string(model, ROUTE_ID) };
}
export function mode(value: unknown): Mode {
  if (value !== "off" && value !== "work" && value !== "chat" && value !== "auto") throw new Error("Invalid mode");
  return value;
}
export function list<T>(value: unknown, max: number, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > max) throw new Error("Invalid list");
  return value.map(parse);
}
export function doc(value: unknown, max = 900, strict = false): Document {
  const { title, body } = object(value, ["title", "body"]);
  if (typeof title !== "string" || typeof body !== "string" || title.length > 120 || body.length > max) throw new Error("Invalid document");
  const clean = { title: sanitized(title, 120), body: sanitized(body, max) };
  if (!clean.title || !clean.body || (strict && (title !== clean.title || body !== clean.body))) throw new Error("Unsafe or invalid document");
  return clean;
}
function sources(value: unknown): number[] {
  const result = list(value, BATCH, (item) => integer(item, 1));
  if (!result.length || new Set(result).size !== result.length) throw new Error("Invalid sources");
  return result;
}
export function extract(value: unknown, familyModes: readonly Family[], batch: readonly Capture[], session: string): Array<{ family: Family; atom: Omit<Atom, "index"> }> {
  const seqs = new Set(batch.map(({ seq }) => seq));
  return list(object(value, ["items"]).items, 8, (item) => {
    const { title, body, family, sources: raw } = object(item, ["title", "body", "family", "sources"]);
    if ((family !== "work" && family !== "chat") || !familyModes.includes(family)) throw new Error("Unexpected family");
    const cited = sources(raw);
    if (cited.some((seq) => !seqs.has(seq))) throw new Error("Unknown source");
    return { family, atom: { ...doc({ title, body }, 700), id: randomUUID(), session, sources: cited } };
  });
}

function decodeBucket(value: unknown): Bucket {
  const { epoch, count, integrated, distilled, atoms, scenes, profile } = object(value, ["epoch", "count", "integrated", "distilled", "atoms", "scenes", "profile"]);
  const result: Bucket = { epoch: integer(epoch), count: integer(count), integrated: integer(integrated), distilled: integer(distilled),
    atoms: list(atoms, MAX_ATOMS, (atom): Atom => {
      const { id: atomId, title, body, session, sources: src, index } = object(atom, ["id", "title", "body", "session", "sources", "index"]);
      return { ...doc({ title, body }, 700, true), id: id(atomId), session: string(session, SESSION_ID), sources: sources(src), index: integer(index, 1) };
    }), scenes: list(scenes, MAX_SCENES, (item) => doc(item, 900, true)), profile: profile === null ? null : doc(profile, 900, true) };
  if (result.distilled > result.integrated || result.integrated > result.count ||
      result.atoms.some((atom, i, array) => atom.index > result.count || (i > 0 && array[i - 1].index >= atom.index))) throw new Error("Invalid pipeline watermarks");
  return result;
}
export function decodeState(value: unknown, key: string): State {
  const fields = object(value, ["version", "key", "sessions", "buckets"]);
  if (fields.version !== 1 || fields.key !== key || typeof fields.sessions !== "object" || !fields.sessions || Array.isArray(fields.sessions)) throw new Error("Invalid snapshot");
  const result = blankState(key);
  const buckets = object(fields.buckets, FAMILIES);
  for (const family of FAMILIES) result.buckets[family] = decodeBucket(buckets[family]);
  const all = Object.entries(fields.sessions);
  if (all.length > MAX_SESSIONS) throw new Error("Too many sessions");
  for (const [sessionId, value] of all) {
    const entry = object(value, ["mode", "recall", "route", "from", "cursor", "captured", "batches", "generation"]);
    const from = integer(entry.from), cursor = integer(entry.cursor);
    if (typeof entry.recall !== "boolean" || cursor < from) throw new Error("Invalid session state");
    const captured = list(entry.captured, MAX_CAPTURED, (value): Capture => {
      const { seq, role, text } = object(value, ["seq", "role", "text"]);
      if ((role !== "user" && role !== "assistant") || typeof text !== "string" || !text || sanitized(text, CAPTURE_MAX) !== text) throw new Error("Invalid captured message");
      return { seq: integer(seq, 1), role, text };
    });
    if (captured.some(({ seq }, i) => seq <= from || (i > 0 && captured[i - 1].seq >= seq))) throw new Error("Invalid capture sequence");
    result.sessions[string(sessionId, SESSION_ID)] = { from, cursor, captured, mode: mode(entry.mode), recall: entry.recall, route: route(entry.route), generation: id(entry.generation), batches: integer(entry.batches) };
  }
  return result;
}
