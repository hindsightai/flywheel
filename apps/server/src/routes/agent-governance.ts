import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import {
  AgentHireByAgent,
  AgentHireRequested,
  AgentSecretList,
  Approval,
  ApprovalComment,
  ApprovalCommentCreate,
  ApprovalCreate,
  ApprovalList,
  ApprovalResubmit,
  CompanySecretProposal,
  CompanySecretProposalCreate,
  CompanySecretProposalList,
  Decision,
  DecisionCreate,
  DecisionList,
  InteractionCreate,
  TaskInteraction,
} from "@hindsight-os/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import { ValidationError } from "../errors";
import type { AppEnv } from "../env";
import type { AgentService } from "../services/agents";
import type { ApprovalService } from "../services/approvals";
import type { DecisionService } from "../services/decisions";
import type { InteractionService } from "../services/interactions";
import type { SecretProposalService } from "../services/secret-proposals";
import type { SecretsService } from "../services/secrets";
import type { TrustService } from "../services/trust";
import { IdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Agent (governance)"];

const askRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/approvals",
  tags,
  summary: "Ask the person to approve something; the request waits on your task in Waiting on you",
  request: { body: { required: true, content: { "application/json": { schema: ApprovalCreate } } } },
  responses: {
    201: { description: "Requested", content: { "application/json": { schema: TaskInteraction } } },
    400: errorResponse("No task to put the request on"),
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

const raiseProposalRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/secret-proposals",
  tags,
  summary: "Ask the operator for a credential you need, or for permission to use one the company already has",
  request: { body: { required: true, content: { "application/json": { schema: CompanySecretProposalCreate } } } },
  responses: {
    201: { description: "Asked", content: { "application/json": { schema: CompanySecretProposal } } },
    400: errorResponse("Validation failed"),
    401: errorResponse("No agent key"),
    403: errorResponse("Missing claim"),
    404: errorResponse("No such key, connection or task"),
    409: errorResponse("The company already has that key, or you have already asked for it"),
  },
});

const myProposalsRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/secret-proposals",
  tags,
  summary: "The credentials you have asked for and where each stands",
  responses: { 200: { description: "Proposals", content: { "application/json": { schema: CompanySecretProposalList } } }, 401: errorResponse("No agent key"), 403: errorResponse("Missing claim") },
});

/** The one place `secrets:metadata:read` is used. There is no sibling that returns a value, and never will be. */
const mySecretsRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/secrets",
  tags,
  summary: "Which credentials the company holds and what each is for — never a value",
  responses: { 200: { description: "Keys and guidance", content: { "application/json": { schema: AgentSecretList } } }, 401: errorResponse("No agent key"), 403: errorResponse("Missing claim") },
});

const raiseDecisionRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/decisions",
  tags,
  summary: "Raise a choice you cannot make yourself, with the answers on offer; a person answers it",
  request: { body: { required: true, content: { "application/json": { schema: DecisionCreate } } } },
  responses: {
    201: { description: "Raised", content: { "application/json": { schema: Decision } } },
    401: errorResponse("No agent key"),
    403: errorResponse("Missing claim"),
    404: errorResponse("Task not found"),
  },
});

const myDecisionsRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/decisions",
  tags,
  summary: "The decisions this agent raised and how each was answered",
  responses: { 200: { description: "Decisions", content: { "application/json": { schema: DecisionList } } }, 401: errorResponse("No agent key"), 403: errorResponse("Missing claim") },
});

export interface AgentGovernanceRouteDeps {
  principal: PrincipalResolver;
  approvals: ApprovalService;
  decisions: Pick<DecisionService, "create" | "list">;
  interactions: InteractionService;
  agents: AgentService;
  trust: TrustService;
  secretProposals: SecretProposalService;
  secrets: Pick<SecretsService, "detail">;
}

/** The governance door: an agent key, no run. A run is bound only when the header happens to be there. */
export function agentGovernanceRoutes(deps: AgentGovernanceRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(askRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["governance:approvals:request"]);
    const body = c.req.valid("json");
    /*
     * Task 3.15: every request has a task. It goes on the first task named, or on the run's task. A request with
     * neither has nowhere to wait, so it is refused with the fix.
     */
    const taskId = body.taskIds[0] ?? p.taskId ?? null;
    if (!taskId) throw new ValidationError("Name the task this approval is for in taskIds, or ask from a run on a task.", { fields: [{ path: "taskIds", message: "Name the task this approval is for" }] });
    await deps.trust.assertInsideBoundary(p, { taskId });
    const request = await deps.interactions.requestFromAgent(p.companyId, p.agentId, taskId, p.runId, {
      title: body.title,
      ...(body.rationale ? { detail: body.rationale } : {}),
      ...(body.subject.kind !== "unrenderable" ? { subject: body.subject } : {}),
    });
    return c.json(request, 201);
  });
  /**
   * An agent raising a choice it is not allowed to make.
   *
   * The same claim as asking for an approval, and deliberately not a new one: "ask the operator to decide
   * something" and "ask the operator to approve something" are one permission, and splitting them would be a
   * distinction nobody asked for and a second switch on the trust page.
   *
   * The task, when there is one, is checked against the agent's boundary exactly as an approval's is: an agent
   * must not raise a question about work it cannot see.
   */
  app.openapi(raiseDecisionRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["governance:approvals:request"]);
    const body = c.req.valid("json");
    const taskId = body.taskId ?? p.taskId ?? null;
    if (taskId) await deps.trust.assertInsideBoundary(p, { taskId });
    return c.json(await deps.decisions.create(p.companyId, { ...body, taskId }, { kind: "agent", id: p.agentId }), 201);
  });

  /** Its own, and only its own: how the questions it raised were answered is what it came back for. */
  app.openapi(myDecisionsRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["governance:approvals:read"]);
    const all = await deps.decisions.list(p.companyId, p.agentId, { status: "all", includeArchived: true });
    return c.json({ items: all.filter((row) => row.raisedBy?.kind === "agent" && row.raisedBy.id === p.agentId) }, 200);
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
  app.openapi(raiseProposalRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.secretProposals.raise(p, c.req.valid("json")), 201);
  });
  app.openapi(myProposalsRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["tools:request"]);
    return c.json({ items: await deps.secretProposals.mine(p.companyId, p.agentId) }, 200);
  });
  app.openapi(mySecretsRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["secrets:metadata:read"]);
    // Key, name and what it is for. The fingerprint, the version and the rotation date stay on the operator's page:
    // an agent decides nothing from them, and `AgentSecret` has no field one could be put in.
    const items = (await deps.secrets.detail(p.companyId)).map((secret) => ({ key: secret.key, name: secret.name, usageGuidance: secret.description }));
    return c.json({ items }, 200);
  });
  app.openapi(hireRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["delegation:agents:create"]);
    return c.json(await deps.agents.hireByAgent(p.companyId, { kind: "agent", id: p.agentId }, c.req.valid("json")), 201);
  });
  return app;
}
