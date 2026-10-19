import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { AgentInbox, AgentMe } from "@hindsight-os/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { AgentApiService } from "../services/agent-api";
import { errorResponse } from "./responses";

const tags = ["Agent (self)"];

const meRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me",
  tags,
  summary: "The calling agent: identity, charter, the run it is bound to, and its claims",
  responses: { 200: { description: "Me", content: { "application/json": { schema: AgentMe } } }, 401: errorResponse("No or invalid agent key") },
});

const inboxRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/inbox",
  tags,
  summary: "The agent's assigned todo and in-progress tasks with open subtasks, blockers, and the reason each is not moving",
  responses: { 200: { description: "Inbox", content: { "application/json": { schema: AgentInbox } } }, 401: errorResponse("No or invalid agent key") },
});

export function agentMeRoutes(deps: { principal: PrincipalResolver; agentApi: AgentApiService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(meRoute, async (c) => c.json(await deps.agentApi.me(await requireAgentPrincipal(deps.principal, c)), 200));
  app.openapi(inboxRoute, async (c) => c.json(await deps.agentApi.inbox(await requireAgentPrincipal(deps.principal, c)), 200));
  return app;
}
