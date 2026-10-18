import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { HealthResponse } from "@hindsight-os/shared";
import type { Config } from "../config";

export type Ping = () => Promise<{ ok: true; latencyMs: number } | { ok: false; latencyMs: number; error: string }>;

export interface HealthDeps {
  pingPostgres: Ping;
  pingHindsight: Ping;
}

const route = createRoute({
  method: "get",
  path: "/api/v1/health",
  tags: ["Health"],
  summary: "Liveness of the API and its dependencies",
  responses: {
    200: { description: "Health report", content: { "application/json": { schema: HealthResponse } } },
  },
});

export function healthRoutes(config: Config, deps: HealthDeps) {
  const app = new OpenAPIHono();
  app.openapi(route, async (c) => {
    const [postgres, hindsight] = await Promise.all([deps.pingPostgres(), deps.pingHindsight()]);
    const body = HealthResponse.parse({
      status: postgres.ok && hindsight.ok ? "ok" : "degraded",
      postgres,
      hindsight: { ...hindsight, url: config.hindsightUrl },
    });
    return c.json(body, 200);
  });
  return app;
}
