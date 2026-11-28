import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { Id } from "@hindsight-os/shared";
import { requireAgentPrincipal, requireRun, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { TaskSkillService } from "../services/task-skill";
import type { TrustService } from "../services/trust";
import { IdParam } from "./params";
import { errorResponse } from "./responses";

/** The route of `use_skill`. */
export interface TaskSkillRouteDeps {
  principal: PrincipalResolver;
  trust: Pick<TrustService, "assertInsideBoundary">;
  taskSkill: TaskSkillService;
}

const tags = ["Agent (skills)"];

const UseSkillBody = z.object({ skill: z.string().trim().min(1).max(100) });
const UsedSkill = z.object({ taskId: Id, skill: z.object({ id: Id, slug: z.string() }) });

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

export function taskSkillRoutes(deps: TaskSkillRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(useSkillRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: c.req.valid("param").id });
    return c.json(await deps.taskSkill.useSkill(p, c.req.valid("param").id, c.req.valid("json").skill), 200);
  });
  return app;
}
