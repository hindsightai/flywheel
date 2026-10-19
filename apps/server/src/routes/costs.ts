import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { CostBreakdown, CostBreakdownBy, CostEvent, CostEventCreate, CostRangeQuery, CostSummary, TaskCost } from "@hindsight-os/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { CostService } from "../services/costs";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Costs"];

const CostEventList = z.object({ items: z.array(CostEvent) }).meta({ id: "CostEventList" });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/cost-events",
  tags,
  summary: "The ledger, newest first; the window defaults to this UTC month",
  request: { params: CompanyIdParam, query: CostRangeQuery },
  responses: { 200: { description: "Cost events", content: { "application/json": { schema: CostEventList } } } },
});

const createRouteDef = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/cost-events",
  tags,
  summary: "Record a cost you paid outside a run; it is billed to you",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: CostEventCreate } } } },
  responses: {
    201: { description: "Recorded", content: { "application/json": { schema: CostEvent } } },
    400: errorResponse("Validation failed, or a reserved run: idempotency key"),
    409: errorResponse("That idempotency key is already used"),
  },
});

const summaryRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/costs/summary",
  tags,
  summary: "What the window cost in total, with how much of it is an estimate and how much could not be priced",
  request: { params: CompanyIdParam, query: CostRangeQuery },
  responses: { 200: { description: "Summary", content: { "application/json": { schema: CostSummary } } } },
});

const breakdownRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/costs/breakdown",
  tags,
  summary: "The window's cost grouped by agent, model, provider, project, or person, biggest first",
  request: { params: CompanyIdParam, query: CostRangeQuery.extend({ by: CostBreakdownBy }) },
  responses: { 200: { description: "Breakdown", content: { "application/json": { schema: CostBreakdown } } }, 400: errorResponse("Validation failed") },
});

const taskCostRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/{id}/cost",
  tags,
  summary: "What this task and its subtasks have cost",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Task cost", content: { "application/json": { schema: TaskCost } } }, 404: errorResponse("Task not found") },
});

export interface CostRouteDeps {
  costs: CostService;
  currentActor: CurrentActorResolver;
}

/** The operator's ledger. Every route here is the operator's: no agent key reaches the money (`auth/agent-surface.ts`). */
export function costRoutes(deps: CostRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json(await deps.costs.list(companyId, c.req.valid("query")), 200);
  });
  app.openapi(createRouteDef, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json(await deps.costs.create(companyId, c.req.valid("json"), await deps.currentActor(c)), 201);
  });
  app.openapi(summaryRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json(await deps.costs.summary(companyId, c.req.valid("query")), 200);
  });
  app.openapi(breakdownRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    const { by, ...range } = c.req.valid("query");
    return c.json(await deps.costs.breakdown(companyId, by, range), 200);
  });
  app.openapi(taskCostRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.costs.forTask(companyId, id), 200);
  });
  return app;
}
