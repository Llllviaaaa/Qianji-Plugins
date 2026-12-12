// Endpoint and response contracts adapted from dsh-free-search 0.9.96
// lib/engines/{ddg,ddg-lite,bing,anysearch,tavily,firecrawl,you,brave,serper,exa}.js (MIT; see LICENSE).
import type { Engine, Filters, Hit, Safe } from "./model.ts";
import { cleanText, resultUrl } from "./safe-text.ts";

export interface RequestSpec { url: URL; init: RequestInit; kind: "json" | "html" }
export function buildRequest(engine: Engine, query: string, limit: number, lang: "zh" | "en", safe: Safe, filters: Filters, key: string | undefined, now: number): RequestSpec {
  const headers: Record<string, string> = { accept: "application/json", "user-agent": "QianjiFreeSearch/0.3", "accept-language": lang === "zh" ? "zh-CN,zh;q=0.9" : "en-US,en;q=0.9" };
  const get = (endpoint: string, params: Record<string, string>, kind: RequestSpec["kind"] = "json"): RequestSpec => {
    const url = new URL(endpoint);
    url.search = new URLSearchParams(params).toString();
    if (kind === "html") headers.accept = "text/html";
    return { url, kind, init: { headers } };
  };
  const post = (endpoint: string, body: object): RequestSpec => {
    headers["content-type"] = "application/json";
    return { url: new URL(endpoint), kind: "json", init: { method: "POST", headers, body: JSON.stringify(body) } };
  };
  const bucket = filters.days ? filters.days <= 1 ? "d" : filters.days <= 7 ? "w" : filters.days <= 31 ? "m" : "y" : undefined;
  const today = new Date(now).toISOString().slice(0, 10);
  const start = filters.after ?? (filters.days ? new Date(now - filters.days * 86_400_000).toISOString().slice(0, 10) : undefined);
  const [year, month, day] = (start ?? "").split("-").map(Number);
  const tbs = filters.after || (filters.days ?? 0) > 365 ? `cdr:1,cd_min:${month}/${day}/${year}` : bucket ? `qdr:${bucket}` : undefined;
  switch (engine) {
    case "duckduckgo": case "ddg-lite": {
      const q = { q: query, kl: lang === "zh" ? "cn-zh" : "us-en", ...(bucket ? { df: bucket } : {}), ...(safe !== "default" ? { adlt: safe === "strict" ? "1" : safe === "moderate" ? "0" : "-1" } : {}) };
      return get(engine === "duckduckgo" ? "https://html.duckduckgo.com/html/" : "https://lite.duckduckgo.com/lite/", q, "html");
    }
    case "bing": return get("https://www.bing.com/search", { q: query, setlang: lang === "zh" ? "zh-CN" : "en-US", ...(safe !== "default" ? { adlt: safe } : {}) }, "html");
    case "anysearch":
      if (key) headers.authorization = `Bearer ${key}`;
      return post("https://api.anysearch.com/v1/search", { query, max_results: limit });
    case "tavily":
      if (key) headers.authorization = `Bearer ${key}`; else headers["x-tavily-access-mode"] = "keyless";
      return post("https://api.tavily.com/search", { query, max_results: limit, search_depth: "basic", ...(start ? { start_date: start } : {}), ...(filters.domains?.length ? { include_domains: filters.domains } : {}), ...(filters.excludeDomains?.length ? { exclude_domains: filters.excludeDomains } : {}) });
    case "firecrawl":
      if (key) headers.authorization = `Bearer ${key}`;
      return post("https://api.firecrawl.dev/v2/search", { query, limit, ...(tbs ? { tbs } : {}) });
    case "you":
      if (key) headers["x-api-key"] = key;
      return get(key ? "https://ydc-index.io/v1/search" : "https://api.you.com/v1/agents/search", { query, count: String(limit) });
    case "brave": {
      headers["x-subscription-token"] = key!;
      const freshness = filters.after || (filters.days ?? 0) > 365 ? `${start}to${today}` : bucket ? `p${bucket}` : undefined;
      return get("https://api.search.brave.com/res/v1/web/search", { q: query, count: String(limit), ...(freshness ? { freshness } : {}), ...(safe !== "default" ? { safesearch: safe } : {}), "search_lang": lang });
    }
    case "serper":
      headers["x-api-key"] = key!;
      return post("https://google.serper.dev/search", { q: query, num: limit, gl: lang === "zh" ? "cn" : "us", hl: lang === "zh" ? "zh-cn" : "en", ...(tbs ? { tbs } : {}) });
    case "exa":
      headers["x-api-key"] = key!;
      return post("https://api.exa.ai/search", { query, type: "auto", numResults: limit, contents: { highlights: { highlightsPerUrl: 1 } }, ...(start ? { startPublishedDate: `${start}T00:00:00Z` } : {}), ...(filters.domains?.length ? { includeDomains: filters.domains } : {}), ...(filters.excludeDomains?.length ? { excludeDomains: filters.excludeDomains } : {}) });
  }
}

const obj = (v: unknown): Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {};
const str = (v: unknown): string => typeof v === "string" ? v : "";
const firstText = (v: unknown) => Array.isArray(v) ? str(v.find((s) => typeof s === "string" && s.trim())) : "";
const plain = (v: unknown, cap: number) => cleanText(str(v).slice(0, 4096).replace(/<\/?[a-z][^<>]{0,240}>/gi, ""), cap);
export function parseApi(engine: Engine, page: string): Hit[] {
  const data = obj(JSON.parse(page));
  if ((engine === "anysearch" && data.code !== 0) || (engine === "firecrawl" && data.success === false)) throw new Error("provider error");
  const rows = engine === "anysearch" ? obj(data.data).results : engine === "firecrawl" ? obj(data.data).web
    : engine === "you" ? obj(data.results).web : engine === "brave" ? obj(data.web).results : engine === "serper" ? data.organic : data.results;
  if (!Array.isArray(rows)) throw new Error("invalid search response");
  return rows.slice(0, 60).flatMap((item) => {
    const row = obj(item);
    const url = resultUrl(engine, str(engine === "serper" ? row.link : row.url));
    const title = plain(row.title, 180);
    if (!url || !title) return [];
    const snippet = plain(engine === "exa" ? firstText(row.highlights) : engine === "you" ? firstText(row.snippets) || row.description
      : engine === "tavily" ? row.content : engine === "brave" || engine === "firecrawl" ? row.description : row.snippet, 320);
    const publishedAt = /^\d{4}-\d{2}-\d{2}\b|^\d{4}-\d{2}-\d{2}T/.exec(str(row.publishedDate ?? row.page_age ?? row.date))?.[0].slice(0, 10);
    return [{ url, title, snippet, ...(publishedAt ? { publishedAt } : {}) }];
  });
}
