import type { PluginConfigureParams, PluginInfo, PluginListResult, PluginMutationResult, WorkspaceTrustListResult } from "@qianji/protocol";
import { ID, preferences, publicConfig, type Engine, type PluginConfig, type SearchMode } from "./model.ts";

export const MAIN_PAGE = `${ID}-main`;
export const PAGE_LABEL = "免费搜索";

interface EntryServices {
  rpc: <T>(method: string, params?: Record<string, unknown>) => Promise<T>;
  openPage: (id: string) => boolean;
  openSettings: (id: string) => boolean;
}

// Match the Desktop scope to the Host's workspace root without accepting a
// descendant, alias, or another directory. Trust itself is checked by Host.
function workspaceKey(value: string | undefined) {
  if (!value) return undefined;
  const normalized = value.replace(/\\/g, "/").replace(/^([a-z]):/i, (_, drive: string) => `${drive.toUpperCase()}:`);
  return normalized === "/" || /^[A-Z]:\/$/.test(normalized) ? normalized : normalized.replace(/\/+$/, "");
}

export function createEntryActions({ rpc, openPage, openSettings }: EntryServices) {
  async function effectiveEntry(cwd: string): Promise<PluginInfo> {
    const listed = await rpc<PluginListResult>("plugin.list", cwd ? { workspace: cwd } : undefined);
    const entry = listed.plugins.find((plugin) => plugin.id === ID);
    if (!entry || entry.status !== "active" || entry.error) throw new Error("插件未加载。");
    return entry;
  }

  async function configure(cwd: string, source: PluginInfo, config: PluginConfig) {
    let workspace: string | undefined;
    if (source.tier === "workspace") {
      if (!cwd || !source.workspace || workspaceKey(cwd) !== workspaceKey(source.workspace)) throw new Error("当前工作区与插件作用域不一致。");
      const trust = await rpc<WorkspaceTrustListResult>("workspace.trust.list", { workspace: cwd });
      if (trust.current?.trusted !== true || workspaceKey(trust.current.workspace) !== workspaceKey(source.workspace)) throw new Error("当前工作区未受信任。");
      workspace = source.workspace;
    } else if (source.tier !== "user") throw new Error("无法确定插件配置作用域。");
    const params = { id: ID, config: { ...publicConfig(config) }, ...(workspace ? { workspace } : {}) } satisfies PluginConfigureParams;
    const result = await rpc<PluginMutationResult>("plugin.configure", params);
    const entry = result?.plugin ?? result?.plugins?.find((item) => item.id === ID);
    const saved = entry?.config;
    if (!entry || entry.id !== ID || entry.tier !== source.tier || workspaceKey(entry.workspace) !== workspaceKey(workspace)
      || entry.status !== "active" || entry.error || !saved
      || Object.entries(params.config).some(([key, value]) => !Object.hasOwn(saved, key) || saved[key] !== value)) {
      throw new Error("保存未生效；请刷新后重试。");
    }
  }

  async function saveConfig(cwd: string, config: PluginConfig) {
    await configure(cwd, await effectiveEntry(cwd), config);
  }

  async function switchMode(cwd: string, mode: SearchMode) {
    const entry = await effectiveEntry(cwd);
    const config = publicConfig(entry.config);
    // Recheck the allowlist against the current host entry, not the open picker snapshot.
    if (mode !== "auto" && mode !== "multi" && !preferences(config).allowed.includes(mode)) throw new Error("此引擎未启用。");
    await configure(cwd, entry, { ...config, provider: mode });
  }

  return { openSearch: () => openPage(MAIN_PAGE) || openSettings(ID), saveConfig, switchMode };
}

export function moveEngine(order: Engine[], id: Engine, to: number): Engine[] {
  const from = order.indexOf(id);
  if (!Number.isInteger(to) || to < 0 || to >= order.length || from < 0 || from === to) return order;
  const next = order.slice();
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}
