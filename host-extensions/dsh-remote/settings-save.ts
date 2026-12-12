import type { PluginConfigureParams, PluginInfo, PluginListResult, PluginMutationResult } from "@qianji/protocol";
import { PLUGIN_ID } from "./entry-flow.ts";
import { RPC, type Reply } from "./protocol.ts";

type Request = <T>(method: string, params: Record<string, unknown>) => Promise<T>;
export type SaveResult = "invalid" | "stale" | "unconfirmed" | { count: number };

function effective(items: PluginInfo[], cwd: string) {
  const matches = items.filter((row) => row.id === PLUGIN_ID);
  if (matches.length !== 1) return;
  const row = matches[0];
  if (!row.enabled || row.status !== "active" || row.error) return;
  if (row.tier === "user" && !row.workspace) return { row };
  if (row.tier === "workspace" && cwd && row.workspace === cwd) return { row, workspace: cwd };
}

export async function saveRemoteSettings(request: Request, options: {
  cwd: string; initial: string; workspaces: string; live: () => boolean; onCommit?: () => void;
}): Promise<SaveResult> {
  const { cwd, initial, workspaces, live, onCommit } = options;
  if (!live()) return "stale";
  const checked = await request<Reply<{ count: number }>>(RPC.validateProfiles, { workspaces });
  if (!live()) return "stale";
  if (!checked.ok) return "invalid";
  const filter = cwd ? { workspace: cwd } : {};
  const found = effective((await request<PluginListResult>("plugin.list", filter)).plugins, cwd);
  if (!live() || !found || (found.row.config?.workspaces ?? "") !== initial) return "stale";
  const params: PluginConfigureParams = { id: PLUGIN_ID, config: { workspaces },
    ...(found.workspace ? { workspace: found.workspace } : {}) };
  onCommit?.();
  const result = await request<PluginMutationResult>("plugin.configure", { ...params });
  if (!live()) return "stale";
  // Mutation may return a broad list or an unrelated effective row. Read back
  // the actual live winner in the original workspace before reporting success.
  if (result.plugin && result.plugin.id !== PLUGIN_ID) return "unconfirmed";
  const after = effective((await request<PluginListResult>("plugin.list", filter)).plugins, cwd);
  if (!live()) return "stale";
  if (!after || after.row.tier !== found.row.tier || after.workspace !== found.workspace ||
      after.row.config?.workspaces !== workspaces) return "unconfirmed";
  return { count: checked.value.count };
}
