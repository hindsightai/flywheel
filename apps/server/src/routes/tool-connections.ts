import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  ConnectionGrant,
  ConnectionGrantCreate,
  ConnectionGrantDelegationCreate,
  ConnectionGrantList,
  ToolCatalogEntry,
  ToolCatalogEntryList,
  ToolCatalogEntryStatus,
  ToolCatalogRefresh,
  ToolConnection,
  ToolConnectionCreate,
  ToolConnectionList,
  ToolConnectionPatch,
} from "@hindsight-os/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { ToolConnectionsService } from "../services/tool-connections";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Tools"];
const EntryParam = z.object({ companyId: z.uuid(), id: z.uuid(), entryId: z.uuid() });
const GrantParam = z.object({ companyId: z.uuid(), id: z.uuid(), grantId: z.uuid() });
const DelegationParam = GrantParam.extend({ delegationId: z.uuid() });
const CatalogQuery = z.object({ status: z.union([ToolCatalogEntryStatus, z.literal("all")]).default("active") });
/**
 * The operator stops offering one tool, or offers it again. The risk label is derived on every refresh, so a body
 * that names `riskLevel` gets 400: `.strict()` refuses any key the schema does not list.
 */
const CatalogEntryPatch = z.object({ status: ToolCatalogEntryStatus.optional(), quarantineReason: z.string().max(500).nullable().optional() }).strict();
const Delegation = z.object({ id: z.uuid(), grantId: z.uuid(), agentId: z.uuid(), createdAt: z.iso.datetime() });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-connections",
  tags,
  summary: "The configured connections, with how many tools each is offering",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Connections", content: { "application/json": { schema: ToolConnectionList } } }, 404: errorResponse("Organization not found") },
});

const createConnection = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-connections",
  tags,
  summary: "Configure a connection; it starts as a draft and is turned on once its catalog has been read",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ToolConnectionCreate } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: ToolConnection } } },
    400: errorResponse("A local tool server needs a command template"),
    404: errorResponse("No such application"),
    409: errorResponse("This organization already has a connection with that name"),
  },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}",
  tags,
  summary: "One connection, with its health and when its catalog was last read",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Connection", content: { "application/json": { schema: ToolConnection } } }, 404: errorResponse("No such connection") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}",
  tags,
  summary: "Change a connection, or turn it on",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ToolConnectionPatch } } } },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: ToolConnection } } },
    400: errorResponse("A local tool server needs a command template"),
    404: errorResponse("No such connection"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}",
  tags,
  summary: "Remove a connection, its catalog, its grants and the credentials bound to it",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Removed" }, 404: errorResponse("No such connection") },
});

const catalogRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}/catalog",
  tags,
  summary: "What this connection says it can do",
  request: { params: CompanyScopedIdParam, query: CatalogQuery },
  responses: { 200: { description: "Catalog", content: { "application/json": { schema: ToolCatalogEntryList } } }, 404: errorResponse("No such connection") },
});

const refreshRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}/catalog/refresh",
  tags,
  summary: "Read the connection's tools again, and say what changed",
  request: { params: CompanyScopedIdParam, body: { required: false, content: { "application/json": { schema: z.object({}) } } } },
  responses: {
    200: { description: "What changed", content: { "application/json": { schema: ToolCatalogRefresh } } },
    404: errorResponse("No such connection"),
    409: errorResponse("This connection is waiting on a credential"),
    502: errorResponse("The connection could not be reached"),
  },
});

const entryPatchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}/catalog/{entryId}",
  tags,
  summary: "Stop offering a tool, or offer it again",
  request: { params: EntryParam, body: { required: true, content: { "application/json": { schema: CatalogEntryPatch } } } },
  responses: { 200: { description: "Updated", content: { "application/json": { schema: ToolCatalogEntry } } }, 400: errorResponse("The body names a field that a patch cannot set, such as riskLevel"), 404: errorResponse("No such tool on this connection") },
});

const healthRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}/health-check",
  tags,
  summary: "Ask the connection whether it is reachable and has what it needs",
  request: { params: CompanyScopedIdParam, body: { required: false, content: { "application/json": { schema: z.object({}) } } } },
  responses: { 200: { description: "The connection, with its health as of now", content: { "application/json": { schema: ToolConnection } } }, 404: errorResponse("No such connection") },
});

const grantsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}/grants",
  tags,
  summary: "Who may use this connection",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Grants", content: { "application/json": { schema: ConnectionGrantList } } }, 404: errorResponse("No such connection") },
});

const grantRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}/grants",
  tags,
  summary: "Give this connection to the organization, or to one agent",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ConnectionGrantCreate } } } },
  responses: {
    201: { description: "Granted", content: { "application/json": { schema: ConnectionGrant } } },
    403: errorResponse("An agent under review cannot be given a tool that writes"),
    404: errorResponse("No such connection or agent"),
    409: errorResponse("That agent already has this connection"),
  },
});

const revokeRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}/grants/{grantId}",
  tags,
  summary: "Take the connection back, and the delegation with it",
  request: { params: GrantParam },
  responses: { 204: { description: "Revoked" }, 404: errorResponse("No such grant") },
});

const delegateRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}/grants/{grantId}/delegations",
  tags,
  summary: "Let one more agent use this grant",
  request: { params: GrantParam, body: { required: true, content: { "application/json": { schema: ConnectionGrantDelegationCreate } } } },
  responses: {
    201: { description: "Delegated", content: { "application/json": { schema: Delegation } } },
    403: errorResponse("An agent under review cannot be given a tool that writes"),
    404: errorResponse("No such grant or agent"),
    409: errorResponse("That agent already uses this grant"),
  },
});

const undelegateRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tool-connections/{id}/grants/{grantId}/delegations/{delegationId}",
  tags,
  summary: "Stop one agent using another's grant",
  request: { params: DelegationParam },
  responses: { 204: { description: "Removed" }, 404: errorResponse("No such delegation") },
});

export function toolConnectionRoutes(deps: { toolConnections: ToolConnectionsService; currentActor: CurrentActorResolver }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.toolConnections.listConnections(c.req.valid("param").companyId) }, 200));
  app.openapi(createConnection, async (c) => c.json(await deps.toolConnections.createConnection(c.req.valid("param").companyId, c.req.valid("json")), 201));
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolConnections.getConnection(companyId, id), 200);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolConnections.patchConnection(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(deleteRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.toolConnections.deleteConnection(companyId, id);
    return c.body(null, 204);
  });
  app.openapi(catalogRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.toolConnections.listCatalog(companyId, id, c.req.valid("query").status) }, 200);
  });
  app.openapi(refreshRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolConnections.refreshCatalog(companyId, id), 200);
  });
  app.openapi(entryPatchRoute, async (c) => {
    const { companyId, id, entryId } = c.req.valid("param");
    return c.json(await deps.toolConnections.patchCatalogEntry(companyId, id, entryId, c.req.valid("json")), 200);
  });
  app.openapi(healthRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolConnections.healthCheck(companyId, id), 200);
  });
  app.openapi(grantsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.toolConnections.listGrants(companyId, id) }, 200);
  });
  app.openapi(grantRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolConnections.createGrant(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 201);
  });
  app.openapi(revokeRoute, async (c) => {
    const { companyId, id, grantId } = c.req.valid("param");
    await deps.toolConnections.revokeGrant(companyId, id, grantId, await deps.currentActor(c));
    return c.body(null, 204);
  });
  app.openapi(delegateRoute, async (c) => {
    const { companyId, id, grantId } = c.req.valid("param");
    return c.json(await deps.toolConnections.delegateGrant(companyId, id, grantId, c.req.valid("json")), 201);
  });
  app.openapi(undelegateRoute, async (c) => {
    const { companyId, id, grantId, delegationId } = c.req.valid("param");
    await deps.toolConnections.revokeDelegation(companyId, id, grantId, delegationId);
    return c.body(null, 204);
  });
  return app;
}
