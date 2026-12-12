import type { SearchLimit, SearchOptions, SearchResult } from "./protocol.ts";

export const MAX_VISIBLE_HITS = 800;
export const LIMIT_LABEL: Record<SearchLimit, string> = {
  directories: "目录数", entries: "条目数", files: "文件数", depth: "递归深度",
  matches: "结果数", partial_directory: "目录分页", partial_file: "文件字节数", time: "单批耗时",
};
export const SEARCH_LABEL: Record<SearchOptions["mode"], string> = {
  name: "文件 / 目录名", files: "文件名", directories: "目录名", content: "文本内容",
};
export interface SearchHistory extends SearchResult {
  totalHits: number;
  batches: number;
}

export function appendBatch(previous: SearchHistory | null, batch: SearchResult): SearchHistory {
  // Entries and files split across batches are only counted on their first visit.
  const persistent = (previous?.limits ?? []).filter((limit) =>
    limit === "depth" || limit === "partial_file" || limit === "partial_directory");
  return {
    hits: [...(previous?.hits ?? []), ...batch.hits].slice(-MAX_VISIBLE_HITS),
    totalHits: (previous?.totalHits ?? 0) + batch.hits.length,
    batches: (previous?.batches ?? 0) + 1,
    directories: (previous?.directories ?? 0) + batch.directories,
    entries: (previous?.entries ?? 0) + batch.entries,
    files: (previous?.files ?? 0) + batch.files,
    skipped: (previous?.skipped ?? 0) + batch.skipped,
    limits: [...new Set([...persistent, ...batch.limits])],
    continuation: batch.continuation,
    remainingFiles: persistent.includes("partial_directory") || persistent.includes("depth") ? undefined : batch.remainingFiles,
  };
}
