import { fileURLToPath } from "node:url";

export interface McpServerSpec {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}

/**
 * The stdio MCP server the harnesses load; absolute paths so it works from any cwd. With HOS_AGENT_MCP_BIN set (an
 * installed build, P1's installer) the binary runs directly; otherwise the workspace's .mjs is run through tsx.
 */
export function agentMcpSpec(env: Record<string, string>, bin?: string | undefined): McpServerSpec {
  if (bin) return { name: "hindsight_os", command: bin, args: [], env };
  const mjs = fileURLToPath(new URL("../../../../packages/agent-mcp/bin/hos-agent-mcp.mjs", import.meta.url));
  return { name: "hindsight_os", command: process.execPath, args: [mjs], env };
}
/** `claude --mcp-config '<json>'` accepts the JSON string form (verified in `claude --help`). */
export const claudeMcpConfigJson = (spec: ReturnType<typeof agentMcpSpec>) => JSON.stringify({ mcpServers: { [spec.name]: { command: spec.command, args: spec.args, env: spec.env } } });
/** `codex exec -c mcp_servers.<name>.command=… -c …args=[…] -c …env={…}` with TOML-quoted values. */
export function codexMcpOverrides(spec: ReturnType<typeof agentMcpSpec>): string[] {
  const q = (s: string) => JSON.stringify(s); // TOML basic strings share JSON's escaping for our values
  return [
    "-c", `mcp_servers.${spec.name}.command=${q(spec.command)}`,
    "-c", `mcp_servers.${spec.name}.args=[${spec.args.map(q).join(",")}]`,
    "-c", `mcp_servers.${spec.name}.env={${Object.entries(spec.env).map(([k, v]) => `${k}=${q(v)}`).join(",")}}`,
  ];
}
