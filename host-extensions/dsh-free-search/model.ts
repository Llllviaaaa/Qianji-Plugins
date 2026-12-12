export const ENGINES = {
  duckduckgo: "DuckDuckGo HTML", "ddg-lite": "DuckDuckGo Lite", bing: "Bing",
  anysearch: "AnySearch", tavily: "Tavily", firecrawl: "Firecrawl", you: "You.com",
  brave: "Brave", serper: "Serper", exa: "Exa",
} as const;
export type Engine = keyof typeof ENGINES;
export type SearchMode = "auto" | "multi" | Engine;
export const ENGINE_IDS = Object.keys(ENGINES) as Engine[];
export const MAX_QUERY_CHARS = 240;
export const RPC = { status: "dsh_free_search.status", search: "dsh_free_search.search" } as const;
export const ID = "dsh-free-search";
export const SAFE = ["default", "strict", "moderate", "off"] as const;
export type Safe = typeof SAFE[number];
export const KEY_ENV: Partial<Record<Engine, string>> = {
  brave: "BRAVE_API_KEY", serper: "SERPER_API_KEY", exa: "EXA_API_KEY", tavily: "TAVILY_API_KEY",
  firecrawl: "FIRECRAWL_API_KEY", you: "YDC_API_KEY", anysearch: "ANYSEARCH_API_KEY",
};
export const REQUIRES_KEY: readonly Engine[] = ["brave", "serper", "exa"];
export const SAFE_ENGINES: readonly Engine[] = ["duckduckgo", "ddg-lite", "bing", "brave"];
export const DATE_ENGINES: readonly Engine[] = ["duckduckgo", "ddg-lite", "brave", "tavily", "firecrawl", "serper", "exa"];
export const EXACT_DATE_ENGINES: readonly Engine[] = ["brave", "tavily", "firecrawl", "serper", "exa"];
export interface Hit { title: string; url: string; snippet: string; publishedAt?: string; seenIn?: Engine[] }
export interface SearchResult { engine: Engine | null; engines: Engine[]; hits: Hit[]; notes: string[] }
export interface Filters { safeSearch?: Safe; days?: number; after?: string; domains?: string[]; excludeDomains?: string[]; engines?: Engine[] }
export interface PluginConfig {
  preferredEngine?: Engine;
  provider?: SearchMode;
  allowedEngines?: string;
  fallbackOrder?: string;
  fallback?: boolean;
  language?: "auto" | "zh" | "en";
  maxResults?: number;
  multiMaxEngines?: number;
  safeSearch?: Safe;
  blockedDomains?: string;
  slashCommands?: boolean;
  sidebarEntry?: boolean;
}
export interface EngineStatus {
  id: Engine; enabled: boolean; credential: "not-required" | "configured" | "missing" | "optional";
  cooldownUntil: number | null; last: "ok" | "empty" | "error" | null;
}
export function engineOf(value: unknown): Engine | undefined {
  const id = value === "ddg" ? "duckduckgo" : value;
  return typeof id === "string" && Object.hasOwn(ENGINES, id) ? id as Engine : undefined;
}
export function modeOf(value: unknown): SearchMode | undefined {
  return value === "auto" || value === "multi" ? value : engineOf(value);
}
export function engineList(raw: unknown): Engine[] {
  const items = typeof raw === "string" ? raw.split(/[\s,，]+/) : Array.isArray(raw) ? raw : [];
  return [...new Set(items.slice(0, 30).map(engineOf).filter((v): v is Engine => Boolean(v)))];
}
export function count(input: unknown, fallback: number, max = 10): number {
  return typeof input === "number" && Number.isSafeInteger(input) ? Math.max(1, Math.min(max, input)) : fallback;
}
export function normalizeDomain(raw: string): string | undefined {
  const domain = raw.toLowerCase().trim().replace(/^\*\./, "").replace(/\.$/, "");
  if (domain.length > 253 || !/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z](?:[a-z\d-]{0,61}[a-z\d])?$/.test(domain)) return;
  if (/(?:^|\.)(?:local|localhost|internal|lan|home|test|invalid|onion)$/.test(domain) || domain.endsWith(".home.arpa")) return;
  return domain;
}
export function parseDomains(value: unknown): string[] | undefined {
  if (value === undefined || value === "") return [];
  const items = typeof value === "string" && value.length <= 2048 ? value.trim().split(/[\s,，]+/).filter(Boolean) : value;
  if (!Array.isArray(items) || items.length > 12) return;
  const domains = items.map((v) => typeof v === "string" ? normalizeDomain(v) : undefined);
  if (domains.some((v) => !v)) return;
  return [...new Set(domains as string[])];
}
export function positiveDate(value: unknown, now: number): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms <= now && new Date(ms).toISOString().slice(0, 10) === value;
}
export function matchDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}
export function preferences(config: PluginConfig) {
  const preferred = engineOf(config.preferredEngine) ?? "duckduckgo";
  const legacy: Engine[] = config.fallback === false ? [preferred] : [preferred, preferred === "bing" ? "duckduckgo" : "bing", "ddg-lite"];
  const allowed = typeof config.allowedEngines === "string" ? engineList(config.allowedEngines) : legacy;
  const order = [...new Set([...engineList(config.fallbackOrder), preferred, ...allowed])].filter((id) => allowed.includes(id));
  return {
    allowed, order, provider: modeOf(config.provider) ?? "auto", fallback: config.fallback !== false,
    language: config.language === "zh" || config.language === "en" ? config.language : "auto" as const,
    maxResults: count(config.maxResults, 5), multiMaxEngines: count(config.multiMaxEngines, 3, 4),
    safeSearch: SAFE.includes(config.safeSearch as Safe) ? config.safeSearch as Safe : "default" as const,
    blockedDomains: parseDomains(config.blockedDomains), slashCommands: config.slashCommands !== false,
  };
}

