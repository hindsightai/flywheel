/**
 * `extraArgs` is typed by the operator into the harness form. A few flags would undo what the adapter guarantees (the
 * user's own login, the executor-owned session identity, the single MCP server, the permission posture), so they are
 * dropped together with the value they carry; everything else passes through in order.
 */
export function filterExtraArgs(extra: unknown, denied: readonly (string | RegExp)[], options: { configFlags?: readonly string[]; deniedConfigKeys?: RegExp } = {}): string[] {
  const args = Array.isArray(extra) ? extra.filter((a): a is string => typeof a === "string") : [];
  const isDenied = (token: string) => {
    const name = token.split("=")[0]!;
    return denied.some((d) => (typeof d === "string" ? name === d : d.test(name)));
  };
  const out: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    const next = args[i + 1];
    // `-c mcp_servers.x=…` (codex): the override and its flag go together.
    if (options.configFlags?.includes(a) && options.deniedConfigKeys && next !== undefined && options.deniedConfigKeys.test(next)) {
      i += 1;
      continue;
    }
    if (!isDenied(a)) {
      out.push(a);
      continue;
    }
    if (!a.includes("=") && next !== undefined && !next.startsWith("-")) i += 1; // the flag's own value goes with it
  }
  return out;
}

/**
 * claude: never --bare (drops the login); sessions and the MCP server are the executor's; no permission bypass by
 * typing. The tool lists are the adapter's too: the switches and the role harness write them, so a typed list could
 * neither widen what an agent may call nor undo a tool its role denies.
 */
export const CLAUDE_DENIED_ARGS: readonly (string | RegExp)[] = ["--bare", "--resume", "-r", "--continue", "-c", "--session-id", "--fork-session", "--mcp-config", "--strict-mcp-config", "--setting-sources", "--settings", "--allowedTools", "--allowed-tools", "--disallowedTools", "--disallowed-tools", "--tools", /^--dangerously-/];
/**
 * codex: `resume` is the executor's; no bypass by typing (which also covers `--dangerously-bypass-hook-trust`, the one
 * flag that would run the operator's hooks without their persisted trust); `-c mcp_servers.*` overrides are the
 * adapter's own (see CODEX_DENIED_CONFIG_KEYS); and `--ignore-user-config` is the adapter's isolation, not a preference
 * to retype — passing it twice is harmless but typing it here would suggest it is optional, which it is not.
 */
export const CODEX_DENIED_ARGS: readonly (string | RegExp)[] = ["resume", "--ignore-user-config", /^--dangerously-/];
export const CODEX_DENIED_CONFIG_KEYS = /^mcp_servers\./;
