import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Team, TeamCreate, TeamList, TeamPatch } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { TeamService } from "../services/company-teams";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface TeamRouteDeps {
  teams: TeamService;
}

const tags = ["Teams"];
const teamJson = (description: string) => ({ description, content: { "application/json": { schema: Team } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/teams",
  tags,
  summary: "The company's teams, with who is in each",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Team list", content: { "application/json": { schema: TeamList } } }, 404: errorResponse("Company not found") },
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
    404: errorResponse("Company or agent not found"),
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
  summary: "Rename it, change its lead, or replace its membership; the slug is immutable",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: TeamPatch } } } },
  responses: { 200: teamJson("Updated"), 400: errorResponse("Validation failed"), 404: errorResponse("Team or agent not found") },
});

export function teamRoutes(deps: TeamRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.teams.list(c.req.valid("param").companyId) }, 200));
  app.openapi(createTeamRoute, async (c) => c.json(await deps.teams.create(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.teams.get(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.teams.patch(companyId, id, c.req.valid("json")), 200);
  });
  return app;
}
