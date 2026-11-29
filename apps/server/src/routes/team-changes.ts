import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ReasonChanges, ReasonChangesQuery } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { TeamChangeService } from "../services/team-changes";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

/** The changes that a team made to how it works. Any person of the organization reads them. */
export interface TeamChangeRouteDeps {
  teamChanges: Pick<TeamChangeService, "forReason">;
}

const tags = ["Team changes"];

const forReason = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/reason-changes",
  tags,
  summary: "What the team did for 1 note or 1 rule of the person: the reason, the lead's task and each change, oldest first",
  request: { params: CompanyIdParam, query: ReasonChangesQuery },
  responses: {
    200: { description: "The reason and its changes", content: { "application/json": { schema: ReasonChanges } } },
    400: errorResponse("No task and no note given, or both given"),
    404: errorResponse("Organization, task or note not found, or the task has no reason of a change"),
  },
});

export function teamChangeRoutes(deps: TeamChangeRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(forReason, async (c) => c.json(await deps.teamChanges.forReason(c.req.valid("param").companyId, c.req.valid("query")), 200));
  return app;
}
