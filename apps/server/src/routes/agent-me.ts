import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { AgentInbox, AgentMe, Task, TaskCheckout } from "@hindsight-os/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { AgentApiService } from "../services/agent-api";
import { IdParam } from "./params";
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

const checkoutRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/tasks/{id}/checkout",
  tags,
  summary: "Check a task out inside the calling run: it becomes the agent's and moves to in progress",
  request: { params: IdParam },
  responses: { 200: { description: "Checked out", content: { "application/json": { schema: TaskCheckout } } }, 401: errorResponse("No agent key or no run id"), 404: errorResponse("Task not found"), 409: errorResponse("Checked out by another agent, closed, or blocked") },
});
const releaseRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/tasks/{id}/release",
  tags,
  summary: "Give a task back: in-progress returns to todo and the assignee is cleared unless the task is finished",
  request: { params: IdParam },
  responses: { 200: { description: "Released", content: { "application/json": { schema: Task } } }, 401: errorResponse("No agent key"), 404: errorResponse("Task not found"), 409: errorResponse("Not the assignee") },
});

export function agentMeRoutes(deps: { principal: PrincipalResolver; agentApi: AgentApiService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(meRoute, async (c) => c.json(await deps.agentApi.me(await requireAgentPrincipal(deps.principal, c)), 200));
  app.openapi(inboxRoute, async (c) => c.json(await deps.agentApi.inbox(await requireAgentPrincipal(deps.principal, c)), 200));
  app.openapi(checkoutRoute, async (c) => c.json(await deps.agentApi.checkout(await requireAgentPrincipal(deps.principal, c), c.req.valid("param").id), 200));
  app.openapi(releaseRoute, async (c) => c.json(await deps.agentApi.release(await requireAgentPrincipal(deps.principal, c), c.req.valid("param").id), 200));
  return app;
}
