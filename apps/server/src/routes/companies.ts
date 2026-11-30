import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { Company, CompanyCreate, CompanyList, CompanyPatch } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { CompanyService } from "../services/companies";
import { IdParam, SlugParam } from "./params";
import { errorResponse } from "./responses";

export interface CompanyRouteDeps {
  companies: CompanyService;
  /** Every route here is the operator's: an agent key is refused with 401 (`requireUser`), so an agent can neither list, create, nor edit companies. */
  principal: PrincipalResolver;
}

const tags = ["Companies"];
const companyJson = (description: string) => ({ description, content: { "application/json": { schema: Company } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies",
  tags,
  summary: "Organizations the current user belongs to",
  responses: {
    200: { description: "Organization list", content: { "application/json": { schema: CompanyList } } },
    401: errorResponse("Agent keys cannot read this"),
    500: errorResponse("Unexpected failure"),
  },
});

const createCompanyRoute = createRoute({
  method: "post",
  path: "/api/v1/companies",
  tags,
  summary: "Create an organization and provision its Hindsight bank",
  request: { body: { required: true, content: { "application/json": { schema: CompanyCreate } } } },
  responses: {
    201: companyJson("Created"),
    400: errorResponse("Validation failed"),
    401: errorResponse("Agent keys cannot create organizations"),
    409: errorResponse("Slug already in use"),
    502: errorResponse("Hindsight unavailable; the organization was not created"),
  },
});

const bySlugRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/by-slug/{slug}",
  tags,
  summary: "Resolve an organization by slug",
  request: { params: SlugParam },
  responses: { 200: companyJson("Company"), 401: errorResponse("Agent keys cannot read this"), 404: errorResponse("Not found") },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{id}",
  tags,
  summary: "Get an organization",
  request: { params: IdParam },
  responses: { 200: companyJson("Company"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{id}",
  tags,
  summary: "Edit an organization; a disposition change resyncs every team bank",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: CompanyPatch } } } },
  responses: {
    200: companyJson("Updated"),
    400: errorResponse("Validation failed"),
    401: errorResponse("Agent keys cannot edit organizations"),
    404: errorResponse("Not found"),
    502: errorResponse("Hindsight unavailable; nothing was changed"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{id}",
  tags,
  summary: "Delete an organization and everything in it; the bank only when deleteBank=true",
  request: { params: IdParam, query: z.object({ deleteBank: z.enum(["true", "false"]).default("false") }) },
  responses: {
    204: { description: "Deleted" },
    400: errorResponse("Malformed id or query"),
    401: errorResponse("Agent keys cannot delete organizations"),
    404: errorResponse("Not found"),
    502: errorResponse("Hindsight unavailable; the organization was kept"),
  },
});

export function companyRoutes(deps: CompanyRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.companies.list(await requireUser(deps.principal, c)) }, 200));
  app.openapi(createCompanyRoute, async (c) => c.json(await deps.companies.create(c.req.valid("json"), await requireUser(deps.principal, c)), 201));
  app.openapi(bySlugRoute, async (c) => {
    await requireUser(deps.principal, c);
    return c.json(await deps.companies.getBySlug(c.req.valid("param").slug), 200);
  });
  // An agent may read its own company (the company guard scopes it); editing and deleting stay the operator's.
  app.openapi(getRoute, async (c) => c.json(await deps.companies.get(c.req.valid("param").id), 200));
  app.openapi(patchRoute, async (c) => {
    await requireUser(deps.principal, c);
    return c.json(await deps.companies.patch(c.req.valid("param").id, c.req.valid("json")), 200);
  });
  app.openapi(deleteRoute, async (c) => {
    await requireUser(deps.principal, c);
    await deps.companies.remove(c.req.valid("param").id, { deleteBank: c.req.valid("query").deleteBank === "true" });
    return c.body(null, 204);
  });
  return app;
}
