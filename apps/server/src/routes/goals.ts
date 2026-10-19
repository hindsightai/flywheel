import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Goal, GoalCreate, GoalDetail, GoalList, GoalPatch, GoalTree } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { GoalService } from "../services/goals";
import { CompanyIdParam, CompanyScopedIdParam, CompanyScopedSlugParam } from "./params";
import { errorResponse } from "./responses";

export interface GoalRouteDeps {
  goals: GoalService;
}

const tags = ["Goals"];
const goalJson = (description: string) => ({ description, content: { "application/json": { schema: Goal } } });
const detailJson = (description: string) => ({ description, content: { "application/json": { schema: GoalDetail } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/goals",
  tags,
  summary: "List a company's goals",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Goal list", content: { "application/json": { schema: GoalList } } },
    404: errorResponse("Company not found"),
  },
});

const createGoalRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/goals",
  tags,
  summary: "Create a goal (a deliverable); its tasks are the stages that produce it",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: GoalCreate } } } },
  responses: {
    201: goalJson("Created"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Company, parent goal, or owner not found"),
    409: errorResponse("Slug in use"),
  },
});

const treeRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/goals/tree",
  tags,
  summary: "The goal tree",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Goal tree", content: { "application/json": { schema: GoalTree } } },
    404: errorResponse("Company not found"),
  },
});

const bySlugRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/goals/by-slug/{slug}",
  tags,
  summary: "Resolve a goal by slug, with its tasks grouped by status",
  request: { params: CompanyScopedSlugParam },
  responses: { 200: detailJson("Goal"), 404: errorResponse("Not found") },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/goals/{id}",
  tags,
  summary: "Get a goal with its tasks grouped by status",
  request: { params: CompanyScopedIdParam },
  responses: { 200: detailJson("Goal"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/goals/{id}",
  tags,
  summary: "Edit a goal; parent changes are cycle-checked",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: GoalPatch } } } },
  responses: {
    200: goalJson("Updated"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Goal, parent goal, or owner not found"),
    409: errorResponse("Self-parent or cycle"),
  },
});

export function goalRoutes(deps: GoalRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.goals.list(c.req.valid("param").companyId) }, 200));
  app.openapi(createGoalRoute, async (c) => c.json(await deps.goals.create(c.req.valid("param").companyId, c.req.valid("json")), 201));
  // Static segments before `{id}`, as the company routes order `by-slug` before `{id}`.
  app.openapi(treeRoute, async (c) => c.json(await deps.goals.tree(c.req.valid("param").companyId), 200));
  app.openapi(bySlugRoute, async (c) => {
    const { companyId, slug } = c.req.valid("param");
    return c.json(await deps.goals.getBySlug(companyId, slug), 200);
  });
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.goals.get(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.goals.patch(companyId, id, c.req.valid("json")), 200);
  });
  return app;
}
