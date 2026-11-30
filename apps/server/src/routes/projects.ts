import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Project, ProjectCreate, ProjectList, ProjectPatch } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { ProjectService } from "../services/projects";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface ProjectRouteDeps {
  projects: ProjectService;
}

const tags = ["Projects"];
const projectJson = (description: string) => ({ description, content: { "application/json": { schema: Project } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/projects",
  tags,
  summary: "List an organization's projects",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Project list", content: { "application/json": { schema: ProjectList } } },
    404: errorResponse("Organization not found"),
  },
});

const createProjectRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/projects",
  tags,
  summary: "Create a project; its key prefixes the identifiers of its tasks",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ProjectCreate } } } },
  responses: {
    201: projectJson("Created"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Organization or lead not found"),
    409: errorResponse("Key in use or equal to the organization task key"),
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/projects/{id}",
  tags,
  summary: "Get a project",
  request: { params: CompanyScopedIdParam },
  responses: { 200: projectJson("Project"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/projects/{id}",
  tags,
  summary: "Edit a project; the key is immutable",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ProjectPatch } } } },
  responses: {
    200: projectJson("Updated"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Project or lead not found"),
  },
});

export function projectRoutes(deps: ProjectRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.projects.list(c.req.valid("param").companyId) }, 200));
  app.openapi(createProjectRoute, async (c) => c.json(await deps.projects.create(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.projects.get(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.projects.patch(companyId, id, c.req.valid("json")), 200);
  });
  return app;
}
