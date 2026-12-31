import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AgentConnections, AgentToolCall, AgentToolList, AgentToolResult, ConnectorKindKey } from "@hindsightai/shared";
import { requireAgentPrincipal, requireRun, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { ConnectionReachService } from "../services/connection-reach";
import type { ToolInvocationsService } from "../services/tool-invocations";
import type { TrustService } from "../services/trust";
import { errorResponse } from "./responses";

const tags = ["Agent (self)"];

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/tools",
  tags,
  summary: "The tools this agent may call, with the schema its harness needs",
  responses: { 200: { description: "Tools", content: { "application/json": { schema: AgentToolList } } }, 401: errorResponse("No or invalid agent key"), 403: errorResponse("Missing claim") },
});

/** §6.1: the connections this agent can reach. With a kind, also every tool of the kind and its ways. */
const connectionsRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/connections",
  tags,
  summary: "The connections this agent can reach, each with its tools and how the organization connected it",
  request: { query: z.object({ kind: ConnectorKindKey.optional() }) },
  responses: { 200: { description: "Connections", content: { "application/json": { schema: AgentConnections } } }, 401: errorResponse("No or invalid agent key"), 403: errorResponse("Missing claim") },
});

/**
 * `{name}` is the harness-facing name (`notion__search_pages`), not a uuid. The agent allowlist's `:id` slot only
 * matches uuids, so this route is reachable only through the `ALL /api/v1/agents/me/*` prefix entry — which is
 * what `agent-surface.test.ts` asserts, in both directions.
 */
const callRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/tools/{name}/call",
  tags,
  summary: "Call one tool inside the bound run: the server decides, resolves the credential, calls, redacts and records",
  request: { params: z.object({ name: z.string().min(1).max(200) }), body: { required: true, content: { "application/json": { schema: AgentToolCall } } } },
  responses: {
    200: { description: "The result, or one sentence saying why there is none", content: { "application/json": { schema: AgentToolResult } } },
    409: errorResponse("The connection changed or the take request ID conflicts with a previous request"),
    401: errorResponse("No agent key, or no run id header"),
    403: errorResponse("Missing claim"),
  },
});

export interface AgentToolRouteDeps {
  principal: PrincipalResolver;
  toolInvocations: ToolInvocationsService;
  connectionReach: Pick<ConnectionReachService, "listForAgent">;
  /** The outer fence. No claim, no invocation row: `decideToolAccess` is never reached. */
  trust: Pick<TrustService, "requireClaims">;
}

export function agentToolRoutes(deps: AgentToolRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();

  // No run required: a harness lists its tools before a run binds, and listing changes nothing.
  app.openapi(listRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["tools:read"]);
    return c.json({ items: await deps.toolInvocations.listForAgent(p.companyId, p.agentId) }, 200);
  });

  app.openapi(connectionsRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["tools:read"]);
    return c.json(await deps.connectionReach.listForAgent(p.companyId, p.agentId, c.req.valid("query").kind ?? null), 200);
  });

  app.openapi(createRoute({
    method: "get", path: "/api/v1/agents/me/tools/takes/{invocationId}", tags,
    summary: "Fetch the completed audio and timing for this agent’s narration",
    request: { params: z.object({ invocationId: z.uuid() }) },
    responses: { 200: { description: "Timed audio", content: { "application/json": { schema: z.object({
      audio_base64: z.string(), alignment: z.object({ characters: z.array(z.string()),
        character_start_times_seconds: z.array(z.number()), character_end_times_seconds: z.array(z.number()) }),
    }) } } }, 404: errorResponse("Take unavailable") },
  }), async c => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.requireClaims(p, ["tools:use"]);
    const bytes = await deps.toolInvocations.downloadTake(p, c.req.valid("param").invocationId);
    c.header("Cache-Control", "no-store");
    return c.json(JSON.parse(bytes.toString("utf8")), 200);
  });

  app.openapi(callRoute, async (c) => {
    // A run is required, and that is not ceremony: an invocation with nothing to audit it against is not an
    // invocation. `requireRun` answers 401 before any row is written.
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.requireClaims(p, ["tools:use"]);
    const result = await deps.toolInvocations.invoke({
      companyId: p.companyId,
      agentId: p.agentId,
      runId: p.runId,
      taskId: p.taskId,
      name: c.req.valid("param").name,
      arguments: c.req.valid("json").arguments,
      clientRequestId: c.req.valid("json").clientRequestId,
      expectedConnectionId: c.req.valid("json").expectedConnectionId,
      deliveryWorkProductId: c.req.valid("json").deliveryWorkProductId,
    });
    // Always 200: a refusal, a rate limit and an upstream failure are all things the model reads and acts on, not
    // protocol errors. The status field is the whole answer.
    return c.json(result, 200);
  });

  return app;
}
