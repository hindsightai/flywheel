import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { HealthResponse } from "@hindsight-os/shared";
import { describeError } from "@hindsight-os/hindsight-client";
import type { Config } from "../config";
import type { AppEnv } from "../env";
import { errorResponse } from "./responses";

export type PingResult = { ok: true; latencyMs: number } | { ok: false; latencyMs: number; error: string };

/** A dependency probe. Implementations should resolve with `{ ok: false, error }` rather than reject; `settle` enforces that defensively. */
export type Ping = () => Promise<PingResult>;

export interface HealthDeps {
  pingPostgres: Ping;
  pingHindsight: Ping;
}

/** A rejecting probe must degrade the report, never fail the whole health request. */
async function settle(ping: Ping): Promise<PingResult> {
  try {
    return await ping();
  } catch (err) {
    return { ok: false, latencyMs: 0, error: describeError(err) };
  }
}

const route = createRoute({
  method: "get",
  path: "/api/v1/health",
  tags: ["Health"],
  summary: "Liveness of the API and its dependencies",
  responses: {
    200: { description: "Health report", content: { "application/json": { schema: HealthResponse } } },
    500: errorResponse("Unexpected failure"),
  },
});

export function healthRoutes(config: Config, deps: HealthDeps) {
  // Route modules always bind AppEnv — never `new OpenAPIHono()` bare, or requestId and log lose their types.
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(route, async (c) => {
    const [postgres, hindsight] = await Promise.all([settle(deps.pingPostgres), settle(deps.pingHindsight)]);
    const parsed = HealthResponse.safeParse({
      status: postgres.ok && hindsight.ok ? "ok" : "degraded",
      postgres,
      hindsight: { ...hindsight, url: config.hindsightUrl },
    });
    // Our own response failing our own schema is a server bug, not a client validation error.
    if (!parsed.success) throw new Error("Health response failed its own schema: " + parsed.error.message);
    return c.json(parsed.data, 200);
  });
  return app;
}
