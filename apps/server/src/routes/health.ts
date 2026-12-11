import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { ProbeResult } from "@hindsight-os/shared";
import { describeError, HealthResponse, RuntimeHealth } from "@hindsight-os/shared";
import { CompanyIdParam } from "./params";
import type { Config } from "../config";
import type { AppEnv } from "../env";
import { errorResponse } from "./responses";

/** A dependency probe. Implementations should resolve with `{ ok: false, error }` rather than reject; `settle` enforces that defensively. */
export type Ping = () => Promise<ProbeResult>;

export interface HealthDeps {
  pingPostgres: Ping;
  pingHindsight: Ping;
  /** Part E, Task E2: the runtime problem of one organization's agents with no known fix, or null. Absent in tests that do not need it. */
  runtimeProblem?: (companyId: string) => Promise<"cannot_save_files" | "shell_unavailable" | null>;
}

/**
 * The probe of the memory service. In fake mode the server calls no memory service, so the probe calls none and
 * answers that memory works.
 */
export function hindsightPing(config: Pick<Config, "hindsightMode" | "hindsightUrl">, probe: (url: string, options: { timeoutMs: number }) => Promise<ProbeResult>): Ping {
  return config.hindsightMode === "fake" ? async () => ({ ok: true, latencyMs: 0 }) : () => probe(config.hindsightUrl, { timeoutMs: 2000 });
}

/** A rejecting probe must degrade the report, never fail the whole health request. */
async function settle(ping: Ping): Promise<ProbeResult> {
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

/** Part E, Task E2: the runtime of this organization's agents. A GET, so the guard asks for `company:read`. */
const runtimeRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/runtime-health",
  tags: ["Health"],
  summary: "Whether this organization's agents can save files and run commands",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "The runtime of the organization's agents", content: { "application/json": { schema: RuntimeHealth } } } },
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
  app.openapi(runtimeRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    // A read that fails shows no problem: the banner must not depend on it.
    const problem = deps.runtimeProblem ? await deps.runtimeProblem(companyId).catch(() => null) : null;
    return c.json({ ok: problem === null, problem }, 200);
  });
  return app;
}
