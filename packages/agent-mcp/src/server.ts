import { deliveryInputs, lookbackOperations } from "@hindsightai/shared";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CATALOG, liveTools } from "./catalog";
import { ApiCallError, createApiClient } from "./client";
import { dynamicTools, inputSchemaFor, toolNameOf } from "./dynamic";
import type { AgentMcpEnv } from "./env";

export const TOOL_PREFIX = "flywheel_";

/**
 * The built-in tools this agent may call. A tool whose claims the agent lacks is left out: the server refuses it on
 * every call, and an agent that sees it uses it. The Editor asked for GitHub with `request_access`, was refused for a
 * missing claim, and spent its run on the refusal.
 */
const replacedByDelivery = new Set(["write_deliverable", "create_work_product", "hand_over", "move_work_product"]);
export const toolsFor = (env: Pick<AgentMcpEnv, "claims"|"assignmentDelivery"|"lookback">, options: { includeStubs?: boolean } = {}) => {
  const tools = (options.includeStubs ? CATALOG : liveTools()).filter(tool =>
    env.lookback ? Object.hasOwn(lookbackOperations, tool.name) : env.assignmentDelivery ? !replacedByDelivery.has(tool.name) : !Object.hasOwn(deliveryInputs, tool.name)
  );
  const held = env.claims ?? null;
  return held === null ? tools : tools.filter((tool) => tool.claims.every((claim) => held.includes(claim)));
};

/**
 * The characters of the definitions of the built-in tools that these claims give: the name, the description and the
 * input schema of each tool, as the server lists them. A harness sends them to the model with each prompt of a run.
 * A tool of a connection is not counted. The server reads those tools at its start.
 */
export const toolDefinitionChars = (claims: readonly string[],assignmentDelivery=false, lookback=false): number =>
  toolsFor({ claims,assignmentDelivery,lookback }).reduce((sum, tool) => sum + TOOL_PREFIX.length + tool.name.length + tool.description.length + JSON.stringify(z.toJSONSchema(z.strictObject(tool.input), { target: "draft-7", io: "input" })).length, 0);

export function createAgentMcpServer(env: AgentMcpEnv, fetchImpl: typeof fetch = fetch, options: { includeStubs?: boolean } = {}): McpServer {
  const server = new McpServer({ name: "flywheel", version: "0.0.0" });
  const api = createApiClient(env, fetchImpl);
  let finishing = false;
  for (const tool of toolsFor(env, options)) {
    server.registerTool(`${TOOL_PREFIX}${tool.name}`, { title: tool.title, description: tool.description, inputSchema: z.strictObject(tool.input), annotations: { readOnlyHint: tool.sideEffect === "read", destructiveHint: false, openWorldHint: false } }, async (args: Record<string, unknown>) => {
      try {
        const parsed = z.strictObject(tool.input).parse(args ?? {});
        if (finishing) throw new Error("This review is closing.");
        if (tool.terminal) finishing = true;
        const result = await tool.call(parsed, api, env).catch(error => {
          if (tool.terminal) finishing = false;
          throw error;
        });
        return { content: [{ type: "text", text: JSON.stringify(result ?? { ok: true }, null, 2) }] };
      } catch (err) {
        // Every tool runs in try/catch so failures are text the model can read, never a protocol error.
        const body = err instanceof ApiCallError ? err.body : { error: { code: "tool_failed", message: err instanceof Error ? err.message : String(err) } };
        return { content: [{ type: "text", text: JSON.stringify(body, null, 2) }], isError: true };
      }
    });
  }
  return server;
}

/**
 * The real entry point. The static catalog first, then whatever the agent may use, skipping any connector name that
 * would shadow a built-in: a tool called `me` from a connector must never be the one the model reaches for.
 *
 * The list is not a second opinion about what is allowed. It is `GET /api/v1/agents/me/tools`, which is the same
 * profile-and-grant computation `POST …/tools/{name}/call` runs before it decides, so a tool the agent can see is a
 * tool the server was willing to consider, and a tool it cannot see would have been refused anyway.
 */
export async function createAgentMcpServerAsync(env: AgentMcpEnv, fetchImpl: typeof fetch = fetch, options: { includeStubs?: boolean } = {}): Promise<McpServer> {
  const server = createAgentMcpServer(env, fetchImpl, options);
  if (env.lookback) return server;
  const taken = new Set(toolsFor(env, options).map((t) => `${TOOL_PREFIX}${t.name}`));
  for (const tool of await dynamicTools(env, fetchImpl)) {
    const name = toolNameOf(tool);
    if (taken.has(name)) continue;
    taken.add(name);
    server.registerTool(name, { title: tool.title, description: tool.description, inputSchema: inputSchemaFor(tool.inputSchema), annotations: { readOnlyHint: tool.readOnly, destructiveHint: false, openWorldHint: true } }, async (args: Record<string, unknown>) => {
      try {
        const result = await tool.call(args ?? {}, fetchImpl);
        return { content: [{ type: "text" as const, text: JSON.stringify(result ?? { ok: true }, null, 2) }] };
      } catch (err) {
        // The server already wrote the sentence; it is the text, not a JSON envelope, because a refusal an agent
        // reads has to say plainly what was refused and what would be allowed.
        return { content: [{ type: "text" as const, text: err instanceof Error ? err.message : String(err) }], isError: true };
      }
    });
  }
  return server;
}
