import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { RemovalPreview, Team, TeamCreate, TeamList, TeamPatch, TeamWorkCounts } from "@hindsightai/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { Actor } from "@hindsightai/shared";
import type { AppEnv } from "../env";
import { ForbiddenError } from "../errors";
import type { TeamService } from "../services/company-teams";
import type { FunctionRemovalService } from "../services/function-removal";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface TeamRouteDeps {
  retryPlanLimit(companyId: string, teamId: string, actor: Actor): Promise<void>;
  teams: TeamService;
  functionRemoval: FunctionRemovalService;
  currentActor: CurrentActorResolver;
}

const tags = ["Teams"];
const teamJson = (description: string) => ({ description, content: { "application/json": { schema: Team } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/teams",
  tags,
  summary: "The organization's teams, with who is in each",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Team list", content: { "application/json": { schema: TeamList } } }, 404: errorResponse("Organization not found") },
});

const countsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/teams/work-counts",
  tags,
  summary: "Open board tasks, open work products and library items grouped by team",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Work counts", content: { "application/json": { schema: TeamWorkCounts } } }, 404: errorResponse("Organization not found") },
});

const createTeamRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/teams",
  tags,
  summary: "Make a team and put agents in it",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: TeamCreate } } } },
  responses: {
    201: teamJson("Created"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Organization or agent not found"),
    409: errorResponse("A team with that slug already exists"),
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/teams/{id}",
  tags,
  summary: "One team",
  request: { params: CompanyScopedIdParam },
  responses: { 200: teamJson("Team"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/teams/{id}",
  tags,
  summary: "Rename it, change its slug, change its lead, or replace its membership. The old slug keeps opening the team",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: TeamPatch } } } },
  responses: {
    200: teamJson("Updated"),
    400: errorResponse("Validation failed"),
    403: errorResponse("Only the boss can change the slug"),
    404: errorResponse("Team or agent not found"),
    409: errorResponse("Another team holds that slug, now or before"),
  },
});

const retryPlanLimitRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/teams/{id}/retry-plan-limit",
  tags,
  summary: "Retry team work held by the Claude plan limit",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Retry requested" }, 403: errorResponse("Only the boss can retry"), 404: errorResponse("Team not found") },
});

const removalRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/teams/{id}/removal",
  tags,
  summary: "What a delete of the team removes: every function in it, its agents, and the tools only it can use",
  request: { params: CompanyScopedIdParam },
  responses: {
    200: { description: "What the delete removes", content: { "application/json": { schema: RemovalPreview } } },
    400: errorResponse("Malformed id"),
    403: errorResponse("Only the boss can delete a team"),
    404: errorResponse("Not found"),
  },
});

const removeRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/teams/{id}",
  tags,
  summary: "Stop the team's work, delete the team's bank, then delete the team and its functions",
  request: { params: CompanyScopedIdParam },
  responses: {
    204: { description: "Deleted" },
    400: errorResponse("Malformed id"),
    403: errorResponse("Only the boss can delete a team"),
    404: errorResponse("Not found"),
    502: errorResponse("Hindsight unavailable; the team was kept, with its work stopped"),
  },
});

export function teamRoutes(deps: TeamRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.teams.list(c.req.valid("param").companyId) }, 200));
  app.openapi(countsRoute, async c => c.json(await deps.teams.workCounts(c.req.valid("param").companyId), 200));
  app.openapi(createTeamRoute, async (c) => c.json(await deps.teams.create(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.teams.get(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const patch = c.req.valid("json");
    if (patch.slug !== undefined && (await deps.currentActor(c)).kind !== "user") throw new ForbiddenError("Only the boss can change the slug");
    return c.json(await deps.teams.patch(companyId, id, patch), 200);
  });
  app.openapi(retryPlanLimitRoute, async c => {
    const { companyId, id } = c.req.valid("param");
    const actor = await deps.currentActor(c);
    if (actor.kind !== "user") throw new ForbiddenError("Only the boss can retry team work");
    await deps.teams.get(companyId, id);
    await deps.retryPlanLimit(companyId, id, actor);
    return c.body(null, 204);
  });
  app.openapi(removalRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.functionRemoval.previewTeam(companyId, id), 200);
  });
  app.openapi(removeRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = await deps.currentActor(c);
    if (actor.kind !== "user") throw new ForbiddenError("Only the boss can delete a team");
    await deps.functionRemoval.removeTeam(companyId, id, actor);
    return c.body(null, 204);
  });
  return app;
}
