import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  CompanySecretDetailList,
  CompanySecretPut,
  CompanySecretRotate,
  CompanySecretVersionList,
  SecretAccessEventList,
  SecretKey,
  SecretProviderConfigList,
  UserSecretDefinition,
  UserSecretDefinitionCreate,
  UserSecretDefinitionList,
} from "@hindsight-os/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { SecretsService } from "../services/secrets";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Secrets"];
const KeyParam = z.object({ companyId: z.uuid(), key: SecretKey });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/secrets",
  tags,
  summary: "Which secrets this company has stored, with their version and fingerprint (never their values)",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Stored secrets", content: { "application/json": { schema: CompanySecretDetailList } } }, 404: errorResponse("Company not found") },
});

const putRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/secrets/{key}",
  tags,
  summary: "Store or replace a secret value, encrypted at rest",
  request: { params: KeyParam, body: { required: true, content: { "application/json": { schema: CompanySecretPut } } } },
  responses: {
    204: { description: "Stored" },
    400: errorResponse("Validation failed"),
    404: errorResponse("Company not found"),
    503: errorResponse("Secrets are not configured on this instance"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/secrets/{key}",
  tags,
  summary: "Delete a secret",
  request: { params: KeyParam },
  responses: {
    204: { description: "Deleted" },
    400: errorResponse("Validation failed"),
    404: errorResponse("Not found"),
    409: errorResponse("Something still requires this secret"),
  },
});

const rotateRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/secrets/{key}/rotate",
  tags,
  summary: "Replace a secret's value, keeping the old version in its history",
  request: { params: KeyParam, body: { required: true, content: { "application/json": { schema: CompanySecretRotate } } } },
  responses: {
    204: { description: "Rotated" },
    400: errorResponse("Validation failed"),
    404: errorResponse("No such secret — a rotation never creates one"),
    503: errorResponse("Secrets are not configured on this instance"),
  },
});

const versionsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/secrets/{key}/versions",
  tags,
  summary: "A secret's version history: a number, a state and eight hex characters per version",
  request: { params: KeyParam },
  responses: { 200: { description: "Versions, newest first", content: { "application/json": { schema: CompanySecretVersionList } } }, 404: errorResponse("No such secret") },
});

const accessEventsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/secret-access-events",
  tags,
  summary: "Who resolved which secret, when, and whether it was there",
  request: { params: CompanyIdParam, query: z.object({ key: SecretKey.optional(), limit: z.coerce.number().int().min(1).max(500).optional() }) },
  responses: { 200: { description: "Access events, newest first", content: { "application/json": { schema: SecretAccessEventList } } }, 404: errorResponse("Company not found") },
});

const providersRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/secret-providers",
  tags,
  summary: "Where this company's secrets live, and whether that store is reachable",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Providers", content: { "application/json": { schema: SecretProviderConfigList } } }, 404: errorResponse("Company not found") },
});

const userSecretListRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/user-secrets",
  tags,
  summary: "What every member must supply, and whether this one has",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Declarations", content: { "application/json": { schema: UserSecretDefinitionList } } }, 404: errorResponse("Company not found") },
});

const userSecretCreateRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/user-secrets",
  tags,
  summary: "Declare a key every member must supply",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: UserSecretDefinitionCreate } } } },
  responses: {
    201: { description: "Declared", content: { "application/json": { schema: UserSecretDefinition } } },
    400: errorResponse("Validation failed"),
    404: errorResponse("Company not found"),
    409: errorResponse("This company already asks for that key"),
  },
});

const userSecretDeleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/user-secrets/{key}",
  tags,
  summary: "Stop asking members for a key",
  request: { params: KeyParam },
  responses: { 204: { description: "No longer asked for" }, 400: errorResponse("Validation failed"), 404: errorResponse("No such declaration") },
});

const userSecretValueRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/user-secrets/{key}/value",
  tags,
  summary: "Supply your own value for a declared key, encrypted at rest",
  request: { params: KeyParam, body: { required: true, content: { "application/json": { schema: CompanySecretPut } } } },
  responses: {
    204: { description: "Stored" },
    400: errorResponse("Validation failed"),
    404: errorResponse("No such declaration"),
    503: errorResponse("Secrets are not configured on this instance"),
  },
});

export function secretRoutes(deps: { secrets: SecretsService; currentActor: CurrentActorResolver }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.secrets.detail(c.req.valid("param").companyId) }, 200));
  app.openapi(putRoute, async (c) => {
    const { companyId, key } = c.req.valid("param");
    await deps.secrets.put(companyId, key, c.req.valid("json").value);
    return c.body(null, 204);
  });
  app.openapi(deleteRoute, async (c) => {
    const { companyId, key } = c.req.valid("param");
    await deps.secrets.remove(companyId, key);
    return c.body(null, 204);
  });
  app.openapi(rotateRoute, async (c) => {
    const { companyId, key } = c.req.valid("param");
    // Every route here is the operator's (the agent surface refuses an agent key), so the actor is always a person.
    await deps.secrets.rotate(companyId, key, c.req.valid("json").value, await deps.currentActor(c));
    return c.body(null, 204);
  });
  app.openapi(versionsRoute, async (c) => {
    const { companyId, key } = c.req.valid("param");
    return c.json({ items: await deps.secrets.versions(companyId, key) }, 200);
  });
  app.openapi(accessEventsRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    const { key, limit } = c.req.valid("query");
    return c.json({ items: await deps.secrets.accessEvents(companyId, { key, limit }) }, 200);
  });
  app.openapi(providersRoute, async (c) => c.json({ items: await deps.secrets.providers(c.req.valid("param").companyId) }, 200));
  app.openapi(userSecretListRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json({ items: await deps.secrets.userSecrets(companyId, (await deps.currentActor(c)).id) }, 200);
  });
  app.openapi(userSecretCreateRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json(await deps.secrets.declareUserSecret(companyId, c.req.valid("json"), (await deps.currentActor(c)).id), 201);
  });
  app.openapi(userSecretDeleteRoute, async (c) => {
    const { companyId, key } = c.req.valid("param");
    await deps.secrets.archiveUserSecret(companyId, key);
    return c.body(null, 204);
  });
  app.openapi(userSecretValueRoute, async (c) => {
    const { companyId, key } = c.req.valid("param");
    await deps.secrets.putUserSecretValue(companyId, key, (await deps.currentActor(c)).id, c.req.valid("json").value);
    return c.body(null, 204);
  });
  return app;
}
