import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import {
  Environment,
  EnvironmentCapabilitiesSchema,
  EnvironmentCreate,
  EnvironmentDeleteImpact,
  EnvironmentLease,
  EnvironmentLeaseList,
  EnvironmentList,
  EnvironmentPatch,
  EnvironmentProbeConfig,
  EnvironmentProbeResult,
} from "@hindsight-os/shared";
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
  summary: "List the places this organization's work can run",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Environment list", content: { "application/json": { schema: EnvironmentList } } },
    404: errorResponse("Organization not found"),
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
    404: errorResponse("Organization not found"),
    409: errorResponse("Name in use, or a second local environment"),
    422: errorResponse("The driver or provider refused this configuration"),
  },
});

const capabilitiesRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/environments/capabilities",
  tags,
  summary: "What this server can actually do: the drivers, which coding tool runs under which, and each provider's own declaration",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Capabilities", content: { "application/json": { schema: EnvironmentCapabilitiesSchema } } },
    404: errorResponse("Organization not found"),
  },
});

const probeResponse = (description: string) => ({ description, content: { "application/json": { schema: EnvironmentProbeResult } } });

const probeRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/environments/{id}/probe",
  tags,
  summary: "Ask this place whether it works, and remember the answer",
  request: { params: CompanyScopedIdParam },
  responses: { 200: probeResponse("Probe result"), 404: errorResponse("Not found") },
});

const probeConfigRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/environments/probe-config",
  tags,
  summary: "Ask the same question about a draft, so the create form can say yes before anything is stored",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: EnvironmentProbeConfig } } } },
  responses: {
    200: probeResponse("Probe result"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Organization not found"),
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
    409: errorResponse("Name in use, or the organization default cannot be unset"),
    422: errorResponse("The driver or provider refused this configuration"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/environments/{id}",
  tags,
  summary: "Remove an environment; its agents fall back to the organization default",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Deleted" }, 404: errorResponse("Not found"), 409: errorResponse("This is the organization default") },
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

/**
 * A lease is the record of a sandbox the operator is paying for, which is why it is reachable by its **own** id
 * and not only through its environment: a lease deliberately outlives the environment it was taken in
 * (`on delete set null`), so a row the reaper is still working on would otherwise be unreadable exactly when it
 * matters most. Nothing here returns a credential — a lease carries the provider's own id for the thing it made
 * and never the configuration behind it.
 */
const leaseJson = (description: string) => ({ description, content: { "application/json": { schema: EnvironmentLease } } });

const leasesRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/environments/{id}/leases",
  tags,
  summary: "Every lease taken on this environment, newest first",
  request: { params: CompanyScopedIdParam },
  responses: {
    200: { description: "Lease list", content: { "application/json": { schema: EnvironmentLeaseList } } },
    404: errorResponse("Not found"),
  },
});

const leaseRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/environment-leases/{id}",
  tags,
  summary: "One lease, including one whose environment has since been deleted",
  request: { params: CompanyScopedIdParam },
  responses: { 200: leaseJson("Lease"), 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

const releaseLeaseRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/environment-leases/{id}/release",
  tags,
  summary: "Tear down what this lease holds and close it; works on a lease that failed to clean itself up",
  request: { params: CompanyScopedIdParam },
  responses: {
    200: leaseJson("Released"),
    404: errorResponse("Not found"),
    502: errorResponse("The provider would not tear it down; the lease stays open and is retried"),
  },
});

export function environmentRoutes(deps: EnvironmentRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.environments.list(c.req.valid("param").companyId) }, 200));
  app.openapi(createEnvironmentRoute, async (c) => c.json(await deps.environments.create(c.req.valid("param").companyId, c.req.valid("json")), 201));
  // Every static segment goes before `{id}`, so Hono matches the literal first and `…/environments/capabilities`
  // is never read as an environment id.
  app.openapi(capabilitiesRoute, async (c) => c.json(await deps.environments.capabilities(c.req.valid("param").companyId), 200));
  app.openapi(probeConfigRoute, async (c) => c.json(await deps.environments.probeConfig(c.req.valid("param").companyId, c.req.valid("json")), 200));
  app.openapi(probeRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.environments.probe(companyId, id), 200);
  });
  app.openapi(leasesRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.environments.leases(companyId, id) }, 200);
  });
  app.openapi(leaseRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.environments.lease(companyId, id), 200);
  });
  app.openapi(releaseLeaseRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.environments.releaseLease(companyId, id), 200);
  });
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
