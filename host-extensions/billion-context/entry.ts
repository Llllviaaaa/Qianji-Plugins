import type { PluginConfigureParams, PluginInfo, PluginListParams, PluginListResult, PluginMutationResult } from "@qianji/protocol";
import { normalizeConfig, SETTINGS_ID, type PluginConfig } from "./config.ts";

// The host query may retain cached data while a different bound session loads.
export function scopedStatus<T extends { sessionId: string | null }>(sessionId: string, status: T | undefined): T | undefined {
  return status?.sessionId === sessionId ? status : undefined;
}

type SettingsRpc = {
  list: (args: PluginListParams) => Promise<PluginListResult>;
  configure: (args: PluginConfigureParams) => Promise<PluginMutationResult>;
};
const active = (row: PluginInfo | undefined): row is PluginInfo =>
  !!row && row.id === SETTINGS_ID && row.enabled && row.status === "active" && !row.error;
function entry(list: PluginListResult): PluginInfo | undefined {
  const matches = list.plugins.filter((row) => row.id === SETTINGS_ID);
  return matches.length === 1 ? matches[0] : undefined;
}
const matchesConfig = (raw: Record<string, unknown> | undefined, prefs: Required<PluginConfig>) =>
  Object.entries(prefs).every(([key, value]) => raw?.[key] === value);

export async function savePreferences(rpc: SettingsRpc, cwd: string, initial: Required<PluginConfig>, draft: Required<PluginConfig>, live: () => boolean): Promise<void> {
  const target = entry(await rpc.list(cwd ? { workspace: cwd } : {}));
  if (!live() || !active(target) || !matchesConfig(normalizeConfig(target.config), initial)) throw new Error("Settings are stale or inactive");
  const config = normalizeConfig(draft);
  const params: PluginConfigureParams = { id: SETTINGS_ID, config: { ...config } };
  if (target.tier === "workspace" && cwd && target.workspace === cwd) params.workspace = target.workspace;
  else if (target.tier !== "user" || target.workspace !== undefined) throw new Error("Settings scope does not match");
  const result = await rpc.configure(params);
  const applied = result.plugin ?? entry(result);
  if (!active(applied) || applied.tier !== target.tier || applied.workspace !== params.workspace || !matchesConfig(applied.config, config)) {
    throw new Error("Settings did not take effect");
  }
}
