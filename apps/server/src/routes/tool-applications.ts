import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ToolApplication, ToolApplicationCreate, ToolApplicationList } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { ToolConnectionsService } from "../services/tool-connections";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Tools"];

/** The key is the first half of every tool name the catalog already stored, so it is not patchable. */
const ToolApplicationPatch = ToolApplicationCreate.partial().omit({ key: true });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-applications",
  tags,
  summary: "The providers this organization can configure connections of",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Applications", content: { "application/json": { schema: ToolApplicationList } } }, 404: errorResponse("Organization not found") },
});

const createRoute_ = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-applications",
  tags,
  summary: "Add a provider",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ToolApplicationCreate } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: ToolApplication } } },
    404: errorResponse("Organization not found"),
    409: errorResponse("This organization already has an application with that key"),
  },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/tool-applications/{id}",
  tags,
  summary: "Rename a provider, or disable it",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ToolApplicationPatch } } } },
  responses: { 200: { description: "Updated", content: { "application/json": { schema: ToolApplication } } }, 404: errorResponse("No such application") },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tool-applications/{id}",
  tags,
  summary: "Remove a provider nothing uses any more",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Removed" }, 404: errorResponse("No such application"), 409: errorResponse("Something still uses this application") },
});

export function toolApplicationRoutes(deps: { toolConnections: ToolConnectionsService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.toolConnections.listApplications(c.req.valid("param").companyId) }, 200));
  app.openapi(createRoute_, async (c) => c.json(await deps.toolConnections.createApplication(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolConnections.patchApplication(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(deleteRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.toolConnections.deleteApplication(companyId, id);
    return c.body(null, 204);
  });
  return app;
}
