import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Assumption, AssumptionCreate, AssumptionList, AssumptionResolve, Finding, FindingCreate, FindingList } from "@hindsight-os/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { EvidenceService } from "../services/evidence";
import type { TrustService } from "../services/trust";
import { IdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Agent (evidence)"];

const recordFindingRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/findings",
  tags,
  summary: "record_fact: a fact the company has established, with the source you read it from and the date you read it",
  request: { body: { required: true, content: { "application/json": { schema: FindingCreate } } } },
  responses: {
    201: { description: "Recorded", content: { "application/json": { schema: Finding } } },
    400: errorResponse("Validation failed"),
    401: errorResponse("No agent key"),
    403: errorResponse("Missing claim"),
    404: errorResponse("The superseded finding or the source document is not this company's"),
  },
});

const listFindingsRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/findings",
  tags,
  summary: "The facts the company has established, newest first — everyone's, not only yours",
  responses: { 200: { description: "Findings", content: { "application/json": { schema: FindingList } } }, 401: errorResponse("No agent key") },
});

const recordAssumptionRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/assumptions",
  tags,
  summary: "record_assumption: something the company is acting on without knowing it, and the task that will find out",
  request: { body: { required: true, content: { "application/json": { schema: AssumptionCreate } } } },
  responses: {
    201: { description: "Recorded", content: { "application/json": { schema: Assumption } } },
    400: errorResponse("Validation failed"),
    401: errorResponse("No agent key"),
    403: errorResponse("Missing claim"),
    404: errorResponse("The test task is not this company's"),
  },
});

const listAssumptionsRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/assumptions",
  tags,
  summary: "The company's assumptions and where each stands",
  responses: { 200: { description: "Assumptions", content: { "application/json": { schema: AssumptionList } } }, 401: errorResponse("No agent key") },
});

const resolveAssumptionRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/assumptions/{id}/resolve",
  tags,
  summary: "resolve_assumption: the guess is settled — confirmed or refuted, with the finding that did it",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: AssumptionResolve } } } },
  responses: {
    200: { description: "Settled", content: { "application/json": { schema: Assumption } } },
    400: errorResponse("Validation failed"),
    401: errorResponse("No agent key"),
    403: errorResponse("Missing claim"),
    404: errorResponse("Assumption or finding not found"),
    409: errorResponse("Already settled"),
  },
});

export interface AgentEvidenceRouteDeps {
  principal: PrincipalResolver;
  trust: TrustService;
  evidence: Pick<EvidenceService, "recordFinding" | "listFindings" | "recordAssumption" | "resolveAssumption" | "listAssumptions">;
}

/**
 * P10b Task 4: the door an agent writes what it learned through.
 *
 * Writes need `evidence:write`, which is in the standard preset (D4): evidence is company knowledge, so any agent
 * that does the work may record what it found — there is no second permission for "may be believed". Reads need no
 * claim, for the same reason the company's documents need none: an agent that can see the company can see what it
 * knows. A fact recorded inside a run carries the run id, so the transcript that produced it can be found again.
 */
export function agentEvidenceRoutes(deps: AgentEvidenceRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();

  app.openapi(recordFindingRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["evidence:write"]);
    const finding = await deps.evidence.recordFinding(p.companyId, c.req.valid("json"), { actor: { kind: "agent", id: p.agentId }, runId: p.runId });
    return c.json(finding, 201);
  });

  app.openapi(listFindingsRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json({ items: await deps.evidence.listFindings(p.companyId) }, 200);
  });

  app.openapi(recordAssumptionRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["evidence:write"]);
    const assumption = await deps.evidence.recordAssumption(p.companyId, c.req.valid("json"), { actor: { kind: "agent", id: p.agentId }, runId: p.runId });
    return c.json(assumption, 201);
  });

  app.openapi(listAssumptionsRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json({ items: await deps.evidence.listAssumptions(p.companyId) }, 200);
  });

  app.openapi(resolveAssumptionRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["evidence:write"]);
    return c.json(await deps.evidence.resolveAssumption(p.companyId, c.req.valid("param").id, c.req.valid("json")), 200);
  });

  return app;
}
