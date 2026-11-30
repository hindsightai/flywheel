import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ToolRuntimeSlot, ToolRuntimeSlotList, ToolStdioTemplate, ToolStdioTemplateCreate, ToolStdioTemplateList, ToolStdioTemplatePatch } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { ToolRuntimeService } from "../services/tool-runtime";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Tools"];

const listSlots = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-runtime-slots",
  tags,
  summary: "The local tool servers this organization is running, and what each of them is doing",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Runtime slots", content: { "application/json": { schema: ToolRuntimeSlotList } } }, 404: errorResponse("Organization not found") },
});

const stopSlot = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-runtime-slots/{id}/stop",
  tags,
  summary: "Stop one local tool server; the next call that needs it starts a fresh one",
  request: { params: CompanyScopedIdParam, body: { required: false, content: { "application/json": { schema: z.object({}) } } } },
  responses: { 200: { description: "The slot, stopped", content: { "application/json": { schema: ToolRuntimeSlot } } }, 404: errorResponse("No such runtime slot") },
});

const restartSlot = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-runtime-slots/{id}/restart",
  tags,
  summary: "Stop it and start it again, on the command and credentials it has now",
  request: { params: CompanyScopedIdParam, body: { required: false, content: { "application/json": { schema: z.object({}) } } } },
  responses: {
    200: { description: "The slot, running again", content: { "application/json": { schema: ToolRuntimeSlot } } },
    404: errorResponse("No such runtime slot, or its command template is gone"),
    502: errorResponse("The local tool server would not start"),
  },
});

const listTemplates = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-stdio-templates",
  tags,
  summary: "The commands local tool servers are started with",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Command templates", content: { "application/json": { schema: ToolStdioTemplateList } } }, 404: errorResponse("Organization not found") },
});

const createTemplate = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-stdio-templates",
  tags,
  summary: "Save a command: an executable, its literal arguments, and the vault keys its child is given on env",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ToolStdioTemplateCreate } } } },
  responses: {
    201: { description: "Saved", content: { "application/json": { schema: ToolStdioTemplate } } },
    400: errorResponse("Name one executable, and no variable that decides how the child starts"),
    404: errorResponse("The vault has nothing behind one of these keys yet"),
    409: errorResponse("This organization already has a command template with that key"),
  },
});

const patchTemplate = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/tool-stdio-templates/{id}",
  tags,
  summary: "Change the command, its arguments, the keys it is given, or turn it off",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ToolStdioTemplatePatch } } } },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: ToolStdioTemplate } } },
    400: errorResponse("Name one executable, and no variable that decides how the child starts"),
    404: errorResponse("No such command template"),
  },
});

const deleteTemplate = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tool-stdio-templates/{id}",
  tags,
  summary: "Remove a command no connection starts from",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Removed" }, 404: errorResponse("No such command template"), 409: errorResponse("A connection still starts from this command") },
});

export function toolRuntimeRoutes(deps: { toolRuntime: ToolRuntimeService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listSlots, async (c) => c.json({ items: await deps.toolRuntime.listSlots(c.req.valid("param").companyId) }, 200));
  app.openapi(stopSlot, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolRuntime.stop(companyId, id), 200);
  });
  app.openapi(restartSlot, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolRuntime.restart(companyId, id), 200);
  });
  app.openapi(listTemplates, async (c) => c.json({ items: await deps.toolRuntime.listTemplates(c.req.valid("param").companyId) }, 200));
  app.openapi(createTemplate, async (c) => c.json(await deps.toolRuntime.createTemplate(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(patchTemplate, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolRuntime.patchTemplate(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(deleteTemplate, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.toolRuntime.removeTemplate(companyId, id);
    return c.body(null, 204);
  });
  return app;
}
