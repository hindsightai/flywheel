import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { DetectedHarnessList } from "@hindsight-os/shared";
import type { AdapterRegistry } from "../adapters/registry";
import type { AppEnv } from "../env";

const tags = ["Instance"];

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/instance/harnesses",
  tags,
  summary: "The harnesses this server can run agents on: what is installed, its config fields, and the recommended one",
  responses: { 200: { description: "Detected harnesses", content: { "application/json": { schema: DetectedHarnessList } } } },
});

export function harnessRoutes(deps: { registry: AdapterRegistry }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json(await deps.registry.describe(), 200));
  return app;
}
