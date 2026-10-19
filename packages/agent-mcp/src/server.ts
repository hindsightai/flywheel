import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CATALOG, liveTools } from "./catalog";
import { ApiCallError, createApiClient } from "./client";
import type { AgentMcpEnv } from "./env";

export const TOOL_PREFIX = "hos_";

export function createAgentMcpServer(env: AgentMcpEnv, fetchImpl: typeof fetch = fetch, options: { includeStubs?: boolean } = {}): McpServer {
  const server = new McpServer({ name: "hindsight-os", version: "0.0.0" });
  const api = createApiClient(env, fetchImpl);
  for (const tool of options.includeStubs ? CATALOG : liveTools()) {
    server.registerTool(`${TOOL_PREFIX}${tool.name}`, { title: tool.title, description: tool.description, inputSchema: tool.input, annotations: { readOnlyHint: tool.sideEffect === "read", destructiveHint: false, openWorldHint: false } }, async (args: Record<string, unknown>) => {
      try {
        const parsed = z.object(tool.input).parse(args ?? {});
        const result = await tool.call(parsed, api, env);
        return { content: [{ type: "text", text: JSON.stringify(result ?? { ok: true }, null, 2) }] };
      } catch (err) {
        // Paperclip wraps every tool in try/catch so failures are text the model can read, never a protocol error.
        const body = err instanceof ApiCallError ? err.body : { error: { code: "tool_failed", message: err instanceof Error ? err.message : String(err) } };
        return { content: [{ type: "text", text: JSON.stringify(body, null, 2) }], isError: true };
      }
    });
  }
  return server;
}
