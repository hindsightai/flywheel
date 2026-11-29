import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ReasonChanges, ReasonChangesQuery, StageHistory, StageHistoryQuery } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { TeamChangeService } from "../services/team-changes";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

/** The changes that a team made to how it works. Any person of the organization reads them. */
export interface TeamChangeRouteDeps {
  teamChanges: Pick<TeamChangeService, "forReason" | "stageHistory">;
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

const stageHistory = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/pipelines/{id}/stages/{stageId}/history",
  tags,
  summary: "One stage in full with the text of its skill, and its history, newest first: each version of the skill, each change to the stage and each rule made or removed, at most 50",
  request: { params: z.object({ companyId: z.uuid(), id: z.uuid(), stageId: z.uuid() }), query: StageHistoryQuery },
  responses: {
    200: { description: "The stage and 1 page of its history", content: { "application/json": { schema: StageHistory } } },
    400: errorResponse("A cursor that no item of the stage has"),
    404: errorResponse("Organization, pipeline or stage not found"),
  },
});

export function teamChangeRoutes(deps: TeamChangeRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(forReason, async (c) => c.json(await deps.teamChanges.forReason(c.req.valid("param").companyId, c.req.valid("query")), 200));
  app.openapi(stageHistory, async (c) => {
    const { companyId, id, stageId } = c.req.valid("param");
    return c.json(await deps.teamChanges.stageHistory(companyId, id, stageId, c.req.valid("query")), 200);
  });
  return app;
}
