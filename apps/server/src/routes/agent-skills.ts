import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { CatalogReviewFile, AgentSkillEdit, AgentSkillWrite, AgentSkillWriteResult, Slug, TeamSkillFileRead, TeamSkillList, TeamSkillRead, TeamSkillReadQuery } from "@hindsightai/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { SkillService } from "../services/skills";
import { errorResponse } from "./responses";

export interface AgentSkillRouteDeps {
  skills: Pick<SkillService, "catalogFileForAgent" | "listForTeamOfAgent" | "readForAgent" | "readFileForAgent" | "writeByAgent" | "editByAgent">;
  principal: PrincipalResolver;
}

const tags = ["Agent (skills)"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });

/**
 * Part C1: the agent changes its team's skills. `list_skills`, `get_skill`, `write_skill` and `edit_skill` reach these
 * routes.
 * A skill belongs to a team, and an agent reads and writes only the skills of its own team.
 */
const r = {
  list: createRoute({
    method: "get",
    path: "/api/v1/agents/me/skills",
    tags,
    summary: "list_skills: the skills of the agent's team, with the version and the agents that have each one, and the organization skills that every agent reads",
    responses: { 200: json("Skills", TeamSkillList), 401: errorResponse("No agent key") },
  }),
  get: createRoute({
    method: "get",
    path: "/api/v1/agents/me/skills/{slug}",
    tags,
    summary: "get_skill: one skill of the agent's team, at the current version or at the version named. With no path, SKILL.md and the path and size of each other file. With a path, that one file",
    request: { params: z.object({ slug: Slug }), query: TeamSkillReadQuery },
    responses: { 200: json("The skill, or one file of it", z.union([TeamSkillRead, TeamSkillFileRead, CatalogReviewFile])), 401: errorResponse("No agent key"), 404: errorResponse("The agent reads no such skill, the skill has no such version, or the version has no such file") },
  }),
  write: createRoute({
    method: "post",
    path: "/api/v1/agents/me/skills",
    tags,
    summary: "write_skill: a new skill of the agent's team, or a new version of one, with the reason. A rule with the act change_skill holds it for the boss",
    request: { body: { required: true, content: { "application/json": { schema: AgentSkillWrite } } } },
    responses: {
      201: json("Written", AgentSkillWriteResult),
      202: json("A rule holds the change. The request waits for the boss", AgentSkillWriteResult),
      400: errorResponse("No reason, a file check failed, or the slug is not the name in SKILL.md"),
      401: errorResponse("No agent key"),
      404: errorResponse("One of the agents is not in the organization"),
      409: errorResponse("An agent named is of another team, a rule of the organization refuses the skill, the agent is on no team, or another write made the skill of the team at the same time"),
    },
  }),
  edit: createRoute({
    method: "post",
    path: "/api/v1/agents/me/skills/{slug}/edit",
    tags,
    summary: "edit_skill: 1 change of 1 file of a skill of the agent's team, as a new version with the reason. A rule with the act change_skill holds it for the boss",
    request: { params: z.object({ slug: Slug }), body: { required: true, content: { "application/json": { schema: AgentSkillEdit } } } },
    responses: {
      201: json("Written", AgentSkillWriteResult),
      202: json("A rule holds the change. The request waits for the boss", AgentSkillWriteResult),
      400: errorResponse("No reason, a find that does not match exactly 1 place, an empty append, or a file check failed after the change"),
      401: errorResponse("No agent key"),
      404: errorResponse("The team of the agent has no skill of that slug, or the skill has no such file"),
      409: errorResponse("The agent is on no team, or another write made the skill of the team at the same time"),
    },
  }),
};

export function agentSkillRoutes(deps: AgentSkillRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.list, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.skills.listForTeamOfAgent(p.companyId, p.agentId, p.taskId), 200);
  });
  app.openapi(r.get, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const { slug } = c.req.valid("param");
    const { path, version, catalogReview } = c.req.valid("query");
    if (catalogReview) return c.json(await deps.skills.catalogFileForAgent(p.companyId, p.agentId, slug, catalogReview, path ?? "SKILL.md"), 200);
    if (path !== undefined) return c.json(await deps.skills.readFileForAgent(p.companyId, p.agentId, slug, path, version, p.taskId), 200);
    return c.json(await deps.skills.readForAgent(p.companyId, p.agentId, slug, version, p.taskId), 200);
  });
  app.openapi(r.write, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const { held, result } = await deps.skills.writeByAgent(p.companyId, { agentId: p.agentId, taskId: p.taskId, runId: p.runId }, c.req.valid("json"));
    return held ? c.json(result, 202) : c.json(result, 201);
  });
  app.openapi(r.edit, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const { held, result } = await deps.skills.editByAgent(p.companyId, { agentId: p.agentId, taskId: p.taskId, runId: p.runId }, c.req.valid("param").slug, c.req.valid("json"));
    return held ? c.json(result, 202) : c.json(result, 201);
  });
  return app;
}
