import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  ToolCatalogEntryList,
  ToolProfile,
  ToolProfileBinding,
  ToolProfileBindingCreate,
  ToolProfileCreate,
  ToolProfileDetail,
  ToolProfileEntry,
  ToolProfileEntryCreate,
  ToolProfileList,
  ToolProfileNewTools,
} from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { ToolProfilesService } from "../services/tool-profiles";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Tools"];
const EntryParam = z.object({ companyId: z.uuid(), id: z.uuid(), entryId: z.uuid() });
const BindingParam = z.object({ companyId: z.uuid(), id: z.uuid(), bindingId: z.uuid() });
const EffectiveParam = z.object({ companyId: z.uuid(), agentId: z.uuid() });
/**
 * Deliberately not a registered component: the operator can rename a profile, describe it, turn it off, or flip
 * its default, and nothing else about a profile is editable — a key is the identity every entry was written under.
 */
const ToolProfilePatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  status: z.enum(["active", "disabled"]).optional(),
  defaultAction: z.enum(["allow", "deny"]).optional(),
});

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-profiles",
  tags,
  summary: "The named sets of tools this organization has written",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Profiles", content: { "application/json": { schema: ToolProfileList } } }, 404: errorResponse("Organization not found") },
});

const createProfile = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-profiles",
  tags,
  summary: "Write a profile; it denies by default until an entry opens something",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ToolProfileCreate } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: ToolProfile } } },
    404: errorResponse("Organization not found"),
    409: errorResponse("This organization already has a profile with that key"),
  },
});

/**
 * Registered before the `{id}` routes: Hono's router is first-match, so `…/tool-profiles/effective/agents/{id}`
 * would otherwise resolve to the profile-detail handler and answer a 400 on the uuid param. The existing
 * `goals/tree` route has the same shape and the same ordering.
 */
const effectiveRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-profiles/effective/agents/{agentId}",
  tags,
  summary: "What this agent may call right now, as the catalog rows it will see",
  request: { params: EffectiveParam },
  responses: { 200: { description: "The agent's tools", content: { "application/json": { schema: ToolCatalogEntryList } } }, 404: errorResponse("No such agent") },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-profiles/{id}",
  tags,
  summary: "One profile, with its rules and who it applies to",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Profile", content: { "application/json": { schema: ToolProfileDetail } } }, 404: errorResponse("No such profile") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/tool-profiles/{id}",
  tags,
  summary: "Rename a profile, turn it off, or change what it does by default",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ToolProfilePatch } } } },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: ToolProfile } } },
    403: errorResponse("An agent under review cannot be given a tool that writes"),
    404: errorResponse("No such profile"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tool-profiles/{id}",
  tags,
  summary: "Remove a profile, its rules and its bindings",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Removed" }, 404: errorResponse("No such profile") },
});

const duplicateRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-profiles/{id}/duplicate",
  tags,
  summary: "Copy a profile's rules into a new one that is bound to nobody",
  request: { params: CompanyScopedIdParam, body: { required: false, content: { "application/json": { schema: z.object({}) } } } },
  responses: { 201: { description: "The copy", content: { "application/json": { schema: ToolProfile } } }, 404: errorResponse("No such profile") },
});

const addEntryRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-profiles/{id}/entries",
  tags,
  summary: "Open or close one thing: an application, a connection, a tool, or an effect",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ToolProfileEntryCreate } } } },
  responses: {
    201: { description: "Added", content: { "application/json": { schema: ToolProfileEntry } } },
    403: errorResponse("An agent under review cannot be given a tool that writes"),
    404: errorResponse("No such profile"),
  },
});

const removeEntryRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tool-profiles/{id}/entries/{entryId}",
  tags,
  summary: "Take one rule back out",
  request: { params: EntryParam },
  responses: { 204: { description: "Removed" }, 404: errorResponse("No such entry on this profile") },
});

const bindRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-profiles/{id}/bindings",
  tags,
  summary: "Apply this profile to the organization, one agent, or one project",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ToolProfileBindingCreate } } } },
  responses: {
    201: { description: "Bound", content: { "application/json": { schema: ToolProfileBinding } } },
    403: errorResponse("An agent under review cannot be given a tool that writes"),
    404: errorResponse("No such profile, agent or project"),
    409: errorResponse("This profile is already bound to that"),
  },
});

const unbindRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tool-profiles/{id}/bindings/{bindingId}",
  tags,
  summary: "Stop applying this profile there",
  request: { params: BindingParam },
  responses: { 204: { description: "Removed" }, 404: errorResponse("No such binding on this profile") },
});

const newToolsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-profiles/{id}/new-tools",
  tags,
  summary: "What this profile has reached since it was last looked at",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "New tools", content: { "application/json": { schema: ToolProfileNewTools } } }, 404: errorResponse("No such profile") },
});

const reviewNewToolsRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-profiles/{id}/new-tools/review",
  tags,
  summary: "Accept what has arrived, so the next thing that does stands out",
  request: { params: CompanyScopedIdParam, body: { required: false, content: { "application/json": { schema: z.object({}) } } } },
  responses: { 200: { description: "The profile, reviewed as of now", content: { "application/json": { schema: ToolProfile } } }, 404: errorResponse("No such profile") },
});

export function toolProfileRoutes(deps: { toolProfiles: ToolProfilesService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.toolProfiles.list(c.req.valid("param").companyId) }, 200));
  app.openapi(createProfile, async (c) => c.json(await deps.toolProfiles.create(c.req.valid("param").companyId, c.req.valid("json")), 201));
  // Before the `{id}` routes: `effective` is a static segment where an id would sit.
  app.openapi(effectiveRoute, async (c) => {
    const { companyId, agentId } = c.req.valid("param");
    return c.json({ items: await deps.toolProfiles.effectiveTools(companyId, agentId) }, 200);
  });
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolProfiles.get(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolProfiles.patch(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(deleteRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.toolProfiles.remove(companyId, id);
    return c.body(null, 204);
  });
  app.openapi(duplicateRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolProfiles.duplicate(companyId, id), 201);
  });
  app.openapi(addEntryRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolProfiles.addEntry(companyId, id, c.req.valid("json")), 201);
  });
  app.openapi(removeEntryRoute, async (c) => {
    const { companyId, id, entryId } = c.req.valid("param");
    await deps.toolProfiles.removeEntry(companyId, id, entryId);
    return c.body(null, 204);
  });
  app.openapi(bindRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolProfiles.bind(companyId, id, c.req.valid("json")), 201);
  });
  app.openapi(unbindRoute, async (c) => {
    const { companyId, id, bindingId } = c.req.valid("param");
    await deps.toolProfiles.unbind(companyId, id, bindingId);
    return c.body(null, 204);
  });
  app.openapi(newToolsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolProfiles.newTools(companyId, id), 200);
  });
  app.openapi(reviewNewToolsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolProfiles.reviewNewTools(companyId, id), 200);
  });
  return app;
}
