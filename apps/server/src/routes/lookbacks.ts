import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Lookback, LookbackRecord } from "@hindsight-os/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { MemoryService } from "../services/memory";
import { errorResponse } from "./responses";

export interface LookbackRouteDeps {
  memory: Pick<MemoryService, "recordLookback">;
  principal: PrincipalResolver;
}

/**
 * Part 5, Task 5.3: `record_lookback`. An agent says what went wrong on a deliverable, why, and what it will do
 * differently. Memory keeps it as `kind:lookback` under `lookback:<task id>:<agent id>`.
 */
const recordRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/lookbacks",
  tags: ["Agent (memory)"],
  summary: "record_lookback: an agent records its look-back on a task it worked or filed",
  request: { body: { required: true, content: { "application/json": { schema: LookbackRecord } } } },
  responses: {
    201: { description: "Look-back recorded", content: { "application/json": { schema: Lookback } } },
    400: errorResponse("Validation failed"),
    401: errorResponse("No agent key"),
    403: errorResponse("The agent did not work or file this task"),
    404: errorResponse("Task not found"),
  },
});

export function lookbackRoutes(deps: LookbackRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(recordRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.memory.recordLookback(p.companyId, p.agentId, c.req.valid("json")), 201);
  });
  return app;
}
