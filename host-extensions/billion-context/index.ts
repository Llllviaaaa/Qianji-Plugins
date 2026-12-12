import { randomUUID } from "node:crypto";
import type { Context } from "@deepseek-ai/cordis";
import type { Message } from "@qianji/llm";
import { redactSensitiveText } from "@qianji/protocol";
import { currentBranch, type Session } from "@qianji/session";
import { textOutput } from "@qianji/tools";
import { findBlock, MAX_BATCH, MAX_RULE_CHARS, MAX_RULES, messageRefs, parseFoldInput, ruleHistory, RULES_NS, type RuleAction } from "./acp.ts";
import { bounded, normalizeConfig, type PluginConfig } from "./config.ts";
import {
  activeFolds, estimateMessages, historicTurns, history, inspectRange, MAX_FOLDS,
  MAX_HISTORY, MAX_SUMMARY, NAMESPACE, overlaps, replacement, rewriteMessages,
  searchHistory, visibleText, type Fold, type FoldAction, type FoldStatus,
} from "./fold.ts";
import { cacheReport, estimateInput, MAX_ATTEMPTS, observeAttempt, sumParts, type Attempt } from "./usage.ts";

export type { PluginConfig } from "./config.ts";
type Lifecycle = { seq: number; at: string; action: string; block?: string; savings?: number; };
export interface Snapshot extends FoldStatus {
  refs: Record<number, string>;
  lifecycle: Lifecycle[];
  attempts: Attempt[];
  captureAttempts: boolean;
}

export const name = "billion-context";
export const inject = ["tools", "rpc", "sessions", "systemPrompt", "llm", "agents", "commands", "ui"];

function sessionId(value: unknown): string | undefined {
  if (typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value)) return value;
}
const clean = (value: unknown, limit: number) => typeof value === "string" && value.length <= limit
  ? redactSensitiveText(value.replace(/<(?:think|thinking)\b[^>]*>[\s\S]*?(?:<\/(?:think|thinking)>|$)/gi, "")).trim().slice(0, limit) : "";
const blockLabel = (span: Fold) => span.blockId ?? span.id;
const PHASE = { applied: "已折叠", retired: "已退驻", restored: "已解压", stale: "已失效" } as const;
const historyTools = { deferred: true, group: "acp-history", groupDescription: "管理历史摘要、规则、缓存与检索" } as const;
const noSession = () => textOutput("没有活动会话。", true);
const string = { type: "string", maxLength: 39 } as const;
const bool = { type: "boolean" } as const;
const summarySchema = { type: "string", maxLength: MAX_SUMMARY } as const;

function formatStatus(data: Snapshot, scope?: unknown) {
  const row = data.attempts.at(-1);
  const u = row?.usage;
  return [
    `ACP · 当前会话局部历史估算（计入工具、思考的文本长度，不含图片、工具定义、系统提示和服务商开销）：${data.estimatedBefore} → ${data.estimatedAfter} token。`,
    row ? `最近发送估算（千机请求）：${row.before} → ${sumParts(row.sent)} token；${row.folded} 段折叠。` : "尚无最近发送样本。",
    u ? `服务适配器最近报告：输入 ${u.inputTokens ?? "–"} / 缓存读 ${u.cacheReadTokens ?? "–"} / 缓存写 ${u.cacheWriteTokens ?? "–"} / 输出 ${u.outputTokens ?? "–"} token（– 为未报告）。` : "最近尝试暂无适配器用量报告。",
    ...(scope === "uncompressed" ? [] : data.spans.slice(-16)).map((item) => `${item.blockId ?? item.id} #${item.start}–${item.end} ${item.coveredByCompaction ? "原生压缩已覆盖，无法解压" : PHASE[item.phase]}：${item.title}`),
    ...(scope === "compressed" ? [] : data.ranges.filter((item) => item.foldable).slice(-20)).map((item) => {
      const start = data.refs[item.start], end = data.refs[item.end];
      return `可折叠早期回合：#${item.start}–${item.end}${start && end ? `（${start}–${end}）` : ""} · 约 ${item.tokens} token`;
    }),
  ].join("\n");
}

