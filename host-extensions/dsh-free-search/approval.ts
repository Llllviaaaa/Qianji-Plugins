import { ENGINES, type Engine } from "./model.ts";
import type { Disclosure } from "./search.ts";

export const SEARCH_APPROVAL_TITLE = "确认发送公开搜索关键词";
export const SEARCH_APPROVAL_MS = 60_000;
const PROVIDER_DOMAIN_FILTERS: readonly Engine[] = ["tavily", "exa"];
type Confirm = (sessionId: string | undefined, title: string, message: string, signal: AbortSignal) => Promise<boolean>;

export function approveSearch(confirm: Confirm, sessionId: string | undefined, signal: AbortSignal, timeoutMs = SEARCH_APPROVAL_MS) {
  return async (data: Disclosure): Promise<boolean> => {
    const approval = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    if (approval.aborted) return false;
    const filterProviders = data.engines.filter((id) => PROVIDER_DOMAIN_FILTERS.includes(id));
    const list = (items: string[]) => items.length ? items.join("、") : "无";
    const message = [
      `公开关键词：${data.query}`,
      `可能接收的引擎：${list(data.engines.map((id) => ENGINES[id]))}`,
      `只保留域名：${list(data.includes)}`,
      `排除域名（含设置中的排除项）：${list(data.excludes)}`,
      filterProviders.length ? `${list(filterProviders.map((id) => ENGINES[id]))} 还会收到本次请求的域名筛选条件；永久排除设置仅在本地应用。` : "域名筛选仅在本地应用。",
      "只批准你愿意公开的内容。配置的 API 账户可能计费。",
    ].join("\n");
    let stop: () => void = () => {};
    const aborted = new Promise<false>((resolve) => {
      stop = () => resolve(false);
      approval.addEventListener("abort", stop, { once: true });
    });
    try {
      const approved = await Promise.race([confirm(sessionId, SEARCH_APPROVAL_TITLE, message, approval), aborted]);
      return approved === true && !approval.aborted;
    } catch { return false; }
    finally { approval.removeEventListener("abort", stop); }
  };
}
