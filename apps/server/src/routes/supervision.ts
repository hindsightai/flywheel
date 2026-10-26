import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AgentReasonBody, CompanySupervisionView, LearningEventList, PlanTree, RaiseAgentBudgetBody, RaiseBudgetBody, ReassignBody, RecordFinding, RunTranscript, SupervisionAct, SupervisionLog, SupervisorFinding, SupervisorFindingList, SupervisorLimits, TaskHistory, TaskMonitor, WakeAgentBody } from "@hindsight-os/shared";
import { requireAgentPrincipal, requireRun, type PrincipalResolver } from "../auth/current-actor";
import { CompanyIdParam } from "./params";
import type { AppEnv } from "../env";
import type { SupervisionService } from "../services/supervision";
import type { TrustService } from "../services/trust";
import { IdParam } from "./params";
import { errorResponse } from "./responses";

export interface SupervisionRouteDeps {
  supervision: SupervisionService;
  trust: Pick<TrustService, "requireClaims">;
  principal: PrincipalResolver;
}
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } } } });
const actRefused = { 401: errorResponse("No agent key"), 403: errorResponse("Missing claim supervision:act, or a limit the operator set"), 404: errorResponse("Not found"), 409: errorResponse("The operator already chose, or a bound was reached") };

const tags = ["Supervision"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const refused = { 401: errorResponse("No agent key"), 403: errorResponse("Missing claim: supervision:read"), 404: errorResponse("Not found") };

/**
 * P7: the supervisor agent's view of the company. Agent-facing, under the agent's own path (which every agent key
 * may reach), so the one gate on each route is the claim: `supervision:read` here, `supervision:act` on the acts.
 */
const r = {
  company: createRoute({ method: "get", path: "/api/v1/agents/me/supervision/company", tags, summary: "The company in one call: agents, open tasks oldest-stall first, live runs, what the rules already did", responses: { 200: json("The view", CompanySupervisionView), ...refused } }),
  history: createRoute({ method: "get", path: "/api/v1/agents/me/supervision/tasks/{id}/history", tags, summary: "Everything that happened on one task, oldest first", request: { params: IdParam }, responses: { 200: json("History", TaskHistory), ...refused } }),
  transcript: createRoute({ method: "get", path: "/api/v1/agents/me/supervision/runs/{id}/transcript", tags, summary: "A run as a model reads it: the conversation and the tool calls, and the tail of its output", request: { params: IdParam, query: z.object({ from: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(500).default(500) }) }, responses: { 200: json("Transcript", RunTranscript), ...refused } }),
  plan: createRoute({ method: "get", path: "/api/v1/agents/me/supervision/plan", tags, summary: "What each part of a plan was asked and produced, down from a task or a goal", request: { query: z.object({ taskId: z.uuid().optional(), goalId: z.uuid().optional() }) }, responses: { 200: json("Plan", PlanTree), ...refused } }),
  // The acts. Each needs supervision:act and stays within the operator's limits and choices.
  wake: createRoute({ method: "post", path: "/api/v1/agents/me/supervision/wake", tags, summary: "Wake an agent with instructions it reads at the top of its brief", request: { ...body(WakeAgentBody) }, responses: { 200: json("Recorded", SupervisionAct), ...actRefused } }),
  pause: createRoute({ method: "post", path: "/api/v1/agents/me/supervision/agents/{id}/pause", tags, summary: "Pause an agent (as the supervisor; the operator's own pause is untouched)", request: { params: IdParam, ...body(AgentReasonBody) }, responses: { 200: json("Recorded", SupervisionAct), ...actRefused } }),
  resume: createRoute({ method: "post", path: "/api/v1/agents/me/supervision/agents/{id}/resume", tags, summary: "Resume an agent the supervisor paused", request: { params: IdParam }, responses: { 200: json("Recorded", SupervisionAct), ...actRefused } }),
  clearError: createRoute({ method: "post", path: "/api/v1/agents/me/supervision/agents/{id}/clear-error", tags, summary: "Clear an agent's error so it takes wakes again", request: { params: IdParam }, responses: { 200: json("Recorded", SupervisionAct), ...actRefused } }),
  cancelRun: createRoute({ method: "post", path: "/api/v1/agents/me/supervision/runs/{id}/cancel", tags, summary: "Cancel a run that is plainly dead or looping", request: { params: IdParam, ...body(AgentReasonBody) }, responses: { 200: json("Recorded", SupervisionAct), ...actRefused } }),
  retryRun: createRoute({ method: "post", path: "/api/v1/agents/me/supervision/runs/{id}/retry", tags, summary: "Retry a failed run once", request: { params: IdParam }, responses: { 200: json("Recorded", SupervisionAct), ...actRefused } }),
  forceRelease: createRoute({ method: "post", path: "/api/v1/agents/me/supervision/tasks/{id}/force-release", tags, summary: "Release a task an agent abandoned", request: { params: IdParam }, responses: { 200: json("Recorded", SupervisionAct), ...actRefused } }),
  reassign: createRoute({ method: "post", path: "/api/v1/agents/me/supervision/tasks/{id}/reassign", tags, summary: "Hand a task to the agent whose charter fits", request: { params: IdParam, ...body(ReassignBody) }, responses: { 200: json("Recorded", SupervisionAct), ...actRefused } }),
  raiseBudget: createRoute({ method: "post", path: "/api/v1/agents/me/supervision/budget-incidents/{id}/raise", tags, summary: "Raise the budget behind an open incident, within the operator's percent", request: { params: IdParam, ...body(RaiseBudgetBody) }, responses: { 200: json("Recorded", SupervisionAct), ...actRefused } }),
  raiseAgentBudget: createRoute({ method: "post", path: "/api/v1/agents/me/supervision/agents/{id}/budget", tags, summary: "Set what one agent may spend, within what the company budget has room for", request: { params: IdParam, ...body(RaiseAgentBudgetBody) }, responses: { 200: json("Recorded", SupervisionAct), ...actRefused } }),
  finding: createRoute({ method: "post", path: "/api/v1/agents/me/supervision/findings", tags, summary: "One sentence about one thing: what is wrong and what was done", request: { ...body(RecordFinding) }, responses: { 201: json("Finding", SupervisorFinding), ...actRefused } }),
  // The operator's side.
  limits: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/supervisor-limits", tags, summary: "What the supervisor may do on its own", request: { params: CompanyIdParam }, responses: { 200: json("Limits", SupervisorLimits), 404: errorResponse("Not found") } }),
  saveLimits: createRoute({ method: "put", path: "/api/v1/companies/{companyId}/supervisor-limits", tags, summary: "Set them", request: { params: CompanyIdParam, ...body(SupervisorLimits) }, responses: { 200: json("Limits", SupervisorLimits), 404: errorResponse("Not found") } }),
  monitor: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/tasks/{id}/monitor", tags, summary: "What the system last concluded about this task, when, and after how many acts", request: { params: z.object({ companyId: z.uuid(), id: z.uuid() }) }, responses: { 200: json("Monitor", TaskMonitor), 404: errorResponse("Not found") } }),
  checkNow: createRoute({ method: "post", path: "/api/v1/companies/{companyId}/tasks/{id}/monitor/check", tags, summary: "Ask the supervisor to look at this task now, within the hourly bound", request: { params: z.object({ companyId: z.uuid(), id: z.uuid() }) }, responses: { 200: json("Monitor", TaskMonitor), 404: errorResponse("Not found"), 409: errorResponse("No supervisor, or the hourly bound is spent") } }),
  learnings: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/learnings", tags, summary: "What the company learned, newest first: findings, acts, answered decisions, case moves by a person", request: { params: CompanyIdParam, query: z.object({ before: z.iso.datetime().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }) }, responses: { 200: json("Learnings", LearningEventList), 404: errorResponse("Not found") } }),
  findings: createRoute({ method: "get", path: "/api/v1/companies/{companyId}/supervisor-findings", tags, summary: "What the supervisor found, newest first", request: { params: CompanyIdParam, query: z.object({ limit: z.coerce.number().int().min(1).max(200).default(100) }) }, responses: { 200: json("Findings", SupervisorFindingList), 404: errorResponse("Not found") } }),
  log: createRoute({ method: "get", path: "/api/v1/agents/me/supervision/log", tags, summary: "What the system and the supervisor did, newest first", request: { query: z.object({ limit: z.coerce.number().int().min(1).max(200).default(100) }) }, responses: { 200: json("Log", SupervisionLog), ...refused } }),
};

export function supervisionRoutes(deps: SupervisionRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const reader = async (c: Parameters<PrincipalResolver>[0]) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["supervision:read"]);
    return p;
  };
  app.openapi(r.company, async (c) => {
    const p = await reader(c);
    return c.json(await deps.supervision.companyView(p.companyId), 200);
  });
  app.openapi(r.history, async (c) => {
    const p = await reader(c);
    return c.json(await deps.supervision.taskHistory(p.companyId, c.req.valid("param").id), 200);
  });
  app.openapi(r.transcript, async (c) => {
    const p = await reader(c);
    const { from, limit } = c.req.valid("query");
    return c.json(await deps.supervision.runTranscript(p.companyId, c.req.valid("param").id, from, limit), 200);
  });
  app.openapi(r.plan, async (c) => {
    const p = await reader(c);
    const { taskId, goalId } = c.req.valid("query");
    return c.json(await deps.supervision.planTree(p.companyId, { taskId, goalId }), 200);
  });
  app.openapi(r.log, async (c) => {
    const p = await reader(c);
    return c.json(await deps.supervision.log(p.companyId, c.req.valid("query").limit), 200);
  });

  const actor = async (c: Parameters<PrincipalResolver>[0]) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["supervision:act"]);
    return p;
  };
  app.openapi(r.wake, async (c) => c.json({ action: await deps.supervision.wakeAgent(await actor(c), c.req.valid("json")) }, 200));
  app.openapi(r.pause, async (c) => c.json({ action: await deps.supervision.pauseAgent(await actor(c), c.req.valid("param").id, c.req.valid("json").reason) }, 200));
  app.openapi(r.resume, async (c) => c.json({ action: await deps.supervision.resumeAgent(await actor(c), c.req.valid("param").id) }, 200));
  app.openapi(r.clearError, async (c) => c.json({ action: await deps.supervision.clearAgentError(await actor(c), c.req.valid("param").id) }, 200));
  app.openapi(r.cancelRun, async (c) => c.json({ action: await deps.supervision.cancelRun(await actor(c), c.req.valid("param").id, c.req.valid("json").reason) }, 200));
  app.openapi(r.retryRun, async (c) => c.json({ action: await deps.supervision.retryRun(await actor(c), c.req.valid("param").id) }, 200));
  app.openapi(r.forceRelease, async (c) => c.json({ action: await deps.supervision.forceRelease(await actor(c), c.req.valid("param").id) }, 200));
  app.openapi(r.reassign, async (c) => {
    const p = requireRun(await actor(c));
    const { agentId, reason } = c.req.valid("json");
    return c.json({ action: await deps.supervision.reassign(p, c.req.valid("param").id, agentId, reason) }, 200);
  });
  app.openapi(r.raiseBudget, async (c) => c.json({ action: await deps.supervision.raiseBudget(await actor(c), c.req.valid("param").id, c.req.valid("json").percent) }, 200));
  app.openapi(r.raiseAgentBudget, async (c) => {
    const { amountCents, reason } = c.req.valid("json");
    return c.json({ action: await deps.supervision.raiseAgentBudget(await actor(c), c.req.valid("param").id, amountCents, reason) }, 200);
  });
  app.openapi(r.finding, async (c) => c.json(await deps.supervision.recordFinding(await actor(c), c.req.valid("json")), 201));
  app.openapi(r.limits, async (c) => c.json(await deps.supervision.limits(c.req.valid("param").companyId), 200));
  app.openapi(r.saveLimits, async (c) => c.json(await deps.supervision.saveLimits(c.req.valid("param").companyId, c.req.valid("json")), 200));
  app.openapi(r.findings, async (c) => c.json({ items: await deps.supervision.listFindings(c.req.valid("param").companyId, c.req.valid("query").limit) }, 200));
  app.openapi(r.monitor, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.supervision.monitor(companyId, id), 200);
  });
  app.openapi(r.checkNow, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.supervision.checkNow(companyId, id), 200);
  });
  app.openapi(r.learnings, async (c) => {
    const { before, limit } = c.req.valid("query");
    return c.json(await deps.supervision.learnings(c.req.valid("param").companyId, before ? new Date(before) : null, limit), 200);
  });
  return app;
}
