import { createRoute, OpenAPIHono, type z } from "@hono/zod-openapi";
import { AgentStageAdd, AgentStageRemove, AgentStageUpdate, FunctionOfCallQuery, PersonNoteList, PersonNotesQuery, StageDefinition, StageDefinitionList, TeamRuleList } from "@hindsight-os/shared";
import { requireAgentPrincipal, requireRun, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { TeamSetupService } from "../services/team-setup";
import { errorResponse } from "./responses";

export interface AgentTeamSetupRouteDeps {
  teamSetup: TeamSetupService;
  principal: PrincipalResolver;
}

const tags = ["Agent (team setup)"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });

/**
 * An agent reads how its team works, and the team lead changes it. `list_stages`, `update_stage`, `add_stage`, `remove_stage`, `list_rules` and
 * `list_notes_of_the_person` reach these routes.
 */
const r = {
  stages: createRoute({
    method: "get",
    path: "/api/v1/agents/me/stages",
    tags,
    summary: "list_stages: each stage of a function of the agent in full, with its owner, its skill, the stages after it and its rules",
    request: { query: FunctionOfCallQuery },
    responses: { 200: json("Stages", StageDefinitionList), 400: errorResponse("The agent gave no function, and the server cannot tell which one it means"), 401: errorResponse("No agent key"), 403: errorResponse("The function belongs to another team") },
  }),
  updateStage: createRoute({
    method: "patch",
    path: "/api/v1/agents/me/stages",
    tags,
    summary: "update_stage: the team lead changes the description, the owner or the skill of 1 stage. Each change has a row in stage_changes",
    request: { body: { required: true, content: { "application/json": { schema: AgentStageUpdate } } } },
    responses: {
      200: json("The stage after the change", StageDefinition),
      400: errorResponse("No part to change, no stage with the key, a key that 2 types have, or a skill that is of another team or turned off"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("Not the lead of the function, or the function belongs to another team"),
      404: errorResponse("The team has no skill with the slug, or the organization has no agent with the id"),
      409: errorResponse("A built-in skill"),
    },
  }),
  addStage: createRoute({
    method: "post",
    path: "/api/v1/agents/me/stages",
    tags,
    summary: "add_stage: the team lead puts a new stage into the flow, before another stage",
    request: { body: { required: true, content: { "application/json": { schema: AgentStageAdd } } } },
    responses: {
      201: json("The new stage", StageDefinition),
      400: errorResponse("No stage with the key in beforeStageKey, a key that 2 types have, or a skill that is of another team or turned off"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("Not the lead of the function, or the function belongs to another team"),
      404: errorResponse("The team has no skill with the slug, or the organization has no agent with the id"),
      409: errorResponse("The flow already has a stage with the key"),
    },
  }),
  removeStage: createRoute({
    method: "delete",
    path: "/api/v1/agents/me/stages",
    tags,
    summary: "remove_stage: the team lead takes a stage out of the flow. Refused while open work is in the stage or waits for it, and for the last stage",
    request: { query: AgentStageRemove },
    responses: {
      200: json("The stages after the change", StageDefinitionList),
      400: errorResponse("No stage with the key, or a key that 2 types have"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("Not the lead of the function, or the function belongs to another team"),
      409: errorResponse("Open work is in the stage, open tasks were written for it, it is the last stage, or it is the only stage before the last one"),
    },
  }),
  rules: createRoute({
    method: "get",
    path: "/api/v1/agents/me/rules",
    tags,
    summary: "list_rules: each active rule of the organization and of each function of the agent's team",
    responses: { 200: json("Rules", TeamRuleList), 401: errorResponse("No agent key") },
  }),
  notes: createRoute({
    method: "get",
    path: "/api/v1/agents/me/notes",
    tags,
    summary: "list_notes_of_the_person: the notes that the boss wrote for a function of the team lead, newest first, at most 50",
    request: { query: PersonNotesQuery },
    responses: { 200: json("Notes", PersonNoteList), 400: errorResponse("No function given and none is clear, or a cursor that no note has"), 401: errorResponse("No agent key"), 403: errorResponse("Not the lead of the function, or the function belongs to another team") },
  }),
};

export function agentTeamSetupRoutes(deps: AgentTeamSetupRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.stages, async (c) => c.json(await deps.teamSetup.listStages(await requireAgentPrincipal(deps.principal, c), c.req.valid("query").businessFunctionId), 200));
  app.openapi(r.updateStage, async (c) => c.json(await deps.teamSetup.updateStage(requireRun(await requireAgentPrincipal(deps.principal, c)), c.req.valid("json")), 200));
  app.openapi(r.addStage, async (c) => c.json(await deps.teamSetup.addStage(requireRun(await requireAgentPrincipal(deps.principal, c)), c.req.valid("json")), 201));
  app.openapi(r.removeStage, async (c) => c.json(await deps.teamSetup.removeStage(requireRun(await requireAgentPrincipal(deps.principal, c)), c.req.valid("query")), 200));
  app.openapi(r.rules, async (c) => c.json(await deps.teamSetup.listRules(await requireAgentPrincipal(deps.principal, c)), 200));
  app.openapi(r.notes, async (c) => c.json(await deps.teamSetup.listNotes(await requireAgentPrincipal(deps.principal, c), c.req.valid("query")), 200));
  return app;
}
