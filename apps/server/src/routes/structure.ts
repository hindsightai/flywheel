import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ObjectiveStructure } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { StructureService } from "../services/structure";
import { CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface StructureRouteDeps {
  structure: StructureService;
}

/**
 * P10c R25; spec §7.2. The objective page's one call.
 *
 * Addressed by id, like every other goal route, while the page's route carries the slug: the page resolves the
 * slug through `GET /goals/by-slug/{slug}` and asks for the structure by the id it gets back. Mounted beside the
 * goal routes rather than inside them because it is an aggregate over four services' rows, not another goal read.
 */
const structureRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/goals/{id}/structure",
  tags: ["Goals"],
  summary: "Everything the objective page draws: the plan, the work, and what waits for the Boss",
  request: { params: CompanyScopedIdParam },
  responses: {
    200: { description: "The objective's structure", content: { "application/json": { schema: ObjectiveStructure } } },
    400: errorResponse("Malformed id"),
    404: errorResponse("Company or goal not found"),
  },
});

export function structureRoutes(deps: StructureRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(structureRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.structure.objective(companyId, id), 200);
  });
  return app;
}
