import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { Id } from "@hindsight-os/shared";
import { requireAgentPrincipal, requireRun, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { SEARCH_LIBRARY_DEFAULT, SEARCH_LIBRARY_MAX, type AgentMemoryService } from "../services/agent-memory";
import type { TrustService } from "../services/trust";
import { IdParam } from "./params";
import { errorResponse } from "./responses";

/** `use_skill` and `search_library`. */
export interface AgentMemoryRouteDeps {
  principal: PrincipalResolver;
  trust: Pick<TrustService, "assertInsideBoundary">;
  agentMemory: AgentMemoryService;
}

const tags = ["Agent (memory)"];

const UseSkillBody = z.object({ skill: z.string().trim().min(1).max(100) });
const UsedSkill = z.object({ taskId: Id, skill: z.object({ id: Id, slug: z.string() }) });

/** Plan Part W1: `teams` is a list of team slugs, split by commas. Without it, the search reads every team. */
const LibraryQuery = z.object({
  q: z.string().trim().min(1).max(500),
  limit: z.coerce.number().int().min(1).max(SEARCH_LIBRARY_MAX).default(SEARCH_LIBRARY_DEFAULT),
  teams: z.string().trim().max(1000).optional().openapi({ description: "Team slugs, split by commas. Only the documents of these teams. Without it, the documents of every team." }),
});
const LibraryResult = z.object({
  items: z.array(z.object({ id: Id, kind: z.enum(["research", "lookback", "source"]), title: z.string(), team: z.object({ slug: z.string(), name: z.string() }), createdAt: z.string(), text: z.string(), cut: z.boolean() })),
});

const useSkillRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/tasks/{id}/skill",
  tags,
  summary: "use_skill: the skill this task uses, from the agent's own skills",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: UseSkillBody } } } },
  responses: {
    200: { description: "The task and its skill", content: { "application/json": { schema: UsedSkill } } },
    400: errorResponse("A skill the agent does not have, or a task that uses another skill"),
    401: errorResponse("No agent key or no run"),
    403: errorResponse("Not the agent's own task"),
    404: errorResponse("Task not found"),
    409: errorResponse("The task is closed"),
  },
});

const searchLibraryRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/library",
  tags,
  summary: "search_library: the documents of the organization's library that best match the words, with their team and text",
  request: { query: LibraryQuery },
  responses: {
    200: { description: "The best matches first", content: { "application/json": { schema: LibraryResult } } },
    400: errorResponse("A team slug that the organization does not have"),
    401: errorResponse("No agent key"),
  },
});

export function agentMemoryRoutes(deps: AgentMemoryRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(useSkillRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: c.req.valid("param").id });
    return c.json(await deps.agentMemory.useSkill(p, c.req.valid("param").id, c.req.valid("json").skill), 200);
  });
  app.openapi(searchLibraryRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    const query = c.req.valid("query");
    const teamSlugs = (query.teams ?? "").split(",").map((slug) => slug.trim()).filter((slug) => slug !== "");
    return c.json(await deps.agentMemory.searchLibrary(p, query.q, query.limit, teamSlugs), 200);
  });
  return app;
}
