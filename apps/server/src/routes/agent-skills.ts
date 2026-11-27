import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AgentSkillWrite, AgentSkillWriteResult, Slug, TeamSkillList, TeamSkillRead, TeamSkillReadQuery } from "@hindsight-os/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { SkillService } from "../services/skills";
import { errorResponse } from "./responses";

export interface AgentSkillRouteDeps {
  skills: Pick<SkillService, "listForTeamOfAgent" | "readForAgent" | "writeByAgent">;
  principal: PrincipalResolver;
}

const tags = ["Agent (skills)"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });

/**
 * Part C1: the agent changes its team's skills. `list_skills`, `get_skill` and `write_skill` reach these routes.
 * A skill belongs to a team, and an agent reads and writes only the skills of its own team.
 */
const r = {
  list: createRoute({
    method: "get",
    path: "/api/v1/agents/me/skills",
    tags,
    summary: "list_skills: the skills of the agent's team, with the version and the agents that have each one",
    responses: { 200: json("Skills", TeamSkillList), 401: errorResponse("No agent key"), 409: errorResponse("The agent is on no team") },
  }),
  get: createRoute({
    method: "get",
    path: "/api/v1/agents/me/skills/{slug}",
    tags,
    summary: "get_skill: the files of one skill of the agent's team, at the current version or at the version named",
    request: { params: z.object({ slug: Slug }), query: TeamSkillReadQuery },
    responses: { 200: json("The skill", TeamSkillRead), 401: errorResponse("No agent key"), 404: errorResponse("The team has no such skill, or no such version"), 409: errorResponse("The agent is on no team") },
  }),
  write: createRoute({
    method: "post",
    path: "/api/v1/agents/me/skills",
    tags,
    summary: "write_skill: a new skill of the agent's team, or a new version of one, with the reason. A rule with the act change_skill holds it for a person",
    request: { body: { required: true, content: { "application/json": { schema: AgentSkillWrite } } } },
    responses: {
      201: json("Written", AgentSkillWriteResult),
      202: json("A rule holds the change. The request waits for a person", AgentSkillWriteResult),
      400: errorResponse("No reason, a file check failed, or the slug is not the name in SKILL.md"),
      401: errorResponse("No agent key"),
      404: errorResponse("One of the agents is not in the organization"),
      409: errorResponse("An agent named is of another team, a rule of the organization refuses the skill, the agent is on no team, or another write made the skill of the team at the same time"),
    },
  }),
};

export function agentSkillRoutes(deps: AgentSkillRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.list, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.skills.listForTeamOfAgent(p.companyId, p.agentId), 200);
  });
  app.openapi(r.get, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.skills.readForAgent(p.companyId, p.agentId, c.req.valid("param").slug, c.req.valid("query").version, p.taskId), 200);
  });
  app.openapi(r.write, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const { held, result } = await deps.skills.writeByAgent(p.companyId, { agentId: p.agentId, runId: p.runId, taskId: p.taskId }, c.req.valid("json"));
    return held ? c.json(result, 202) : c.json(result, 201);
  });
  return app;
}
