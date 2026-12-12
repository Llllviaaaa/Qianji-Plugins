import { LAYERS, LIMITS, hasObviousSecret, type Change, type Draft, type Hit, type Layer, type Note, type NoteRef, type Revision } from "./shared.ts";

export class MemoryError extends Error {}

export function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) ||
      Object.keys(value).some((key) => !keys.includes(key))) {
    throw new MemoryError("记忆请求或记录中包含无法识别的字段。");
  }
  return value as Record<string, unknown>;
}

function boundedText(value: unknown, field: string, max: number): string {
  if (typeof value !== "string" || value.length > max || /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u.test(value)) {
    throw new MemoryError(`${field}必须为不含控制字符的文本，最多 ${max} 个字符。`);
  }
  return value.trim();
}

function noteText(value: unknown, field: string, max: number, multiline = false): string {
  const text = boundedText(value, field, max);
  if (!text || (!multiline && /[\r\n\t]/u.test(text))) {
    throw new MemoryError(`${field}不能为空${multiline ? "。" : "，且只能填写一行。"}`);
  }
  if (hasObviousSecret(text)) {
    throw new MemoryError("笔记中可能包含密码或密钥，请移除后再保存。");
  }
  return text;
}

function distinct<T>(values: unknown, field: string, limit: number, parse: (value: unknown) => T): T[] {
  if (!Array.isArray(values) || values.length > limit) {
    throw new MemoryError(`${field}必须是列表，最多包含 ${limit} 项。`);
  }
  return [...new Set(Array.from(values, parse))];
}

export const UUID = "^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$";
const uuid = new RegExp(UUID, "u");

export function id(value: unknown): string {
  if (typeof value !== "string" || value.length !== 36 || !uuid.test(value)) {
    throw new MemoryError("笔记编号或记忆库版本无效。");
  }
  return value;
}

export function revision(value: unknown): Revision {
  return value === null ? null : id(value);
}

export function layer(value: unknown): Layer {
  if (!LAYERS.some((option) => option === value)) {
    throw new MemoryError("请选择 L0 至 L3 中的一个层级。");
  }
  return value as Layer;
}

const DRAFT_FIELDS = ["layer", "title", "body", "tags", "links"] as const;

function parseDraft(fields: Record<string, unknown>): Draft {
  return {
    layer: layer(fields.layer),
    title: noteText(fields.title, "标题", LIMITS.title),
    body: noteText(fields.body, "笔记正文", LIMITS.body, true),
    tags: distinct(fields.tags, "标签", LIMITS.tags, (value) => noteText(value, "标签", LIMITS.tag)),
    links: distinct(fields.links, "关联笔记", LIMITS.links, id),
  };
}

export function parseChange(value: unknown): Change {
  const fields = object(value, ["action", "id", "draft", "enabled"]);
  switch (fields.action) {
    case "save": {
      object(value, ["action", "id", "draft"]);
      const draft = parseDraft(object(fields.draft, DRAFT_FIELDS));
      return { action: "save", id: fields.id === undefined ? undefined : id(fields.id), draft };
    }
    case "delete":
      object(value, ["action", "id"]);
      return { action: "delete", id: id(fields.id) };
    case "recall":
      object(value, ["action", "enabled"]);
      if (typeof fields.enabled === "boolean") return { action: "recall", enabled: fields.enabled };
  }
  throw new MemoryError("记忆修改请求无效。");
}

function timestamp(value: unknown): string {
  if (typeof value !== "string" || value.length !== 24 || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString() !== value) {
    throw new MemoryError("笔记时间无效。");
  }
  return value;
}

export function parseNote(value: unknown): Note {
  const fields = object(value, [...DRAFT_FIELDS, "id", "createdAt", "updatedAt"]);
  const note = { ...parseDraft(fields), id: id(fields.id), createdAt: timestamp(fields.createdAt), updatedAt: timestamp(fields.updatedAt) };
  const { tags, links } = fields;
  // Stored data must already be canonical; don't normalize a damaged record on write.
  if (note.title !== fields.title || note.body !== fields.body || !Array.isArray(tags) ||
      note.tags.length !== tags.length || note.tags.some((tag, i) => tag !== tags[i]) ||
      !Array.isArray(links) || note.links.length !== links.length) {
    throw new MemoryError("已保存的笔记包含无效字段。");
  }
  return note;
}

export interface Search { query: string; layer?: Layer; limit: number; offset: number }

function integer(value: unknown, field: string, min: number, max: number, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new MemoryError(`${field}必须是 ${min} 至 ${max} 之间的整数。`);
  }
  return value;
}

export function parseSearch(fields: Record<string, unknown>, allowBrowse: boolean): Search {
  const query = fields.query === undefined ? "" : boundedText(fields.query, "搜索词", LIMITS.query);
  if (!allowBrowse && !/\p{L}|\p{N}/u.test(query)) throw new MemoryError("请输入要搜索的文字或数字。");
  return {
    query,
    layer: fields.layer === undefined ? undefined : layer(fields.layer),
    limit: integer(fields.limit, "结果数量上限", 1, LIMITS.page, LIMITS.page),
    offset: integer(fields.offset, "起始位置", 0, LIMITS.records, 0),
  };
}

export const noteRef = ({ id, layer, title }: Note): NoteRef => ({ id, layer, title });
const fold = (text: string) => text.normalize("NFKC").toLowerCase();

