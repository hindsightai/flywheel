import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { AgentHireByAgent, AgentHireRequested, Approval, ApprovalComment, ApprovalCommentCreate, ApprovalCreate, ApprovalList, ApprovalResubmit, InteractionCreate, TaskInteraction } from "@hindsight-os/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { AgentService } from "../services/agents";
import type { ApprovalService } from "../services/approvals";
import type { InteractionService } from "../services/interactions";
import type { TrustService } from "../services/trust";
import { IdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Agent (governance)"];

const askRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/approvals",
  tags,
  summary: "Ask the operator to approve something; the linked tasks show that they are waiting",
  request: { body: { required: true, content: { "application/json": { schema: ApprovalCreate } } } },
  responses: {
    201: { description: "Requested", content: { "application/json": { schema: Approval } } },
    401: errorResponse("No agent key"),
    403: errorResponse("Missing claim"),
    404: errorResponse("Task not found"),
  },
});

const myApprovalsRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/approvals",
  tags,
  summary: "The approvals this agent asked for and where each stands",
  responses: { 200: { description: "Approvals", content: { "application/json": { schema: ApprovalList } } }, 401: errorResponse("No agent key"), 403: errorResponse("Missing claim") },
});

const resubmitRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/approvals/{id}/resubmit",
  tags,
  summary: "Send an approval back for a decision after a revision was asked for; only the requester may",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: ApprovalResubmit } } } },
  responses: {
    200: { description: "Pending again", content: { "application/json": { schema: Approval } } },
    401: errorResponse("No agent key"),
    403: errorResponse("Not the requester"),
    404: errorResponse("Not found"),
    409: errorResponse("Not awaiting a revision"),
  },
});

const commentRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/approvals/{id}/comments",
  tags,
  summary: "Answer a question the operator left on an approval",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: ApprovalCommentCreate } } } },
  responses: {
    201: { description: "Commented", content: { "application/json": { schema: ApprovalComment } } },
    401: errorResponse("No agent key"),
    403: errorResponse("Missing claim"),
    404: errorResponse("Not found"),
  },
});

const hireRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/hires",
  tags,
  summary: "Hire an agent for a role; it stays pending until the operator approves, and no key is returned",
  request: { body: { required: true, content: { "application/json": { schema: AgentHireByAgent } } } },
  responses: {
    201: { description: "Requested", content: { "application/json": { schema: AgentHireRequested } } },
    401: errorResponse("No agent key"),
    403: errorResponse("Missing claim"),
    404: errorResponse("Task not found"),
  },
});

const askQuestionRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/tasks/{id}/interactions",
  tags,
  summary: "Ask the operator a question, a confirmation, a set of verdicts, or to accept suggested tasks; the task shows that it is waiting",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: InteractionCreate } } } },
  responses: { 201: { description: "Asked", content: { "application/json": { schema: TaskInteraction } } }, 401: errorResponse("No agent key"), 404: errorResponse("Task not found") },
});

const withdrawRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/interactions/{id}/withdraw",
  tags,
  summary: "Take back a question you asked; the task stops waiting",
  request: { params: IdParam },
  responses: {
    200: { description: "Withdrawn", content: { "application/json": { schema: TaskInteraction } } },
    401: errorResponse("No agent key"),
    403: errorResponse("Not the agent that asked"),
    404: errorResponse("Not found"),
    409: errorResponse("Already answered"),
  },
});

export interface AgentGovernanceRouteDeps {
  principal: PrincipalResolver;
  approvals: ApprovalService;
  interactions: InteractionService;
  agents: AgentService;
  trust: TrustService;
}

/** The governance door: an agent key, no run. A run is bound only when the header happens to be there. */
export function agentGovernanceRoutes(deps: AgentGovernanceRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(askRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["governance:approvals:request"]);
    const body = c.req.valid("json");
    const taskIds = body.taskIds.length > 0 ? body.taskIds : p.taskId ? [p.taskId] : [];
    for (const taskId of taskIds) await deps.trust.assertInsideBoundary(p, { taskId });
    return c.json(await deps.approvals.create(p.companyId, { ...body, taskIds }, { kind: "agent", id: p.agentId }), 201);
  });
  app.openapi(myApprovalsRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["governance:approvals:read"]);
    const all = await deps.approvals.list(p.companyId, "all");
    return c.json({ items: all.items.filter((row) => row.requestedBy?.kind === "agent" && row.requestedBy.id === p.agentId) }, 200);
  });
  app.openapi(resubmitRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["governance:approvals:request"]);
    return c.json(await deps.approvals.resubmit(p.companyId, c.req.valid("param").id, c.req.valid("json"), { kind: "agent", id: p.agentId }), 200);
  });
  app.openapi(commentRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["governance:approvals:comment"]);
    return c.json(await deps.approvals.comment(p.companyId, c.req.valid("param").id, c.req.valid("json").body, { kind: "agent", id: p.agentId }), 201);
  });
  // Asking needs no claim: Paperclip's `request_human_input` is always on.
  app.openapi(askQuestionRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const taskId = c.req.valid("param").id;
    await deps.trust.assertInsideBoundary(p, { taskId });
    return c.json(await deps.interactions.ask(p.companyId, p.agentId, taskId, p.runId, c.req.valid("json")), 201);
  });
  app.openapi(withdrawRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.interactions.withdraw(p.companyId, c.req.valid("param").id, p.agentId), 200);
  });
  app.openapi(hireRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["delegation:agents:create"]);
    return c.json(await deps.agents.hireByAgent(p.companyId, { kind: "agent", id: p.agentId }, c.req.valid("json")), 201);
  });
  return app;
}
