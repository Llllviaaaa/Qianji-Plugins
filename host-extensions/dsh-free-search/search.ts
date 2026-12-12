import { cleanText, resultUrl } from "./safe-text.ts";
import { createRanking } from "./ranking.ts";
import { buildRequest, parseApi, type RequestSpec } from "./adapters.ts";
import { ENGINES, ENGINE_IDS, KEY_ENV, REQUIRES_KEY, SAFE_ENGINES, DATE_ENGINES, EXACT_DATE_ENGINES, count, matchDomain, preferences, type Engine, type EngineStatus, type Filters, type Hit, type PluginConfig, type SearchMode, type SearchResult } from "./model.ts";
export { ENGINES, MAX_QUERY_CHARS } from "./model.ts";
export type { Engine, SearchMode, Hit, SearchResult } from "./model.ts";
const RESPONSE_BYTES = 1_000_000;
const REQUEST_TIMEOUT = 6_000;
const COOLDOWN_MS = 60_000;
const CAPTURE_CHARS = 4096;

// The Qianji Host runs on Bun. Bind only the APIs used here so this plugin
// does not need runtime dependencies or add Bun's types to the Qianji SDK.
interface HtmlElement {
  getAttribute(name: string): string | null;
  onEndTag(handler: () => void): void;
}
interface HtmlHandlers {
  element?(element: HtmlElement): void;
  text?(chunk: { text: string }): void;
}
declare class HTMLRewriter {
  on(selector: string, handlers: HtmlHandlers): HTMLRewriter;
  transform(html: string): string;
}

export function parseSearchPage(engine: Engine, html: string, limit: number): Hit[] {
  const hits: Hit[] = [];
  const seen = new Set<string>();
  const add = (url: string, label: string): Hit | undefined => {
    const title = cleanText(label, 180);
    if (!title || seen.has(url) || hits.length >= limit) return;
    seen.add(url);
    const hit = { url, title, snippet: "" };
    hits.push(hit);
    return hit;
  };

  // A streaming tokenizer handles malformed tags and quoted attributes without
  // backtracking over the page. Do not collect comments or inert/script text.
  let hidden = 0;
  const rewriter = new HTMLRewriter().on("script,style,noscript,template", {
    element(element) { hidden++; element.onEndTag(() => { hidden--; }); },
  });
  function capture(selector: string, open: (element: HtmlElement) => ((label: string) => void) | undefined) {
    let active: { label: string } | undefined;
    rewriter.on(selector, {
      element(element) {
        if (hidden) return;
        active = undefined;
        const commit = open(element);
        if (!commit) return;
        const row = { label: "" };
        active = row;
        element.onEndTag(() => {
          if (active !== row) return;
          active = undefined;
          commit(row.label);
        });
      },
      text(chunk) {
        if (!hidden && active && active.label.length < CAPTURE_CHARS) {
          active.label += chunk.text.slice(0, CAPTURE_CHARS - active.label.length);
        }
      },
    });
  }
  const href = (element: HtmlElement) => resultUrl(engine, element.getAttribute("href") ?? "");

  if (engine === "duckduckgo") {
    let last: Hit | undefined;
    capture("a.result__a,a.result__snippet", (element) => {
      if ((element.getAttribute("class") ?? "").split(/\s+/).includes("result__a")) {
        last = undefined;
        if (hits.length >= limit) return;
        const url = href(element);
        if (url) return (label) => { last = add(url, label); };
      } else if (last && href(element) === last.url) {
        const hit = last;
        last = undefined;
        return (label) => { hit.snippet = cleanText(label, 320); };
      }
    });
  } else if (engine === "ddg-lite") {
    let last: Hit | undefined;
    capture("a.result-link", (element) => {
      last = undefined;
      const url = href(element);
      if (url) return (label) => { last = add(url, label); };
    });
    capture("td.result-snippet", () => {
      const hit = last;
      last = undefined;
      if (hit) return (label) => { hit.snippet = cleanText(label, 320); };
    });
  } else if (engine === "bing") {
    let active: { hit?: Hit; gotSnippet?: boolean } | undefined;
    rewriter.on("li.b_algo", { element(element) {
      if (hidden) return;
      const card: NonNullable<typeof active> = {};
      active = card;
      element.onEndTag(() => { if (active === card) active = undefined; });
    } });
    capture("li.b_algo h2 a", (element) => {
      const card = active;
      if (!card || card.hit || hits.length >= limit) return;
      const url = href(element);
      if (url) return (label) => { if (active === card) card.hit = add(url, label); };
    });
    capture("li.b_algo p", () => {
      const card = active;
      const hit = card?.hit;
      if (!card || !hit || card.gotSnippet) return;
      card.gotSnippet = true;
      return (label) => { if (active === card) hit.snippet = cleanText(label, 320); };
    });
  }
  rewriter.transform(html);
  return hits;
}

