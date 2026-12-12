import type { PluginConfigureParams, PluginInfo, PluginListParams, PluginListResult, PluginMutationResult } from "@qianji/protocol";
import type { Preferences } from "./dashboard.ts";
import { normalizePreferences, SETTINGS_ID } from "./interactions.ts";

type Catalog = {
  list(params: PluginListParams): Promise<PluginListResult>;
  configure(params: PluginConfigureParams): Promise<PluginMutationResult>;
};

function uniqueEntry(result: PluginListResult): PluginInfo | undefined {
  const matching = result.plugins.filter((entry) => entry.id === SETTINGS_ID);
  return matching.length === 1 ? matching[0] : undefined;
}

function isActive(entry?: PluginInfo): entry is PluginInfo {
  return Boolean(entry?.enabled && entry.status === "active" && !entry.error);
}

export async function savePreferences(catalog: Catalog, cwd: string, draft: Preferences, canSubmit: () => boolean = () => true): Promise<void> {
  const config = normalizePreferences(draft);
  const target = uniqueEntry(await catalog.list(cwd ? { workspace: cwd } : {}));
  if (!isActive(target) || !canSubmit()) throw new Error("No active settings target");

  const params: PluginConfigureParams = { id: SETTINGS_ID, config };
  if (target.tier === "workspace") {
    if (!cwd || target.workspace !== cwd) throw new Error("Workspace does not match");
    params.workspace = cwd;
  } else if (target.tier !== "user" || target.workspace !== undefined) {
    throw new Error("Unsupported install scope");
  }

  const reply = await catalog.configure(params);
  const applied = reply.plugin ?? uniqueEntry(reply);
  if (!isActive(applied) || applied.id !== SETTINGS_ID || applied.tier !== target.tier || applied.workspace !== params.workspace
    || Object.entries(config).some(([key, value]) => applied.config?.[key] !== value)) {
    throw new Error("Settings response does not match the requested effective configuration");
  }
}
