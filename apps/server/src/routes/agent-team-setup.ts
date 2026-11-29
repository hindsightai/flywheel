import { createRoute, OpenAPIHono, type z } from "@hono/zod-openapi";
import { FunctionOfCallQuery, StageDefinitionList } from "@hindsight-os/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { TeamSetupService } from "../services/team-setup";
import { errorResponse } from "./responses";

export interface AgentTeamSetupRouteDeps {
  teamSetup: TeamSetupService;
  principal: PrincipalResolver;
}

const tags = ["Agent (team setup)"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });

/** An agent reads how its team works. `list_stages` reaches this route. */
const r = {
  stages: createRoute({
    method: "get",
    path: "/api/v1/agents/me/stages",
    tags,
    summary: "list_stages: each stage of a function of the agent in full, with its owner, its skill, the stages after it and its rules",
    request: { query: FunctionOfCallQuery },
    responses: { 200: json("Stages", StageDefinitionList), 400: errorResponse("The agent gave no function, and the server cannot tell which one it means"), 401: errorResponse("No agent key"), 403: errorResponse("The function belongs to another team") },
  }),
};

export function agentTeamSetupRoutes(deps: AgentTeamSetupRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.stages, async (c) => c.json(await deps.teamSetup.listStages(await requireAgentPrincipal(deps.principal, c), c.req.valid("query").businessFunctionId), 200));
  return app;
}