export interface StatusSnapshot {
  provider: SearchMode; order: Engine[]; engines: EngineStatus[]; maxResults: number; multiMaxEngines: number; slashCommands: boolean;
}
export type SearchReply = { ok: true; result: SearchResult } | { ok: false; error: string };
export const PUBLIC_NOTICE = "只输入公开关键词。所选模式可能将同一关键词发送给多个已启用引擎；已配置的 API 账户可能计费。";

export function parseRequest(raw: unknown, defaultMode: SearchMode, defaultLimit: number, isSensitive: (value: string) => boolean, now = Date.now()) {
  const args = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const input = typeof args.query === "string" && args.query.length <= MAX_QUERY_CHARS ? args.query : "";
  const query = input.replace(/\s+/g, " ").trim();
  if (!query || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(input)) return { error: `请输入不超过 ${MAX_QUERY_CHARS} 字符的单行公开关键词。` };
  if (isSensitive(query) || /(?:\b(?:https?|file|ftp|ssh):\/\/|\b[\w.-]+@[\w.-]+\.[a-z]{2,}\b|\blocalhost\b|(?:^|[\s/:])(?:\d{1,3}\.){3}\d{1,3}(?=$|[^\d])|\b[\w.-]+\.(?:local|internal|lan|home|onion|home\.arpa)\b)/i.test(query)) return { error: "关键词可能含地址、凭据或非公开内容，未向外发送。请改用公开关键词。" };
  const mode = args.engine === undefined ? defaultMode : modeOf(args.engine);
  if (!mode) return { error: "未知搜索引擎。" };
  const safeSearch = args.safeSearch as Safe | undefined;
  if (safeSearch !== undefined && !SAFE.includes(safeSearch)) return { error: "未知安全搜索级别。" };
  const days = args.days;
  const after = args.after;
  if (days !== undefined && (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 3650)) return { error: "最近天数须为 1–3650 的整数。" };
  if (after !== undefined && !positiveDate(after, now)) return { error: "起始日期须是有效的过去或当前日期（YYYY-MM-DD）。" };
  if (days !== undefined && after !== undefined) return { error: "最近天数和绝对起始日期只能二选一。" };
  const domains = parseDomains(args.domains);
  const excludeDomains = parseDomains(args.excludeDomains);
  if (!domains || !excludeDomains) return { error: "域名筛选只接受最多 12 个公开域名，不得包含 URL、端口和路径。" };
  if ([...domains, ...excludeDomains].some(isSensitive)) return { error: "域名筛选可能含凭据，未向外发送。" };
  let engines: Engine[] | undefined;
  if (args.engines !== undefined) {
    if (mode !== "multi" || !Array.isArray(args.engines) || !args.engines.length || args.engines.length > 4 || !args.engines.every((e) => engineOf(e))) return { error: "引擎列表只用于 Multi，须指定 1–4 个有效引擎。" };
    engines = engineList(args.engines);
  }
  return { query, mode, limit: count(args.limit, defaultLimit), filters: { safeSearch, domains, excludeDomains, engines, days: typeof days === "number" ? days : undefined, after: typeof after === "string" ? after : undefined } satisfies Filters };
}

// Only native non-secret fields may be round-tripped through plugin.configure.
export function publicConfig(raw: Record<string, unknown> | PluginConfig | undefined): PluginConfig {
  const c = raw ?? {};
  const safe: PluginConfig = {};
  const provider = modeOf(c.provider);
  const preferred = engineOf(c.preferredEngine);
  if (provider) safe.provider = provider;
  if (preferred) safe.preferredEngine = preferred;
  if (typeof c.allowedEngines === "string") safe.allowedEngines = engineList(c.allowedEngines).join(",");
  if (typeof c.fallbackOrder === "string") safe.fallbackOrder = engineList(c.fallbackOrder).join(",");
  if (typeof c.fallback === "boolean") safe.fallback = c.fallback;
  if (typeof c.sidebarEntry === "boolean") safe.sidebarEntry = c.sidebarEntry;
  if (typeof c.slashCommands === "boolean") safe.slashCommands = c.slashCommands;
  if (c.language === "auto" || c.language === "zh" || c.language === "en") safe.language = c.language;
  if (typeof c.maxResults === "number") safe.maxResults = count(c.maxResults, 5);
  if (typeof c.multiMaxEngines === "number") safe.multiMaxEngines = count(c.multiMaxEngines, 3, 4);
  if (typeof c.safeSearch === "string" && SAFE.includes(c.safeSearch as Safe)) safe.safeSearch = c.safeSearch as Safe;
  const domains = parseDomains(c.blockedDomains);
  if (typeof c.blockedDomains === "string" && domains) safe.blockedDomains = domains.join(",");
  return safe;
}