export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  // Do not clip in the middle of a surrogate pair.
  return `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/u, "")}…`;
}

export function hit(note: Note): Hit {
  return { ...noteRef(note), tags: note.tags, updatedAt: note.updatedAt, preview: clip(note.body.replace(/\s+/gu, " "), LIMITS.preview) };
}

const words = (normalized: string) => normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;
const CJK_START = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const STOP = new Set("the and for with what where when which why how who can could would should will have has had this that these those from not about you your are was were our out into than then there them they some just tell show help please use let all does did".split(" "));

const HAN = /\p{Script=Han}/u;
const COMMON_HAN = new Set("项目 问题 时间 使用 怎么 哪些 需要 处理 帮助 一下 今天 请问 相关 进行 是否 情况 可以 要求 如何 这个 什么 管理 工作 方式 注意 流程 操作 规定".split(" "));

export function recallTerms(text: string): string[] {
  const chinese = HAN.test(text);
  const tokens = new Set<string>();
  for (const word of words(fold(text))) {
    for (const part of word.match(CJK) ?? []) {
      if (CJK_START.test(part)) {
        const chars = [...part];
        for (let i = 1; i < chars.length && (chinese || tokens.size < 32); i++) {
          const term = chars[i - 1] + chars[i];
          if (!COMMON_HAN.has(term)) tokens.add(term);
        }
      } else if (part.length >= 3 && !STOP.has(part) && /\p{L}/u.test(part)) {
        tokens.add(part);
      }
      if (!chinese && tokens.size >= 32) return [...tokens];
    }
  }
  const all = [...tokens];
  if (all.length <= 32) return all;
  // Preserve English identifiers in mixed-language requests; sample the remainder at both ends.
  const identifiers = all.filter((term) => !HAN.test(term)).slice(0, 32);
  const pairs = all.filter((term) => HAN.test(term));
  const room = 32 - identifiers.length;
  return [...identifiers, ...pairs.slice(0, Math.ceil(room / 2)), ...pairs.slice(pairs.length - Math.floor(room / 2))];
}

function matcher(fields: readonly string[], wholeWords: boolean): (term: string) => boolean {
  const normalized = fields.map(fold);
  const tokens = wholeWords ? new Set(normalized.flatMap((field) => words(field).flatMap((word) => word.match(CJK) ?? []))) : undefined;
  return (term) => tokens && !CJK_START.test(term) ? tokens.has(term) : normalized.some((field) => field.includes(term));
}

export function rank(notes: readonly Note[], terms: readonly string[], options: { all: boolean; layer?: Layer; wholeWords?: boolean }): Note[] {
  const scored: { note: Note; score: number }[] = [];
  for (const note of notes) {
    if (options.layer !== undefined && note.layer !== options.layer) continue;
    if (!terms.length) { scored.push({ note, score: 0 }); continue; }
    const titleOrTag = matcher([note.title, ...note.tags], options.wholeWords === true);
    const body = matcher([note.body], options.wholeWords === true);
    let score = 0;
    let matched = 0;
    for (const term of terms) {
      const weight = titleOrTag(term) ? 3 : body(term) ? 1 : 0;
      if (weight) { score += weight; matched++; }
      else if (options.all) break;
    }
    if (matched > 0 && (!options.all || matched === terms.length)) scored.push({ note, score });
  }
  return scored.sort((a, b) => b.score - a.score || b.note.updatedAt.localeCompare(a.note.updatedAt) ||
    a.note.id.localeCompare(b.note.id)).map(({ note }) => note);
}

/** Passive recall only. Keep literal library searches and non-Han whole-word matching unchanged. */
export function rankRecall(notes: readonly Note[], terms: readonly string[], query: string): Note[] {
  if (!terms.length) return [];
  if (!terms.some((term) => HAN.test(term))) return rank(notes, terms, { all: false, wholeWords: true });
  const candidates = notes.map((note) => ({
    note, title: matcher([note.title, ...note.tags], true), body: matcher([note.body], true),
    score: 0, strong: false, pairs: 0, identifier: false,
  }));
  const exact = words(fold(query)).join("");
  for (const term of terms) {
    const hits = candidates.filter((item) => item.title(term) || item.body(term));
    const han = HAN.test(term);
    const common = han && hits.length >= 3 && hits.length * 2 >= notes.length;
    const weight = han ? 1 + Math.log((notes.length + 1) / (hits.length + 1)) : 1;
    for (const item of hits) {
      const title = item.title(term);
      if (!title && common) continue;
      item.score += weight * (title ? 3 : 1);
      if (!han) item.identifier = true;
      if ((title && !common) || (hits.length === 1 && term === exact)) item.strong = true;
      item.pairs++;
    }
  }
  const ranked = candidates.filter((item) => item.strong || item.identifier || item.pairs >= 2)
    .sort((a, b) => b.score - a.score || b.note.updatedAt.localeCompare(a.note.updatedAt) || a.note.id.localeCompare(b.note.id));
  const floor = (ranked[0]?.score ?? 0) * 0.6;
  return ranked.filter((item) => item.identifier || item.score >= floor).map((item) => item.note);
}

export function search(notes: readonly Note[], options: Search): Note[] {
  const terms = [...new Set(words(fold(options.query)))];
  return options.query && terms.length === 0 ? [] : rank(notes, terms, { all: true, layer: options.layer });
}
