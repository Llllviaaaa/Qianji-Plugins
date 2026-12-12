import { posix, win32 } from "node:path";
import { homedir } from "node:os";

export interface PluginConfig {
  enabled?: boolean;
  level?: "standard" | "strict" | "paranoid";
  allowPaths?: string;
  denyPaths?: string;
  commandTools?: string;
}

export type CompiledPolicy = {
  strict: boolean;
  paranoid: boolean;
  invalid: boolean;
  allowPaths: string[];
  denyPaths: string[];
  commandTools: ReadonlySet<string>;
};

function lines(raw: unknown): string[] | undefined {
  if (raw === undefined) return [];
  if (typeof raw !== "string" || raw.length > 16384) return;
  const result = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (result.length > 128 || result.some((line) => /[\x00-\x1f\x7f]/.test(line))) return;
  return [...new Set(result)];
}

export function compilePolicy(config: PluginConfig = {}): CompiledPolicy {
  const allow = lines(config.allowPaths);
  const deny = lines(config.denyPaths);
  const tools = lines(config.commandTools);
  const literal = (entry: string) => !/[*?$%\[\]]/.test(entry);
  const invalid = !allow || !deny || !tools || !allow.every(literal) || !deny.every(literal) ||
    !tools.every((entry) => !/\s/.test(entry) && entry.length <= 256) ||
    (config.level !== undefined && !["standard", "strict", "paranoid"].includes(config.level));
  return {
    strict: config.level === "strict" || config.level === "paranoid",
    paranoid: config.level === "paranoid",
    invalid,
    allowPaths: allow ?? [], denyPaths: deny ?? [], commandTools: new Set(tools),
  };
}

export const DEFAULT_POLICY = compilePolicy();
export const TOOL_HOME = homedir();

function pathApi(base: string) {
  return /^[a-z]:|^[\\/]{2}/i.test(base) ? win32 : posix;
}

/** Lexical comparison only. Neither follows symlinks nor probes any path. */
export function absolutePath(path: string, cwd: string, home = TOOL_HOME): string | undefined {
  const api = pathApi(cwd);
  if (!api.isAbsolute(cwd) || !path || path.includes("\0")) return;
  path = path.replace(/^(?:Microsoft\.PowerShell\.Core\\)?FileSystem::/i, "");
  if (path === "~" || /^~[/\\]/.test(path)) {
    if (!api.isAbsolute(home)) return;
    path = `${home}${path.slice(1)}`;
  }
  if (api === win32) {
    // Drive-relative and device paths have different resolution semantics.
    if (/^[a-z]:(?![/\\])|^[/\\]{2}[?.][/\\]/i.test(path)) return;
    return api.resolve(cwd, path).replace(/\\/g, "/").split("/").map((part, i) => {
      if (i === 0 && /^[a-z]:$/i.test(part)) return part;
      return part.split(":", 1)[0].replace(/[. ]+$/, "");
    }).join("/").toLowerCase();
  }
  return api.resolve(cwd, path);
}

export function inTree(path: string, root: string): boolean {
  return path === root || path.startsWith(root.endsWith("/") ? root : `${root}/`);
}

export type PathPolicyMatch = "deny" | "allow" | undefined;

export function policyPathMatch(path: string, policy: CompiledPolicy, workspace: string): PathPolicyMatch {
  if (!policy.denyPaths.length && !policy.allowPaths.length) return;
  const absolute = absolutePath(path, workspace);
  if (!absolute) return;
  if (policy.denyPaths.some((entry) => {
    const target = absolutePath(entry, workspace);
    return target !== undefined && inTree(absolute, target);
  })) return "deny";
  const home = absolutePath(TOOL_HOME, workspace);
  if (policy.allowPaths.some((entry) => {
    const target = absolutePath(entry, workspace);
    // Exceptions are exact paths. Refuse to allow entire roots or the home directory.
    return absolute === target && target !== undefined && !/^(?:[a-z]:)?\/$|^\/\/[^/]+\/[^/]+\/?$/i.test(target) &&
      !(home && inTree(home, target));
  })) return "allow";
}
