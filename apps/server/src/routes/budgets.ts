import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { BudgetIncident, BudgetIncidentResolve, BudgetOverview, BudgetPolicy, BudgetPolicyUpsert, BudgetScopeQuery } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { BudgetService } from "../services/budgets";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Budgets"];

const overviewRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/budgets",
  tags,
  summary: "Every budget with what it has spent and holds this window, and the incidents still waiting on you",
  request: { params: CompanyIdParam, query: BudgetScopeQuery },
  responses: { 200: { description: "Budgets", content: { "application/json": { schema: BudgetOverview } } }, 400: errorResponse("Validation failed"), 404: errorResponse("Organization not found") },
});

const upsertRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/budgets",
  tags,
  summary: "Set one scope's budget for a window; an amount of zero turns it off",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: BudgetPolicyUpsert } } } },
  responses: { 200: { description: "Saved", content: { "application/json": { schema: BudgetPolicy } } }, 400: errorResponse("Validation failed"), 404: errorResponse("Organization not found") },
});

const resolveRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/budget-incidents/{id}/resolve",
  tags,
  summary: "Answer a budget incident: keep the scope paused, or raise the budget and let it carry on",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: BudgetIncidentResolve } } } },
  responses: {
    200: { description: "Resolved", content: { "application/json": { schema: BudgetIncident } } },
    400: errorResponse("Validation failed"),
    404: errorResponse("Incident not found"),
    409: errorResponse("Already answered"),
  },
});

export interface BudgetRouteDeps {
  budgets: BudgetService;
}

/** The operator's budgets. Every route here is the operator's: no agent key reaches the money (`auth/agent-surface.ts`). */
export function budgetRoutes(deps: BudgetRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(overviewRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json(await deps.budgets.overview(companyId, c.req.valid("query")), 200);
  });
  app.openapi(upsertRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json(await deps.budgets.upsert(companyId, c.req.valid("json")), 200);
  });
  app.openapi(resolveRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.budgets.resolveIncident(companyId, id, c.req.valid("json")), 200);
  });
  return app;
}
