import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { AgentRecall, AgentRecallResult } from "@hindsight-os/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { MemoryService } from "../services/memory";
import { errorResponse } from "./responses";

export interface AgentRecallRouteDeps {
  memory: Pick<MemoryService, "recallForAgent">;
  principal: PrincipalResolver;
}

/**
 * Part D1: `recall`. The agent searches its team's memory with a query. Tags of its team narrow the search. The route
 * is a POST because the query and the tags travel in the body. It changes nothing.
 */
const recallRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/recall",
  tags: ["Agent (memory)"],
  summary: "recall: the memories of the agent's team that answer a query, with their dates and tags, up to 2,000 tokens",
  request: { body: { required: true, content: { "application/json": { schema: AgentRecall } } } },
  responses: {
    200: { description: "The memories", content: { "application/json": { schema: AgentRecallResult } } },
    400: errorResponse("No query, or a tag that is not of the agent's team"),
    401: errorResponse("No agent key"),
    409: errorResponse("The agent is on no team"),
    502: errorResponse("Hindsight did not answer"),
  },
});

export function agentRecallRoutes(deps: AgentRecallRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(recallRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.memory.recallForAgent(p.companyId, p.agentId, c.req.valid("json")), 200);
  });
  return app;
}
