import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { Agent, AgentApiKeyCreate, AgentApiKeyIssued, AgentApiKeyList, AgentHire, AgentHired, AgentList, AgentMemory, AgentPatch, EnvironmentTest, OrgChart, RunList, RunListQuery, WakeupCreate, WakeupList, WakeupResult } from "@hindsight-os/shared";
import { requireUser, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { ForbiddenError, ValidationError } from "../errors";
import type { RunService } from "../runtime/runs";
import type { AgentKeyService } from "../services/agent-keys";
import type { AgentService } from "../services/agents";
import { CHARTER_BY_DOCUMENT } from "../services/charter";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface AgentRouteDeps {
  agents: AgentService;
  keys: AgentKeyService;
  runs: Pick<RunService, "list">;
  currentActor: CurrentActorResolver;
  principal: PrincipalResolver;
}

const AgentKeyParam = z.object({ companyId: z.uuid(), id: z.uuid(), keyId: z.uuid() });

const tags = ["Agents"];
const agentJson = (description: string) => ({ description, content: { "application/json": { schema: Agent } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents",
  tags,
  summary: "List a company's agents",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Agent list", content: { "application/json": { schema: AgentList } } },
    404: errorResponse("Company not found"),
  },
});

const hireRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/agents",
  tags,
  summary: "Hire an agent from a role; name, title, charter, and manager default from it",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: AgentHire } } } },
  responses: {
    201: { description: "Hired; the only response that carries the key's plaintext", content: { "application/json": { schema: AgentHired } } },
    400: errorResponse("Validation failed"),
    404: errorResponse("Company or manager not found"),
    409: errorResponse("Explicit slug in use or retired manager"),
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents/{id}",
  tags,
  summary: "Get an agent",
  request: { params: CompanyScopedIdParam },
  responses: { 200: agentJson("Agent"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/agents/{id}",
  tags,
  summary: "Edit an agent; reporting-line changes are cycle-checked",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: AgentPatch } } } },
  responses: {
    200: agentJson("Updated"),
    400: errorResponse("Validation failed"),
    401: errorResponse("An agent key cannot change a harness"),
    403: errorResponse("An agent key cannot change another agent's charter"),
    404: errorResponse("Agent or manager not found"),
    409: errorResponse("Cycle, self-report, retired manager, or retired agent"),
  },
});

const retireRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/agents/{id}/retire",
  tags,
  summary: "Retire an agent and re-parent its direct reports",
  request: { params: CompanyScopedIdParam },
  responses: { 200: agentJson("Retired"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const approveRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/agents/{id}/approve",
  tags,
  summary: "Approve a hire an agent asked for: the agent becomes active and starts taking work",
  request: { params: CompanyScopedIdParam },
  responses: { 200: agentJson("Approved"), 400: errorResponse("Malformed id"), 401: errorResponse("Only the operator can approve a hire"), 404: errorResponse("Not found"), 409: errorResponse("Not waiting for approval") },
});

const declineRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/agents/{id}/decline",
  tags,
  summary: "Decline a hire an agent asked for: the agent is retired and never runs",
  request: { params: CompanyScopedIdParam },
  responses: { 200: agentJson("Declined"), 400: errorResponse("Malformed id"), 401: errorResponse("Only the operator can decline a hire"), 404: errorResponse("Not found"), 409: errorResponse("Not waiting for approval") },
});

const orgChartRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/org-chart",
  tags,
  summary: "The org chart as a tree of non-retired agents",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Org chart", content: { "application/json": { schema: OrgChart } } },
    404: errorResponse("Company not found"),
  },
});

const memoryRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents/{id}/memory",
  tags,
  summary: "The agent's memory scope tags and its tag-filtered document count",
  request: { params: CompanyScopedIdParam },
  responses: {
    200: { description: "Agent memory", content: { "application/json": { schema: AgentMemory } } },
    404: errorResponse("Not found"),
    502: errorResponse("Hindsight unavailable"),
  },
});

const listKeysRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents/{id}/api-keys",
  tags,
  summary: "The agent's standing API keys (prefix only, never the plaintext)",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Keys", content: { "application/json": { schema: AgentApiKeyList } } }, 404: errorResponse("Not found") },
});

const issueKeyRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/agents/{id}/api-keys",
  tags,
  summary: "Issue another standing key; the plaintext is in this response only",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: AgentApiKeyCreate } } } },
  responses: {
    201: { description: "Issued", content: { "application/json": { schema: AgentApiKeyIssued } } },
    400: errorResponse("Validation failed"),
    404: errorResponse("Not found"),
  },
});

const revokeKeyRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/agents/{id}/api-keys/{keyId}",
  tags,
  summary: "Revoke a key; requests with it answer 401 from now on",
  request: { params: AgentKeyParam },
  responses: { 204: { description: "Revoked" }, 400: errorResponse("Malformed id"), 404: errorResponse("Not found or already revoked") },
});

const wakeupRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/agents/{id}/wakeup",
  tags,
  summary: "Wake the agent now (optionally on one task); answers the wake, or the reason it was refused",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: WakeupCreate } } } },
  responses: {
    202: { description: "Enqueued or refused", content: { "application/json": { schema: WakeupResult } } },
    400: errorResponse("Validation failed"),
    403: errorResponse("An agent may only wake itself"),
    404: errorResponse("Agent or task not found"),
  },
});

const pauseRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/agents/{id}/pause",
  tags,
  summary: "Pause the agent: its runs are cancelled and new wakes are refused until resumed; idempotent",
  request: { params: CompanyScopedIdParam },
  responses: { 200: agentJson("Paused"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found"), 409: errorResponse("Retired, or the Chief of Staff, who is never paused") },
});

const resumeRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/agents/{id}/resume",
  tags,
  summary: "Resume a paused agent and wake it for its open tasks; idempotent",
  request: { params: CompanyScopedIdParam },
  responses: { 200: agentJson("Resumed"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const clearErrorRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/agents/{id}/clear-error",
  tags,
  summary: "Clear the agent's last error and wake it for its open tasks",
  request: { params: CompanyScopedIdParam },
  responses: { 200: agentJson("Cleared"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const testEnvironmentRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/agents/{id}/test-environment",
  tags,
  summary: "Run the harness's setup checks for this agent and answer each as a sentence",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Checks", content: { "application/json": { schema: EnvironmentTest } } }, 400: errorResponse("Malformed id"), 404: errorResponse("Agent not found, or it has no harness") },
});

const wakesRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents/{id}/wakes",
  tags,
  summary: "The agent's wake requests, newest first",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Wakes", content: { "application/json": { schema: WakeupList } } }, 404: errorResponse("Not found") },
});

const agentRunsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/agents/{id}/runs",
  tags,
  summary: "The agent's runs, newest first",
  request: { params: CompanyScopedIdParam, query: RunListQuery.omit({ agentId: true }) },
  responses: { 200: { description: "Runs", content: { "application/json": { schema: RunList } } }, 404: errorResponse("Not found") },
});

export function agentRoutes(deps: AgentRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.agents.list(c.req.valid("param").companyId) }, 200));
  app.openapi(hireRoute, async (c) => c.json(await deps.agents.hire(c.req.valid("param").companyId, c.req.valid("json"), await deps.currentActor(c)), 201));
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.get(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const patch = c.req.valid("json");
    // Which binary an agent runs is the operator's call: an agent key may edit its own words, never its harness.
    if (patch.harness !== undefined) await requireUser(deps.principal, c);
    const actor = await deps.currentActor(c);
    // The agent surface guard refuses an agent key here first. This check stays in case the allowlist changes.
    // An agent changes its charter only with upsert_document and a reason, so the history says why.
    if (patch.charter !== undefined && actor.kind === "agent") throw new ValidationError(CHARTER_BY_DOCUMENT, { fields: [{ path: "charter", message: "use upsert_document" }] });
    return c.json(await deps.agents.patch(companyId, id, patch, actor), 200);
  });
  app.openapi(retireRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.retire(companyId, id), 200);
  });
  // The operator's two buttons in the inbox. Only the operator may press them: an agent cannot approve its own hire.
  app.openapi(approveRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    return c.json(await deps.agents.approve(companyId, id, { kind: "user", id: user.id }), 200);
  });
  app.openapi(declineRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    return c.json(await deps.agents.decline(companyId, id, { kind: "user", id: user.id }), 200);
  });
  app.openapi(orgChartRoute, async (c) => c.json(await deps.agents.orgChart(c.req.valid("param").companyId), 200));
  app.openapi(memoryRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.memory(companyId, id), 200);
  });
  app.openapi(wakeupRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = await deps.currentActor(c);
    // Paperclip: "Agent can only invoke itself".
    if (actor.kind === "agent" && actor.id !== id) throw new ForbiddenError("An agent may only wake itself");
    return c.json(await deps.agents.wakeup(companyId, id, c.req.valid("json"), actor), 202);
  });
  app.openapi(pauseRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.pause(companyId, id), 200);
  });
  app.openapi(resumeRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.resume(companyId, id), 200);
  });
  app.openapi(clearErrorRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.clearError(companyId, id), 200);
  });
  app.openapi(testEnvironmentRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.testEnvironment(companyId, id), 200);
  });
  app.openapi(wakesRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.agents.wakes(companyId, id), 200);
  });
  app.openapi(agentRunsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.agents.get(companyId, id);
    return c.json(await deps.runs.list(companyId, { ...c.req.valid("query"), agentId: id }), 200);
  });
  app.openapi(listKeysRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.keys.list(companyId, id) }, 200);
  });
  app.openapi(issueKeyRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.keys.issueForAgent(companyId, id, c.req.valid("json").name), 201);
  });
  app.openapi(revokeKeyRoute, async (c) => {
    const { companyId, id, keyId } = c.req.valid("param");
    await deps.keys.revoke(companyId, id, keyId);
    return c.body(null, 204);
  });
  return app;
}
