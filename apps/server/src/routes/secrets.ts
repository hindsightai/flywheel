import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { CompanySecretList, CompanySecretPut, SecretKey } from "@hindsight-os/shared";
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
  summary: "Which secret keys this company has stored (never their values)",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Stored keys", content: { "application/json": { schema: CompanySecretList } } }, 404: errorResponse("Company not found") },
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
  responses: { 204: { description: "Deleted" }, 400: errorResponse("Validation failed"), 404: errorResponse("Not found") },
});

export function secretRoutes(deps: { secrets: SecretsService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json({ items: await deps.secrets.list(c.req.valid("param").companyId) }, 200));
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
  return app;
}