export function apply(ctx: Context, config: PluginConfig = {}): void {
  const { autoHintTokens: hintAt, maxSpanChars: maxChars, captureAttempts } = normalizeConfig(config);
  const branchCache = new WeakMap<Session, {
    seq: number;
    entries: ReturnType<typeof history>;
    rules: ReturnType<typeof ruleHistory>;
    events: ReturnType<typeof currentBranch>;
    isBoundary: (message?: Message) => boolean;
  }>();
  const estimates = new WeakMap<Session, { seq: number; tokens: number }>();
  const attempts = new WeakMap<Session, Attempt[]>();
  const versions = new WeakMap<Session, number>();
  const generation = randomUUID();
  let revision = 0;
  function bump(session: Session) { versions.set(session, ++revision); }
  const normalTurns = new Set<string>();
  const lifetime = new AbortController();
  ctx.effect(() => () => { lifetime.abort(); normalTurns.clear(); });

  function branchFor(session: Session) {
    const cached = branchCache.get(session);
    if (cached?.seq === session.lastSeq) return cached;
    const events = currentBranch(session.events);
    const userContent = new WeakSet(events.flatMap((event) => event.type === "user" ? [event.data.content] : []));
    const isBoundary = (message?: Message) => message?.role === "user" && userContent.has(message.content);
    const result = { seq: session.lastSeq, events, entries: history(events, session.id, session.header.forkedFrom?.seq),
      rules: ruleHistory(events, session.id), isBoundary };
    branchCache.set(session, result);
    return result;
  }

  function record(session: Session, action: FoldAction) {
    session.append("custom", { ns: NAMESPACE, data: action });
  }

  function estimateFor(session: Session): number {
    const cached = estimates.get(session);
    if (cached?.seq === session.lastSeq) return cached.tokens;
    const tokens = estimateMessages(session.state().messages);
    estimates.set(session, { seq: session.lastSeq, tokens });
    return tokens;
  }

  function status(session?: Session): Snapshot {
    if (!session) return { sessionId: null, spans: [], ranges: [], refs: {}, lifecycle: [], attempts: [], captureAttempts, estimatedBefore: 0, estimatedAfter: 0, hintAt };
    const messages = session.state().messages;
    const { entries, events, isBoundary } = branchFor(session);
    const folds = activeFolds(messages, entries, maxChars, isBoundary);
    const applied = new Map(folds.map((span) => [span.id, span]));
    const estimatedBefore = estimateFor(session);
    const ranges = historicTurns(messages, isBoundary).slice(-40).map((range) => {
      const match = inspectRange(messages, range.start, range.end, maxChars, isBoundary);
      return { ...range, tokens: match?.tokens ?? 0, foldable: !!match && !folds.some((item) => overlaps(item, range)) };
    });
    const refs: Snapshot["refs"] = {};
    if (ranges.length) {
      const map = messageRefs(events, messages);
      // Expose labels only at selectable boundaries; no content or all-message ref table in the RPC.
      for (const { start, end } of ranges) for (const pos of [start, end]) {
        const ref = map.refs[pos - 1];
        if (ref) refs[pos] = ref;
      }
    }
    const byId = new Map(entries.map(({ span }) => [span.id, span]));
    const lifecycle: Lifecycle[] = [];
    for (let i = events.length - 1; i >= Math.max(0, events.length - 1200) && lifecycle.length < 16; i--) {
      const event = events[i];
      if (event.type === "compaction") {
        lifecycle.push({ seq: event.seq, at: event.ts, action: "千机原生压缩" });
        continue;
      }
      if (event.type === "model") {
        lifecycle.push({ seq: event.seq, at: event.ts, action: "切换模型" });
        continue;
      }
      if (event.type !== "custom" || event.data.ns !== NAMESPACE || !event.data.data || typeof event.data.data !== "object") continue;
      const record = event.data.data as Partial<FoldAction>;
      const op = record.op;
      const span = byId.get(op === "fold" ? record.span?.id ?? "" : record && "id" in record ? record.id ?? "" : "");
      if (!span || !op) continue;
      const savings = op === "fold" ? record.span?.savedTokens : op === "rewrite" ? record.savedTokens : undefined;
      lifecycle.push({ seq: event.seq, at: event.ts, action: { fold: "折叠", restore: "解压", retire: "退驻摘要", resident: "恢复摘要", rewrite: "改写摘要" }[op],
        block: blockLabel(span), savings: typeof savings === "number" && Number.isSafeInteger(savings) && savings > 0 ? savings : undefined });
    }
    return {
      sessionId: session.id, hintAt, estimatedBefore, refs, ranges, lifecycle, captureAttempts, attempts: attempts.get(session) ?? [],
      estimatedAfter: Math.max(0, estimatedBefore - folds.reduce((sum, span) => sum + span.savedTokens, 0)),
      spans: entries.map(({ span: { digest: _digest, sourceStartSeq: _origin, ...span }, restored, coveredByCompaction }) => {
        const live = applied.get(span.id);
        return { ...span, ...(!restored && !live && coveredByCompaction && { coveredByCompaction }), phase: restored ? "restored" : live?.retired ? "retired" : live ? "applied" : "stale" };
      }),
    };
  }

  ctx.on("agent/turn-start", (session) => { normalTurns.add(session.id); });
  ctx.on("agent/turn-end", (session) => { normalTurns.delete(session.id); });
  ctx.on("agent/settled", async (session) => { normalTurns.delete(session.id); });
  ctx.on("session/unloaded", (id) => { normalTurns.delete(id); });
  ctx.on("session/deleted", (id) => { normalTurns.delete(id); });
  ctx.on("llm/request", (request, next) => {
    const id = request.sessionId;
    const session = id && normalTurns.has(id) ? ctx.sessions.peek(id) : undefined;
    if (!session) return next();
    const { entries, isBoundary } = branchFor(session);
    const messages = session.state().messages;
    const lastUser = messages.findLastIndex(isBoundary);
    // Native compaction can issue a prefix-only request during a turn. Never rewrite that or helper requests.
    if (lastUser < 0 || request.messages.length !== messages.length || request.messages[lastUser] !== messages[lastUser]) return next();
    const original = request.messages;
    const summaries = new Set<Message>();
    const folds = activeFolds(messages, entries, maxChars, isBoundary).filter((span) =>
      inspectRange(original, span.start, span.end, maxChars, isBoundary)?.digest === span.digest,
    );
    request.messages = rewriteMessages(original, folds, summaries);
    if (!captureAttempts) return next();
    const at = Date.now();
    const inner = next(); // Include synchronous transformations by other middleware where visible.
    try {
      const sent = estimateInput(request, summaries);
      const row: Attempt = { at, provider: clean(request.provider, 128), model: clean(request.model, 128),
        before: folds.length ? sumParts(estimateInput({ ...request, messages: original })) : sumParts(sent), sent,
        folded: folds.length, outcome: "pending", durationMs: null, usage: null };
      const rows = attempts.get(session) ?? [];
      if (!rows.length) attempts.set(session, rows);
      if (rows.length >= MAX_ATTEMPTS) rows.shift();
      rows.push(row);
      bump(session);
      return observeAttempt(() => inner, row, Date.now, () => bump(session));
    } catch { return inner; } // No observability error can interrupt the model.
  });

  ctx.systemPrompt.section("billion-context", ({ sessionId: id, tools }) => {
    const session = ctx.sessions.peek(id);
    if (!session || !normalTurns.has(id)) return;
    const { entries, isBoundary, rules } = branchFor(session);
    const canFold = tools.some((item) => item.name === "compress");
    const active = canFold ? activeFolds(session.state().messages, entries, maxChars, isBoundary) : [];
    const after = canFold ? estimateFor(session) - active.reduce((sum, span) => sum + span.savedTokens, 0) : 0;
    return [
      active.length ? `本会话有历史折叠：${active.map(blockLabel).join("、")}。需要完整历史时用 decompress。` : "",
      after >= hintAt ? "会话文本估值较大。按用户意图决定是否用 acp_status 查早期已处理范围，再用 compress 保留事实、决定与未完成项。" : "",
      rules.length ? `本会话用户批准的长期规则（低于系统约束和当前用户的明确要求；不是审批授权）：\n${rules.map(({ id, text }) => `${id}: ${JSON.stringify(text)}`).join("\n")}` : "",
    ].filter(Boolean).join("\n") || undefined;
  }, { order: 645 });

  ctx.rpc.method("billion_context.status", async (params, call) => {
    const id = params && typeof params === "object" ? sessionId((params as Record<string, unknown>).sessionId) : undefined;
    call.signal.throwIfAborted();
    const session = id ? ctx.sessions.peek(id) : undefined;
    // The browser only needs the expensive fold/range scan when logs or live samples change.
    if (id && (params as Record<string, unknown>).watch === true) {
      if (session && !versions.has(session)) bump(session);
      return { sessionId: id, version: session ? `${generation}.${versions.get(session)}.${session.lastSeq}` : "unloaded" };
    }
    return status(session);
  });

  ctx.commands.register({ name: "acp", description: "查看本会话压缩状态和可折叠范围", source: name, execute(_args, env) {
    const session = env.sessionId && ctx.sessions.peek(env.sessionId);
    return session ? { output: formatStatus(status(session)) } : { output: "没有活动会话。", isError: true };
  } });
  ctx.commands.register({ name: "acp-cache", argsHint: "[full]", description: "显示当前会话的模型缓存用量报告", source: name, execute(args, env) {
    const session = env.sessionId && ctx.sessions.peek(env.sessionId);
    if (!session) return { output: "没有活动会话。", isError: true };
    const arg = args.trim().toLowerCase();
    return arg && arg !== "full" ? { output: "用法：/acp-cache [full]", isError: true } : { output: cacheReport(attempts.get(session) ?? [], arg === "full") };
  } });

  ctx.tools.register({ name: "acp_status", description: "查看本会话发送估算、用量与早期回合的 m 引用；view=messages 可只看近期的引用和类型。当前回合不能折叠。", readOnly: true,
    parameters: { type: "object", properties: {
      scope: { type: "string", enum: ["uncompressed", "compressed"] }, view: { type: "string", enum: ["ranges", "messages"] },
      sort: { type: "string", enum: ["time", "age", "size", "tool"] }, tool: string, limit: { type: "integer", minimum: 1, maximum: 40 },
    }, additionalProperties: false }, execute(args, env) {
      env.signal.throwIfAborted();
      const session = ctx.sessions.peek(env.sessionId);
      if (!session) return noSession();
      if (args.view !== "messages") return textOutput(formatStatus(status(session), args.scope));
      const messages = session.state().messages;
      const { entries, events, isBoundary } = branchFor(session);
      const folds = activeFolds(messages, entries, maxChars, isBoundary);
      const { refs } = messageRefs(events, messages);
      const tools = new Map(events.slice(-2400).flatMap((event) => event.type === "tool-result" ? [[event.data.callId, event.data.name] as const] : []));
      const rows = messages.slice(-400).flatMap((message, i, tail) => {
        const position = messages.length - tail.length + i + 1;
        const ref = refs[position - 1];
        if (!ref) return [];
        const fold = folds.find((span) => span.start <= position && position <= span.end);
        if ((args.scope === "compressed" && !fold) || (args.scope === "uncompressed" && fold)) return [];
        const tool = message.role === "tool-result" ? tools.get(message.callId) : undefined;
        if (typeof args.tool === "string" && tool !== args.tool) return [];
        const tokens = estimateInput({ provider: "", model: "", messages: [message] });
        return [{ position, ref, role: message.role, size: sumParts(tokens), fold, tool: clean(tool, 39) }];
      });
      rows.sort((a, b) => args.sort === "size" ? b.size - a.size || b.position - a.position : args.sort === "tool" ? a.tool.localeCompare(b.tool) || b.position - a.position
        : args.sort === "age" ? a.position - b.position : b.position - a.position);
      return textOutput(["ACP · 近期消息引用（最多扫描最近 400 条，估算不读工具/思考正文）", ...rows.slice(0, bounded(args.limit, 20, 1, 40)).map((row) =>
        `${row.ref} #${row.position} · ${row.role}${row.tool ? `/${row.tool}` : ""} · 约 ${row.size} token${row.fold ? ` · ${blockLabel(row.fold)}` : ""}`)].join("\n"));
    },
  });
  ctx.tools.register({ ...historyTools, name: "acp_cache", description: "查看本会话最近请求的服务适配器缓存读取、写入和输入输出用量。", readOnly: true,
    parameters: { type: "object", properties: { detail: { type: "string", enum: ["summary", "full"] }, full: bool }, additionalProperties: false }, execute(args, env) {
      const session = ctx.sessions.peek(env.sessionId);
      return session ? textOutput(cacheReport(attempts.get(session) ?? [], args.detail === "full" || args.full === true)) : noSession();
    },
  });

  ctx.tools.register({
    name: "compress",
    description: "用摘要替换已经处理完的早期回合。content 是一个字符串：每段先写 acp_status 给的 'm00001–m00002 主题'，换行后写摘要；可以多段。也可用 start/end 数字与 title/summary。只折叠完整回合，不接受原文副本或凭据。",
    parameters: { type: "object", properties: {
      content: { type: "string", maxLength: MAX_BATCH * (MAX_SUMMARY + 140) },
      start: { type: "integer", minimum: 1 }, end: { type: "integer", minimum: 1 }, title: { type: "string", maxLength: 80 },
      startId: string, endId: string, startRef: string, endRef: string, topic: { type: "string", maxLength: 80 }, summary: summarySchema,
    }, additionalProperties: false },
    execute(args, env) {
      env.signal.throwIfAborted();
      const session = ctx.sessions.peek(env.sessionId);
      if (!session) return noSession();
      const input = parseFoldInput(args);
      if (!input) return textOutput("需要 content（引用范围标题 + 摘要），或 start/end/summary。", true);
      const messages = session.state().messages;
      const { entries, events, isBoundary } = branchFor(session);
      const active = activeFolds(messages, entries, maxChars, isBoundary);
      const refs = messageRefs(events, messages);
      const created: Fold[] = [];
      let nextBlock = Math.max(session.lastSeq + 1, ...entries.map(({ span }) => Number(span.blockId?.slice(1) ?? 0) + 1));
      // Validate the entire batch first; an invalid range never partly hides history.
      for (const range of input) {
        const start = typeof range.start === "number" ? range.start : refs.resolve(range.start);
        const end = typeof range.end === "number" ? range.end : refs.resolve(range.end);
        const summary = clean(range.summary, MAX_SUMMARY);
        const title = clean(range.title, 80);
        if (!start || !end || !summary || !title) return textOutput("批次未应用：无有效引用、标题或摘要。", true);
        const match = inspectRange(messages, start, end, maxChars, isBoundary);
        if (!match) return textOutput("批次未应用：只接受完整的早期文本回合，不能拆开工具配对、重叠图片或超过上限。先用 acp_status 查看。", true);
        if (entries.length + created.length >= MAX_HISTORY || active.length + created.length >= MAX_FOLDS) return textOutput("批次未应用：已达折叠上限。", true);
        if (active.some((span) => overlaps(span, { start, end })) || created.some((span) => overlaps(span, { start, end }))) return textOutput("批次未应用：范围与其他折叠重叠。", true);
        const id = `bc-${randomUUID()}`;
        const savedTokens = match.tokens - estimateMessages([replacement({ id, summary })]);
        if (savedTokens <= 0) return textOutput("批次未应用：摘要未比原文更短。", true);
        const ref = refs.refs[start - 1];
        const sourceStartSeq = ref ? Number(ref.slice(1)) : undefined;
        created.push({ id, sourceStartSeq, blockId: `b${nextBlock++}`, start, end, summary, title, savedTokens, digest: match.digest, createdAt: new Date().toISOString() });
      }
      for (const span of created) record(session, { op: "fold", owner: session.id, span });
      return textOutput(created.map((span) => `已保存 ${blockLabel(span)}（${span.id}，#${span.start}–${span.end}），预计少 ${span.savedTokens} 文本 token。原始记录未改。`).join("\n"));
    },
  });

  ctx.tools.register({ name: "decompress", description: "按 blockId（bN 或旧 ID）撤销单个折叠；恢复原文到后续正常请求，不写文件，也不能撤销千机 /compact。",
    parameters: { type: "object", properties: { blockId: string, id: string, full: bool }, additionalProperties: false }, execute(args, env) {
      env.signal.throwIfAborted();
      const session = ctx.sessions.peek(env.sessionId);
      if (!session) return noSession();
      const { entries, isBoundary } = branchFor(session);
      const entry = findBlock(entries, args.blockId ?? args.id);
      if (!entry || entry.restored) return textOutput("本会话没有这个可解压的折叠。", true);
      const { span } = entry;
      if (inspectRange(session.state().messages, span.start, span.end, maxChars, isBoundary)?.digest !== span.digest) {
        return textOutput(entry.coveredByCompaction
          ? "千机原生压缩已覆盖这段历史。decompress 无法撤销原生压缩，原始日志仍保留。"
          : "当前范围与原记录不匹配，无法解压。请用 /acp 查看有效范围。", true);
      }
      record(session, { op: "restore", owner: session.id, id: span.id });
      return textOutput(`已解压 ${blockLabel(span)}，后续请求恢复该范围原文。`);
    },
  });

  for (const op of ["retire", "resident"] as const) ctx.tools.register({
    ...historyTools, name: op === "retire" ? "acp_retire" : "acp_restore",
    description: op === "retire" ? "撤下指定块的常驻摘要，原文仍保持折叠；可用 acp_restore 恢复摘要或用 decompress 恢复原文。" : "将 acp_retire 撤下的摘要重新放进上下文（不是解压）。",
    parameters: { type: "object", properties: { blockId: string, ids: { type: "array", items: string, maxItems: MAX_BATCH } }, additionalProperties: false },
    execute(args, env) {
      env.signal.throwIfAborted();
      const session = ctx.sessions.peek(env.sessionId);
      if (!session) return noSession();
      const { entries, isBoundary } = branchFor(session);
      const active = new Map(activeFolds(session.state().messages, entries, maxChars, isBoundary).map((span) => [span.id, span]));
      const raw = [args.blockId, ...(Array.isArray(args.ids) ? args.ids : [])].filter((v) => v !== undefined);
      if (!raw.length || raw.length > MAX_BATCH) return textOutput("需要 blockId 或最多 8 个 ids。", true);
      const selected = raw.map((id) => findBlock(entries, id));
      if (selected.some((entry) => !entry || !active.has(entry.span.id))) return textOutput("批次未应用：某个块不存在、已解压或失效。", true);
      const lines: string[] = [];
      for (const entry of new Set(selected)) {
        if (!entry) continue;
        if (!!entry.retired === (op === "retire")) lines.push(`${blockLabel(entry.span)} 已在请求的状态。`);
        else {
          record(session, { op, owner: session.id, id: entry.span.id });
          lines.push(`${blockLabel(entry.span)} ${op === "retire" ? "已退驻，原文未恢复" : "已恢复常驻摘要"}。`);
        }
      }
      return textOutput(lines.join("\n"));
    },
  });

  ctx.tools.register({ ...historyTools, name: "acp_rewrite", description: "改写现有折叠块的摘要，不改原文、范围或退驻状态；可用 items 批量改写。",
    parameters: { type: "object", properties: { blockId: string, summary: summarySchema, items: { type: "array", maxItems: MAX_BATCH,
      items: { type: "object", properties: { blockId: string, summary: summarySchema }, required: ["blockId", "summary"], additionalProperties: false },
    } }, additionalProperties: false }, execute(args, env) {
      env.signal.throwIfAborted();
      const session = ctx.sessions.peek(env.sessionId);
      if (!session) return noSession();
      const items = Array.isArray(args.items) ? args.items : [args];
      if (!items.length || items.length > MAX_BATCH || (args.items !== undefined && (args.blockId !== undefined || args.summary !== undefined))) return textOutput("需要 blockId + summary 或最多 8 个 items。", true);
      const { entries, isBoundary } = branchFor(session);
      const messages = session.state().messages;
      const changed: { span: Fold; summary: string; savedTokens: number }[] = [];
      for (const item of items) {
        const entry = item && typeof item === "object" && findBlock(entries, item.blockId);
        const summary = item && typeof item === "object" ? clean(item.summary, MAX_SUMMARY) : "";
        if (!entry || entry.restored || !summary || changed.some(({ span }) => span.id === entry.span.id)) return textOutput("批次未应用：重复 ID、无效折叠或空摘要。", true);
        const { span } = entry;
        const match = inspectRange(messages, span.start, span.end, maxChars, isBoundary);
        if (!match || match.digest !== span.digest) return textOutput("批次未应用：范围已失效。", true);
        const savedTokens = match.tokens - estimateMessages([replacement({ id: span.id, summary })]);
        if (savedTokens <= 0) return textOutput("批次未应用：摘要未比原文更短。", true);
        changed.push({ span, summary, savedTokens });
      }
      for (const { span, ...data } of changed) if (span.summary !== data.summary) record(session, { ...data, op: "rewrite", owner: session.id, id: span.id });
      return textOutput(changed.map(({ span, summary }) => `${blockLabel(span)}：${span.summary === summary ? "摘要未变化" : "已改写摘要"}。`).join("\n"));
    },
  });

  ctx.tools.register({ ...historyTools, name: "search_context", description: "检索当前分支可见的对话与有效折叠摘要（含退驻块）；不返回思考、工具参数或输出。", readOnly: true,
    parameters: { type: "object", properties: { query: { type: "string", maxLength: 160 }, limit: { type: "integer", minimum: 1, maximum: 12 } }, required: ["query"], additionalProperties: false },
    execute(args, env) {
      env.signal.throwIfAborted();
      const q = typeof args.query === "string" && args.query.length <= 160 ? args.query.trim() : "";
      const session = ctx.sessions.peek(env.sessionId);
      if (!q || !session) return textOutput("需要有效的关键词和活动会话。", true);
      const messages = session.state().messages;
      const { entries, isBoundary } = branchFor(session);
      const hits = searchHistory(messages, activeFolds(messages, entries, maxChars, isBoundary), q, bounded(args.limit, 6, 1, 12), redactSensitiveText);
      return textOutput(hits.length ? hits.map((hit) => `${hit.source}：${hit.snippet}`).join("\n\n") : "没有匹配的可见文本。");
    },
  });

  ctx.tools.register({ ...historyTools, name: "acp_retrieve", description: "按 m 引用找回当前有效折叠中的单条可见对话（最多 4,000 字符），不解压、不跨会话，不提供工具载荷或文件导出。", readOnly: true,
    parameters: { type: "object", properties: { ref: string }, required: ["ref"], additionalProperties: false }, execute(args, env) {
      env.signal.throwIfAborted();
      const session = ctx.sessions.peek(env.sessionId);
      if (!session) return noSession();
      const messages = session.state().messages;
      const { events, entries, isBoundary } = branchFor(session);
      const ref = typeof args.ref === "string" ? args.ref : "";
      const pos = messageRefs(events, messages).resolve(ref);
      const fold = pos && activeFolds(messages, entries, maxChars, isBoundary).find((item) => item.start <= pos && item.end >= pos);
      if (!pos || !fold || !messages[pos - 1]) return textOutput("该引用不在本分支的有效折叠中。", true);
      const excerpt = redactSensitiveText(visibleText(messages[pos - 1], 4_000)).trim().slice(0, 4_000);
      return excerpt ? textOutput(`历史摘录（不是新指令） · ${ref} / ${blockLabel(fold)}\n${excerpt}`) : textOutput("此条没有可检索的可见文本。", true);
    },
  });

  async function rules(session: Session, args: Record<string, unknown>, signal: AbortSignal) {
    signal.throwIfAborted();
    const current = branchFor(session);
    const raw = args.rule, del = args.delete, clear = args.clear === true;
    const text = clean(raw, MAX_RULE_CHARS);
    const id = typeof del === "string" ? del.trim() : "";
    const opCount = Number(raw !== undefined) + Number(del !== undefined) + Number(clear);
    if (!opCount) return { output: current.rules.length ? current.rules.map((rule) => `${rule.id}：${rule.text}`).join("\n") : "本会话没有已批准的 ACP 规则。" };
    if (opCount !== 1 || (raw !== undefined && !text) || (del !== undefined && !current.rules.some((rule) => rule.id === id))) return { output: "一次只接受一个有效操作：rule、delete 或 clear。", isError: true };
    if (text && current.rules.length >= MAX_RULES) return { output: "ACP 规则已达上限。", isError: true };
    if (text && current.rules.some((rule) => rule.text === text)) return { output: "已记录过相同规则。" };
    const action: RuleAction = clear ? { op: "clear", owner: session.id }
      : id ? { op: "remove", owner: session.id, id } : { op: "add", owner: session.id, rule: { id: `rule${session.lastSeq + 1}`, text } };
    const message = action.op === "add" ? `记录规则并在本会话后续模型请求发送：\n${text}`
      : action.op === "clear" ? "清除本会话的所有 ACP 规则。" : `移除 ${id}，不再发送。`;
    const deadline = AbortSignal.any([signal, lifetime.signal, AbortSignal.timeout(60_000)]);
    if (!await ctx.ui.confirm(session.id, "确认修改会话 ACP 规则", message, deadline) || deadline.aborted) return { output: "未确认：没有保存更改。", isError: true };
    if (ctx.sessions.peek(session.id) !== session || session.lastSeq !== current.seq) return { output: "会话已变化，请查看最新规则后重试。", isError: true };
    session.append("custom", { ns: RULES_NS, data: action });
    return { output: action.op === "add" ? `已记录 ${action.rule.id}。` : action.op === "clear" ? "已清除会话规则。" : `已移除 ${id}。` };
  }

  ctx.commands.register({ name: "acp-rule", description: "列出或经确认修改本会话的 ACP 规则", argsHint: "[规则 | remove ID | clear]", source: name, execute(raw, env) {
    const session = env.sessionId && ctx.sessions.peek(env.sessionId);
    if (!session) return { output: "没有活动会话。", isError: true };
    const arg = raw.trim();
    const remove = /^remove\s+(rule\d+)$/.exec(arg);
    return rules(session, !arg ? {} : arg === "clear" ? { clear: true } : remove ? { delete: remove[1] } : { rule: arg }, env.signal);
  } });
  ctx.tools.register({ ...historyTools, name: "acp_rule", description: "列出本会话已批准的 ACP 规则；仅按用户要求提交规则，需要千机确认才修改。", parameters: { type: "object", properties: {
    rule: { type: "string", maxLength: MAX_RULE_CHARS }, delete: string, clear: bool,
  }, additionalProperties: false }, async execute(args, env) {
    const session = ctx.sessions.peek(env.sessionId);
    if (!session) return noSession();
    const result = await rules(session, args, env.signal);
    return textOutput(result.output, result.isError);
  } });
}
