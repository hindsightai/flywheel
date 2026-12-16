import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The MCP server's name inside the harness; the tool names the model sees are `mcp__<name>__<tool>`. */
export const AGENT_MCP_SERVER_NAME = "flywheel";

export interface McpServerSpec {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}

/**
 * The stdio MCP server the harnesses load; absolute paths so it works from any cwd. With FLYWHEEL_AGENT_MCP_BIN set (an
 * installed build) Node runs that bundle, because the file has no execute bit; otherwise Node runs the workspace's .mjs.
 */
export function agentMcpSpec(env: Record<string, string>, bin?: string | undefined): McpServerSpec {
  if (bin) return { name: AGENT_MCP_SERVER_NAME, command: process.execPath, args: [bin], env };
  const mjs = fileURLToPath(new URL("../../../../packages/agent-mcp/bin/flywheel-agent-mcp.mjs", import.meta.url));
  return { name: AGENT_MCP_SERVER_NAME, command: process.execPath, args: [mjs], env };
}

/**
 * One more MCP server a catalog role needs, as an entry of the claude MCP config. The executor resolves it from the
 * organization's connection, so a credential in it is a resolved value. It lives only in the 0600 file below.
 */
export type RoleMcpServer =
  | { type: "stdio"; command: string; args: string[]; env: Record<string, string> }
  | { type: "http"; url: string; headers: Record<string, string> };

/**
 * The `--mcp-config` document (`claude --help` accepts a file path or the JSON string; the path form is used, see
 * writeClaudeMcpConfig). A role server never takes the product's own name, so it cannot replace that server.
 */
export const claudeMcpConfigJson = (spec: McpServerSpec, role: Record<string, RoleMcpServer> = {}) => {
  const others = Object.fromEntries(Object.entries(role).filter(([name]) => name !== spec.name));
  return JSON.stringify({ mcpServers: { ...others, [spec.name]: { command: spec.command, args: spec.args, env: spec.env } } });
};

/**
 * The per-run FLYWHEEL_API_KEY travels in this document, so it is written to a 0600 file in a private temp dir and the path
 * goes on argv: the JSON-string form would show the key to `ps` and to the agent's own shell. The caller removes the
 * directory in `finally` when the run ends.
 */
export async function writeClaudeMcpConfig(spec: McpServerSpec, role: Record<string, RoleMcpServer> = {}): Promise<{ path: string; cleanup(): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), "flywheel-mcp-"));
  const path = join(dir, "mcp.json");
  await writeFile(path, claudeMcpConfigJson(spec, role), { mode: 0o600 });
  return { path, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/**
 * `codex exec -c mcp_servers.<name>.command=… -c …args=[…] -c …env_vars=[…]` with TOML-quoted values. `env_vars` names the
 * variables codex forwards to the server from its own environment (buildCodexEnv already puts the run's FLYWHEEL_* there), so the
 * per-run key never appears on argv. Verified against codex 0.145.0's config schema (`McpServerConfig { command, args, env,
 * env_vars, cwd, … }` in the binary's TOML field table); the live run in Task 14 used the inline `env` form.
 */
export function codexMcpOverrides(spec: McpServerSpec): string[] {
  const q = (s: string) => JSON.stringify(s); // TOML basic strings share JSON's escaping for our values
  return [
    "-c", `mcp_servers.${spec.name}.command=${q(spec.command)}`,
    "-c", `mcp_servers.${spec.name}.args=[${spec.args.map(q).join(",")}]`,
    "-c", `mcp_servers.${spec.name}.env_vars=[${Object.keys(spec.env).map(q).join(",")}]`,
  ];
}
