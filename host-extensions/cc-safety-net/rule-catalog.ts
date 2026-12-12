// Literal path signatures adapted from the pinned MIT rule catalog; see NOTICE.md.
const CLI_FILE_SUFFIXES = [
  ".gemini/oauth_creds.json", ".gemini/mcp-oauth-tokens.json", ".gemini/a2a-oauth-tokens.json",
  ".gemini/gemini-credentials.json", ".copilot/config.json", ".kimi-code/server.token",
  ".local/share/opencode/mcp-auth.json", ".local/share/opencode/opencode.db",
  ".grok/mcp_credentials.json", ".factory/auth.encrypted", ".factory/auth.v2.file",
  ".factory/auth.v2.loginkeychain", ".local/share/devin/credentials.toml",
  ".codex/auth.json", ".claude/.credentials.json", ".pi/agent/auth.json",
];
const CLI_TREE_SUFFIXES = [
  ".codex/secrets", ".codex/.sandbox-secrets", ".copilot/mcp-oauth-config", ".copilot/mcp-secrets",
  ".kimi/mcp-oauth", ".local/share/devin/mcp/oauth", ".amp/oauth",
];
export function isCliCredential(parts: readonly string[]): boolean {
  const path = `/${parts.join("/")}`;
  return CLI_FILE_SUFFIXES.some((suffix) => path.endsWith(`/${suffix}`)) ||
    CLI_TREE_SUFFIXES.some((suffix) => `${path}/`.includes(`/${suffix}/`));
}
