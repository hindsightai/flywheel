import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AgentProjectCreate, Id, Project } from "@hindsight-os/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { ProjectService } from "../services/projects";
import type { TrustService } from "../services/trust";
import { IdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Agent (projects)"];

/**
 * P10c R13: `AgentProjectCreate` is the body, so the deliverable and both dates are the door's own requirement
 * rather than a sentence in the tool description that a model may skip. The key is still optional because a model
 * should not have to invent one: left out, the server derives it from the name (`deriveProjectKey`). The lead is
 * optional for the same reason — a project an agent opens is the agent's unless it says otherwise.
 */
const createProjectRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/projects",
  tags,
  summary: "create_project: open a project for a bounded piece of work — what it hands over, when it starts, when it ends",
  request: { body: { required: true, content: { "application/json": { schema: AgentProjectCreate } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: Project } } },
    400: errorResponse(
      "Validation failed, the target date is before the start date, the target date is set on a schedule that is not by_date, the parent already has a parent, or the key result is not on the named goal",
    ),
    401: errorResponse("No agent key"),
    403: errorResponse("Missing claim"),
    404: errorResponse("The goal, the key result, the parent project, or the lead is not this company's"),
    409: errorResponse("The chosen key is in use or is the company's task key"),
  },
});

/** Local and unnamed on purpose: a schema with a `.meta` id becomes a component, and `openapi.test.ts` pins that list. */
const AttachDeliverableBody = z.object({ artifactId: Id });

/**
 * P11d D4: the agent that leads a project names the artifact that satisfies its promise.
 *
 * No claim, which matches `hand_over` and `report_key_result`: claims gate kinds of power, and saying which of your
 * own company's things finishes your own project is not one. The lead rule in the service is the limit. The
 * boundary is asked as well, so an agent under review cannot reach a project the operator did not list for it.
 */
const attachDeliverableRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/projects/{id}/deliverable",
  tags,
  summary: "attach_deliverable: name the artifact that satisfies this project's deliverable",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: AttachDeliverableBody } } } },
  responses: {
    200: { description: "The project, with the deliverable attached", content: { "application/json": { schema: Project } } },
    401: errorResponse("No agent key"),
    403: errorResponse("The agent does not lead this project, or the project is outside its boundary"),
    404: errorResponse("The project or the artifact is not this company's"),
    409: errorResponse("The project already hands over a different deliverable"),
  },
});

export interface AgentProjectRouteDeps {
  principal: PrincipalResolver;
  trust: TrustService;
  projects: Pick<ProjectService, "createDerivingKey" | "attachDeliverable">;
}

/**
 * P10b Task 7: the door an agent opens a project through.
 *
 * Same claim as creating a task (`delegation:tasks:create`), which is in the standard preset: a project here is not a
 * governance object but the container the work of one key result lives in, and an agent that may delegate the work may
 * name the box it goes in. What a project *is* for is the key result it moves — so `keyResultId` is the field that
 * matters, and the service checks it is the company's own before anything is written.
 *
 * P10c R13, R14: and what a project *is* is bounded work. The walk on 2026-10-24 found four projects opened through
 * this door, named after metrics, with no dates and no deliverable, holding twenty-eight tasks between them. The
 * body now asks for the deliverable, the start and the end, and refuses an end before a start.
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
      deliverable: body.deliverable,
      startDate: body.startDate,
      targetDate: body.targetDate,
      scheduleKind: body.scheduleKind,
      goalId: body.goalId,
      keyResultId: body.keyResultId,
      parentProjectId: body.parentProjectId,
      // The caller leads what it opened unless it hands the project to somebody else.
      lead: { kind: "agent", id: body.leadAgentId ?? p.agentId },
    });
    return c.json(project, 201);
  });

  app.openapi(attachDeliverableRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const { id } = c.req.valid("param");
    // The boundary as well as the lead. `assertInsideBoundary` returns early for an agent with no boundary, so it
    // answers whether the operator listed this project. The service answers whether the agent owns it.
    await deps.trust.assertInsideBoundary(p, { projectId: id });
    return c.json(await deps.projects.attachDeliverable(p.companyId, id, c.req.valid("json").artifactId, { agentId: p.agentId }), 200);
  });

  return app;
}
