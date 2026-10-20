import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { SupervisorActionList } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { SupervisorService } from "../services/supervisor";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Supervisor"];

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/supervisor-actions",
  tags,
  summary: "Every stall the system resolved by itself, newest first, as a code and its parameters",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Actions", content: { "application/json": { schema: SupervisorActionList } } }, 404: errorResponse("Company not found") },
});

/**
 * The record, and only the record. There is no route that triggers a sweep: a manual trigger is a button the operator
 * would have to know to press, which is exactly what standing rule 2 forbids — the sweep is a runtime phase.
 */
export function supervisorRoutes(deps: { supervisor: SupervisorService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json(await deps.supervisor.list(c.req.valid("param").companyId), 200));
  return app;
}
