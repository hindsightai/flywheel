import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Environment, EnvironmentCreate, EnvironmentDeleteImpact, EnvironmentList, EnvironmentPatch } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { EnvironmentService } from "../services/environments";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface EnvironmentRouteDeps {
  environments: EnvironmentService;
}

/**
 * Every route here is the operator's. None is in `AGENT_ALLOWLIST`, so the default-deny guard in
 * `auth/agent-surface.ts` refuses an agent key the moment the route exists — where work runs is a decision about
 * the operator's machines and the operator's cloud account, and an agent that could read a provider's token id
 * could put it in a comment.
 */
const tags = ["Environments"];
const environmentJson = (description: string) => ({ description, content: { "application/json": { schema: Environment } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/environments",
  tags,
  summary: "List the places this company's work can run",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Environment list", content: { "application/json": { schema: EnvironmentList } } },
    404: errorResponse("Company not found"),
  },
});

const createEnvironmentRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/environments",
  tags,
  summary: "Add a place work can run",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: EnvironmentCreate } } } },
  responses: {
    201: environmentJson("Created"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Company not found"),
    409: errorResponse("Name in use, or a second local environment"),
    422: errorResponse("The driver or provider refused this configuration"),
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/environments/{id}",
  tags,
  summary: "Get one environment; a credential shows as the vault key behind it and never as a value",
  request: { params: CompanyScopedIdParam },
  responses: { 200: environmentJson("Environment"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/environments/{id}",
  tags,
  summary: "Edit an environment, or make it the one work runs in when nobody chose",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: EnvironmentPatch } } } },
  responses: {
    200: environmentJson("Updated"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Not found"),
    409: errorResponse("Name in use, or the company default cannot be unset"),
    422: errorResponse("The driver or provider refused this configuration"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/environments/{id}",
  tags,
  summary: "Remove an environment; its agents fall back to the company default",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Deleted" }, 404: errorResponse("Not found"), 409: errorResponse("This is the company default") },
});

const deleteImpactRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/environments/{id}/delete-impact",
  tags,
  summary: "What deleting this environment would take with it",
  request: { params: CompanyScopedIdParam },
  responses: {
    200: { description: "Delete impact", content: { "application/json": { schema: EnvironmentDeleteImpact } } },
    404: errorResponse("Not found"),
  },
});

export function environmentRoutes(deps: EnvironmentRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.environments.list(c.req.valid("param").companyId) }, 200));
  app.openapi(createEnvironmentRoute, async (c) => c.json(await deps.environments.create(c.req.valid("param").companyId, c.req.valid("json")), 201));
  // The static segment before `{id}` would not collide here, but the file keeps the house order anyway.
  app.openapi(deleteImpactRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.environments.deleteImpact(companyId, id), 200);
  });
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.environments.get(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.environments.patch(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(deleteRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.environments.remove(companyId, id);
    return c.body(null, 204);
  });
  return app;
}
