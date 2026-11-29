import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { SetupChangeList } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { SetupChangeService } from "../services/setup-changes";
import { errorResponse } from "./responses";

/** The setup changes of a team. Any person of the organization reads them. */
export interface SetupChangeRouteDeps {
  setupChanges: Pick<SetupChangeService, "list">;
}

const list = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/teams/{id}/setup-changes",
  tags: ["Setup changes"],
  summary: "The setup changes the lead made after a note or a rule of the person, each with its kind and the person's words",
  request: { params: z.object({ companyId: z.uuid(), id: z.uuid() }) },
  responses: { 200: { description: "Setup changes", content: { "application/json": { schema: SetupChangeList } } }, 404: errorResponse("Organization or team not found") },
});

export function setupChangeRoutes(deps: SetupChangeRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(list, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.setupChanges.list(companyId, id) }, 200);
  });
  return app;
}
