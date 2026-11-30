import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ToolPolicy, ToolPolicyCreate, ToolPolicyList, ToolPolicyPatch, ToolPolicyReorder, ToolPolicyTest, ToolPolicyTestResult } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { ToolPoliciesService } from "../services/tool-policies";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Tools"];

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-policies",
  tags,
  summary: "The rulebook, in the order it is read",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Policies", content: { "application/json": { schema: ToolPolicyList } } }, 404: errorResponse("Organization not found") },
});

const createPolicy = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-policies",
  tags,
  summary: "Write a rule; it takes a rank of its own at the position asked for",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ToolPolicyCreate } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: ToolPolicy } } },
    404: errorResponse("Organization not found"),
    409: errorResponse("This organization already has a rule with that name"),
  },
});

/**
 * Registered before the `{id}` routes, every one of them: Hono's router is first-match, so `…/tool-policies/test`
 * would otherwise resolve to the patch handler and answer a 400 on the uuid param. Task 7's `…/effective/agents`
 * has the same shape and the same ordering.
 */
const reorderRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-policies/reorder",
  tags,
  summary: "Set the whole order by naming every rule once, in the order it should run",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ToolPolicyReorder } } } },
  responses: {
    200: { description: "The rulebook in its new order", content: { "application/json": { schema: ToolPolicyList } } },
    400: errorResponse("Name every rule in the order it should run"),
    404: errorResponse("Organization not found"),
  },
});

const testRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-policies/test",
  tags,
  summary: "What would happen if this agent called this tool — without it happening",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ToolPolicyTest } } } },
  responses: {
    200: { description: "The decision, and which rule made it", content: { "application/json": { schema: ToolPolicyTestResult } } },
    404: errorResponse("No such agent or tool"),
  },
});

const trustRulesRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-policies/trust-rules",
  tags,
  summary: "The permissions that have been remembered, apart from the rest of the rulebook",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Remembered permissions", content: { "application/json": { schema: ToolPolicyList } } }, 404: errorResponse("Organization not found") },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/tool-policies/{id}",
  tags,
  summary: "Rename a rule, turn it off, or change what it matches — order moves through reorder alone",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ToolPolicyPatch } } } },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: ToolPolicy } } },
    400: errorResponse("A rate limit needs a limit, a window, and a scope"),
    404: errorResponse("No such policy"),
    409: errorResponse("This organization already has a rule with that name"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tool-policies/{id}",
  tags,
  summary: "Remove a rule; what it already decided stays on the invocation it decided",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Removed" }, 404: errorResponse("No such policy") },
});

const duplicateRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-policies/{id}/duplicate",
  tags,
  summary: "Copy a rule into a new one that is turned off until it is edited",
  request: { params: CompanyScopedIdParam, body: { required: false, content: { "application/json": { schema: z.object({}) } } } },
  responses: { 201: { description: "The copy", content: { "application/json": { schema: ToolPolicy } } }, 404: errorResponse("No such policy") },
});

const revokeRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-policies/{id}/revoke",
  tags,
  summary: "Take back a remembered permission, so the next call asks again",
  request: { params: CompanyScopedIdParam, body: { required: false, content: { "application/json": { schema: z.object({}) } } } },
  responses: {
    204: { description: "Revoked" },
    400: errorResponse("Only a remembered permission is revoked; a rule is edited or removed"),
    404: errorResponse("No such policy"),
  },
});

export function toolPolicyRoutes(deps: { toolPolicies: ToolPoliciesService; currentActor: CurrentActorResolver }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.toolPolicies.list(c.req.valid("param").companyId) }, 200));
  app.openapi(createPolicy, async (c) => c.json(await deps.toolPolicies.create(c.req.valid("param").companyId, c.req.valid("json")), 201));
  // Before the `{id}` routes: each of these three is a static segment where an id would sit.
  app.openapi(reorderRoute, async (c) => c.json({ items: await deps.toolPolicies.reorder(c.req.valid("param").companyId, c.req.valid("json").policyIds) }, 200));
  app.openapi(testRoute, async (c) => c.json(await deps.toolPolicies.test(c.req.valid("param").companyId, c.req.valid("json")), 200));
  app.openapi(trustRulesRoute, async (c) => c.json({ items: await deps.toolPolicies.trustRules(c.req.valid("param").companyId) }, 200));
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolPolicies.patch(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(deleteRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.toolPolicies.remove(companyId, id);
    return c.body(null, 204);
  });
  app.openapi(duplicateRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolPolicies.duplicate(companyId, id), 201);
  });
  app.openapi(revokeRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.toolPolicies.revoke(companyId, id, await deps.currentActor(c));
    return c.body(null, 204);
  });
  return app;
}
