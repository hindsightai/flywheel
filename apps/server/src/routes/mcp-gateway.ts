import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { McpJsonRpcRequest, McpJsonRpcResponse, type AgentTool, type AgentToolResult } from "@hindsight-os/shared";
import { parseBearer } from "../auth/agent-keys";
import type { AppEnv } from "../env";
import type { ToolGatewaysService } from "../services/tool-gateways";
import { errorResponse } from "./responses";

const tags = ["MCP gateway"];

/**
 * The header a streamable-HTTP MCP client carries its session in. Spelled as the protocol spells it, because this
 * is the one surface in the codebase whose names are not ours to choose.
 */
const SESSION_HEADER = "mcp-session-id";

/** The protocol revision this door speaks. Answered in `initialize`, recorded on the session. */
const PROTOCOL_VERSION = "2025-06-18";

const PublicIdParam = z.object({ publicId: z.string().min(3).max(80) });

/**
 * One POST, every method. MCP over streamable HTTP is JSON-RPC in a request body, so this is deliberately a single
 * route rather than one per method: an assistant discovers the door, not the verbs, and a client that sent
 * `tools/list` to a URL that only accepted `tools/call` would have no way to find that out.
 *
 * It sits outside `/api/v1` on purpose. `agentSurfaceGuard` closes `/api/v1/*` to anything but an operator or an
 * agent key by default, and a gateway token is neither — it is a third credential, verified here and nowhere else.
 */
const postRoute = createRoute({
  method: "post",
  path: "/mcp/gateways/{publicId}",
  tags,
  summary: "The MCP door an outside assistant speaks to: initialize, tools/list, tools/call",
  request: { params: PublicIdParam, body: { required: true, content: { "application/json": { schema: McpJsonRpcRequest } } } },
  responses: {
    200: { description: "The JSON-RPC answer", content: { "application/json": { schema: McpJsonRpcResponse } } },
    202: { description: "A notification was accepted; JSON-RPC expects no answer to one" },
    401: errorResponse("No bearer token, or the gateway did not accept it"),
  },
});

/**
 * A GET is what a browser does to a URL somebody pasted, and what an MCP client does to open a server-sent-events
 * stream. We serve neither: one POST carries a whole request and its answer, so the honest reply is 405 naming the
 * method that works, rather than a 404 that reads as "wrong URL" to an operator checking their copy-paste.
 */
const getRoute = createRoute({
  method: "get",
  path: "/mcp/gateways/{publicId}",
  tags,
  summary: "Not a streaming endpoint: POST a JSON-RPC request instead",
  request: { params: PublicIdParam },
  responses: { 405: { description: "Use POST" } },
});

/** A tool as MCP names it. Our `riskLevel` and `connectionName` ride in `_meta`, where a client may ignore them. */
const asMcpTool = (tool: AgentTool) => ({
  name: tool.name,
  title: tool.title,
  description: tool.description,
  inputSchema: tool.inputSchema,
  _meta: { "hindsight-os/riskLevel": tool.riskLevel, "hindsight-os/connection": tool.connectionName },
});

/**
 * Our answer, as MCP's `tools/call` result.
 *
 * A refusal, a rate limit, an upstream failure and a call waiting on the operator are all `isError: true` with the
 * sentence as the content — never a JSON-RPC error. That is the protocol's own distinction and it happens to be
 * ours too (`AgentToolResult.status` is the whole answer): a JSON-RPC error means the request was malformed, and a
 * tool that said no was not malformed. The assistant reads the sentence and does something else, which is exactly
 * what an agent does with the same sentence.
 *
 * On success the upstream result is passed through when it already looks like an MCP tool result, because it came
 * from an MCP server and re-wrapping it would hide the structure the client wants. Anything else is handed over as
 * text, which is the one shape every client renders.
 */
function asMcpResult(result: AgentToolResult): Record<string, unknown> {
  if (result.status === "waiting") return { content: [{ type: "text", text: JSON.stringify(result) }], isError: false };
  if (result.status !== "ok") return { content: [{ type: "text", text: result.message }], isError: true };
  const value = result.result;
  if (value !== null && typeof value === "object" && Array.isArray((value as { content?: unknown }).content)) return value as Record<string, unknown>;
  return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value ?? null) }], isError: false };
}

export function mcpGatewayRoutes(deps: { toolGateways: ToolGatewaysService }) {
  const app = new OpenAPIHono<AppEnv>();

  app.openapi(getRoute, async (c) => {
    c.header("allow", "POST");
    return c.body(null, 405);
  });

  app.openapi(postRoute, async (c) => {
    const { publicId } = c.req.valid("param");
    const { id, method, params } = c.req.valid("json");
    // Authenticated before the method is even looked at: an unaccepted token learns nothing about what this
    // gateway offers, not even whether the method it tried exists.
    const caller = await deps.toolGateways.authenticate(publicId, parseBearer(c.req.header("authorization")));
    const sessionId = c.req.header(SESSION_HEADER) ?? null;
    const envelope = { jsonrpc: "2.0" as const, id };

    if (method === "initialize") {
      const client = (params.clientInfo ?? {}) as { name?: unknown; version?: unknown };
      const opened = await deps.toolGateways.openSession(caller, {
        name: typeof client.name === "string" ? client.name : "",
        protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : PROTOCOL_VERSION,
      });
      c.header("mcp-session-id", opened.sessionId);
      return c.json(
        {
          ...envelope,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            // Tools and nothing else. A gateway is the tool layer; it has no resources and no prompts to offer,
            // and declaring capabilities we do not have would have clients asking for them.
            capabilities: { tools: {} },
            serverInfo: { name: `Hindsight-OS: ${caller.gatewayName}`, version: "1" },
          },
        },
        200,
      );
    }

    await deps.toolGateways.touchSession(caller, sessionId);

    // A notification has no id and expects no answer. 202 is what the streamable-HTTP transport asks for.
    if (method.startsWith("notifications/")) return c.body(null, 202);

    if (method === "ping") return c.json({ ...envelope, result: {} }, 200);

    if (method === "tools/list") {
      const tools = await deps.toolGateways.listTools(caller);
      return c.json({ ...envelope, result: { tools: tools.map(asMcpTool) } }, 200);
    }

    if (method === "tools/call") {
      const name = typeof params.name === "string" ? params.name : "";
      const args = params.arguments !== null && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? (params.arguments as Record<string, unknown>) : {};
      if (!name) return c.json({ ...envelope, error: { code: -32602, message: "tools/call needs a tool name" } }, 200);
      return c.json({ ...envelope, result: asMcpResult(await deps.toolGateways.callTool(caller, name, args)) }, 200);
    }

    return c.json({ ...envelope, error: { code: -32601, message: `This gateway does not implement ${method}` } }, 200);
  });

  return app;
}
