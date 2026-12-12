import type { Context } from "@deepseek-ai/cordis";
import { textOutput } from "@qianji/tools";
import { checkToolCall, pathInspector } from "./guard.ts";
import { compilePolicy, type PluginConfig } from "./policy.ts";
export type { PluginConfig } from "./policy.ts";

export const name = "cc-safety-net";
export const inject = ["tools"];

export interface PathPolicyService {
  /** A reason is an additional denial; undefined never grants permission. */
  check(path: string, cwd: string): string | undefined;
}

export function apply(ctx: Context, config: PluginConfig = {}): void {
  if (config.enabled === false) return;
  const policy = compilePolicy(config);
  let active = true;
  const pathPolicy: PathPolicyService = Object.freeze({
    check(path: string, cwd: string) {
      return active ? pathInspector(policy, cwd, false)(path) : undefined;
    },
  });
  const unprovide = ctx.provide("ccSafetyNetPathPolicy", pathPolicy);
  ctx.effect(() => () => {
    active = false;
    unprovide();
  });
  // pre-execute is a bail chain: permissions or a rewriter may answer first.
  // Inspect the effective arguments after that chain without granting permission,
  // resubmitting the call, or altering any arguments.
  ctx.on("tools/execute", async (call, env, next) => {
    const decision = checkToolCall(call, policy, env.cwd);
    return decision ? textOutput(`Denied: ${decision.reason}`, true) : next();
  });
}
