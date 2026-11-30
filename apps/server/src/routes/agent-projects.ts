import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { AgentProjectCreate, Project } from "@hindsight-os/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { ProjectService } from "../services/projects";
import type { TrustService } from "../services/trust";
import { errorResponse } from "./responses";

const tags = ["Agent (projects)"];

/**
 * P10c R13: `AgentProjectCreate` is the body, so the dates are the door's own requirement rather than a sentence
 * in the tool description that a model may skip. The key is still optional because a model
 * should not have to invent one: left out, the server derives it from the name (`deriveProjectKey`). The lead is
 * optional for the same reason — a project an agent opens is the agent's unless it says otherwise.
 */
const createProjectRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/projects",
  tags,
  summary: "create_project: open a project for a bounded piece of work — when it starts, and when it ends",
  request: { body: { required: true, content: { "application/json": { schema: AgentProjectCreate } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: Project } } },
    400: errorResponse("Validation failed, the target date is before the start date, the target date is set on a schedule that is not by_date, or the parent already has a parent"),
    401: errorResponse("No agent key"),
    403: errorResponse("Missing claim"),
    404: errorResponse("The parent project or the lead is not this organization's"),
    409: errorResponse("The chosen key is in use or is the organization's task key"),
  },
});

export interface AgentProjectRouteDeps {
  principal: PrincipalResolver;
  trust: TrustService;
  projects: Pick<ProjectService, "createDerivingKey">;
}

/**
 * P10b Task 7: the door an agent opens a project through.
 *
 * Same claim as creating a task (`delegation:tasks:create`), which is in the standard preset: a project here is not a
 * governance object but the container the work lives in, and an agent that may delegate the work may name the box
 * it goes in.
 *
 * P10c R13, R14: what a project *is* is bounded work. The walk on 2026-10-24 found four projects opened through
 * this door, named after metrics, with no dates, holding twenty-eight tasks between them. The body now asks for
 * the start and the end, and refuses an end before a start.
 */
export function agentProjectRoutes(deps: AgentProjectRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();

  app.openapi(createProjectRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["delegation:tasks:create"]);
    const body = c.req.valid("json");
    const project = await deps.projects.createDerivingKey(p.companyId, {
      name: body.name,
      key: body.key,
      startDate: body.startDate,
      targetDate: body.targetDate,
      scheduleKind: body.scheduleKind,
      parentProjectId: body.parentProjectId,
      // The caller leads what it opened unless it hands the project to somebody else.
      lead: { kind: "agent", id: body.leadAgentId ?? p.agentId },
    });
    return c.json(project, 201);
  });

  return app;
}