class EngineError extends Error {
  constructor(message: string, readonly cooldown = false) { super(message); }
}

async function readPage(response: Response, signal: AbortSignal, kind: RequestSpec["kind"]): Promise<string> {
  if (response.status === 202 || response.status === 403 || response.status === 429) {
    void response.body?.cancel().catch(() => {});
    throw new EngineError(`引擎暂时限制访问（HTTP ${response.status}）`, true);
  }
  const mime = kind === "html" ? /^(?:text\/html|application\/xhtml\+xml)\b/i : /^application\/(?:json|[\w.+-]+\+json)\b/i;
  if (!response.ok || !response.body || !mime.test(response.headers.get("content-type") ?? "")) {
    void response.body?.cancel().catch(() => {});
    throw new EngineError(`没有返回有效的搜索响应（HTTP ${response.status}）`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let page = "";
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) return page + decoder.decode();
      size += value.byteLength;
      if (size > RESPONSE_BYTES) throw new EngineError("搜索响应超过大小上限");
      page += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export interface Disclosure {
  query: string;
  engines: Engine[];
  includes: string[];
  excludes: string[];
}

export function createRuntime(config: PluginConfig, deps: { fetcher?: typeof fetch; now?: () => number; credential?: (engine: Engine) => string | undefined } = {}) {
  const settings = preferences(config);
  const fetcher = deps.fetcher ?? fetch;
  const now = deps.now ?? Date.now;
  const credential = deps.credential ?? (() => undefined);
  const cooldown = new Map<Engine, number>();
  const last = new Map<Engine, EngineStatus["last"]>();
  const inFlight = new Set<Engine>();
  const status = (): EngineStatus[] => ENGINE_IDS.map((id) => ({
    id, enabled: settings.allowed.includes(id), cooldownUntil: (cooldown.get(id) ?? 0) > now() ? cooldown.get(id)! : null,
    last: last.get(id) ?? null,
    credential: !KEY_ENV[id] ? "not-required" : credential(id) ? "configured" : REQUIRES_KEY.includes(id) ? "missing" : "optional",
  }));

  async function search(query: string, limit: number, mode: SearchMode, abort: AbortSignal, filters: Filters = {}, approve?: (disclosure: Disclosure) => Promise<boolean>): Promise<SearchResult> {
    abort.throwIfAborted();
    limit = count(limit, settings.maxResults);
    const notes: string[] = [];
    const lang = settings.language === "auto" ? (/\p{Script=Han}/u.test(query) ? "zh" : "en") : settings.language;
    const safe = filters.safeSearch ?? settings.safeSearch;
    const selected = mode === "auto" ? (settings.fallback ? settings.order : settings.order.slice(0, 1))
      : mode === "multi" ? (filters.engines ?? settings.order) : [mode];
    const usable: Engine[] = [];
    const keys = new Map<Engine, string | undefined>();
    const includes = filters.domains ?? [];
    const excludes = [...(filters.excludeDomains ?? []), ...(settings.blockedDomains ?? [])];
    const empty = { engine: null, engines: [], hits: [], notes };
    if (!settings.blockedDomains) return { ...empty, notes: ["永久排除域名设置无效；未向外发送。"] };
    for (const engine of new Set(selected)) {
      const key = settings.allowed.includes(engine) ? credential(engine) : undefined;
      const skip = !settings.allowed.includes(engine) ? "此引擎未在插件设置中启用。"
        : (cooldown.get(engine) ?? 0) > now() ? "短暂冷却中"
        : REQUIRES_KEY.includes(engine) && !key ? "缺少凭据"
        : safe !== "default" && !SAFE_ENGINES.includes(engine) ? "不支持所选安全搜索级别"
        : filters.after && !EXACT_DATE_ENGINES.includes(engine) ? "不支持绝对起始日期"
        : filters.days && (!DATE_ENGINES.includes(engine) || (filters.days > 365 && !EXACT_DATE_ENGINES.includes(engine))) ? "不支持所选时间范围"
        : "";
      if (skip) notes.push(`${ENGINES[engine]}：${skip}`);
      else { usable.push(engine); keys.set(engine, key); }
    }
    const max = settings.multiMaxEngines;
    const chosen = mode === "multi" ? usable.slice(0, max) : usable;
    if (mode === "multi" && usable.length > max) notes.push(`Multi 本次最多发送给 ${max} 个引擎。`);
    if (!chosen.length) return empty;
    if (approve) {
      if (abort.aborted || !(await approve({ query, engines: [...chosen], includes: [...includes], excludes: [...excludes] })) || abort.aborted) {
        return { ...empty, notes: ["搜索未获确认，未向外发送。"] };
      }
    }
    const deadline = AbortSignal.timeout(12_000);
    const run = async (engine: Engine): Promise<{ engine: Engine; hits: Hit[]; note?: string }> => {
      abort.throwIfAborted();
      const fail = (note: string) => ({ engine, hits: [], note: `${ENGINES[engine]}：${note}` });
      if (deadline.aborted) return fail("搜索总时限已到");
      if ((cooldown.get(engine) ?? 0) > now()) return fail("短暂冷却中");
      if (inFlight.has(engine)) return fail("引擎正在处理搜索");
      inFlight.add(engine);
      const timer = AbortSignal.timeout(REQUEST_TIMEOUT);
      const signal = AbortSignal.any([abort, timer, deadline]);
      try {
        const req = buildRequest(engine, query, limit, lang, safe, filters, keys.get(engine), now());
        const response = await fetcher(req.url, { ...req.init, signal, redirect: "manual", credentials: "omit", referrerPolicy: "no-referrer" });
        const page = await readPage(response, signal, req.kind);
        if (req.kind === "html" && /anomaly-modal|g-recaptcha|id=["']b_captcha["']/i.test(page)) throw new EngineError("引擎要求人工验证；不自动处理", true);
        const hits = (req.kind === "html" ? parseSearchPage(engine, page, 60) : parseApi(engine, page))
          .filter((hit) => {
            const host = new URL(hit.url).hostname.toLowerCase().replace(/\.$/, "");
            return !excludes.some((d) => matchDomain(host, d)) && (!includes.length || includes.some((d) => matchDomain(host, d)));
          });
        last.set(engine, hits.length ? "ok" : "empty");
        return hits.length ? { engine, hits } : fail("没有可用结果");
      } catch (error) {
        abort.throwIfAborted();
        last.set(engine, "error");
        if (error instanceof EngineError && error.cooldown) cooldown.set(engine, now() + COOLDOWN_MS);
        return fail(error instanceof EngineError ? error.message : timer.aborted || deadline.aborted ? "请求超时" : "连接失败或搜索响应无效");
      } finally { inFlight.delete(engine); }
    };
    const ranking = createRanking(query);
    const engines: Engine[] = [];
    function merge(outcome: Awaited<ReturnType<typeof run>>) {
      abort.throwIfAborted();
      if (outcome.note) notes.push(outcome.note);
      if (outcome.hits.length) {
        engines.push(outcome.engine);
        ranking.add(outcome.engine, outcome.hits);
        if (mode === "auto" && !ranking.hasRelevant()) notes.push(`${ENGINES[outcome.engine]}：标题和摘要与关键词匹配较少`);
      }
    }
    if (mode === "multi") {
      for (const outcome of await Promise.all(chosen.map(run))) merge(outcome);
    } else {
      for (const engine of chosen) {
        merge(await run(engine));
        if (ranking.hasRelevant() || deadline.aborted) break;
      }
    }
    const hits = ranking.top(limit);
    return { engine: hits[0]?.seenIn[0] ?? null, engines, hits, notes };
  }
  return { search, status, settings };
}

export function createSearch(settings: { preferred: Engine; allowFallback: boolean; language: "auto" | "zh" | "en"; fetcher?: typeof fetch; now?: () => number }) {
  return createRuntime({ preferredEngine: settings.preferred, fallback: settings.allowFallback, language: settings.language }, settings).search;
}
