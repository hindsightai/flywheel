import { createRoute, OpenAPIHono, type z } from "@hono/zod-openapi";
import { BusinessFunctionPlan, DocumentDetail, PlanApprovalCreate, PlanWrite, TaskInteraction } from "@hindsight-os/shared";
import { requireAgentPrincipal, requireRun, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { PlanService } from "../services/plans";
import type { TrustService } from "../services/trust";
import { CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface PlanRouteDeps {
  plans: PlanService;
  principal: PrincipalResolver;
  trust: Pick<TrustService, "requireClaims" | "assertInsideBoundary">;
}

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { "application/json": { schema } } } });

/**
 * Part 9: the plan of a business function.
 *
 * The screens read it at `GET .../business-functions/{id}/plan`. Its history and its restore are the document's
 * own routes. The lead writes it with `write_plan` and asks the person to accept it with `request_plan_approval`.
 */
const r = {
  get: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/business-functions/{id}/plan",
    tags: ["Business functions"],
    summary: "The function's plan: the document, whether the person accepted it, and the newest request to accept it",
    request: { params: CompanyScopedIdParam },
    responses: { 200: json("The plan", BusinessFunctionPlan), 404: errorResponse("Not found") },
  }),
  write: createRoute({
    method: "post",
    path: "/api/v1/agents/me/plan",
    tags: ["Agent (plan)"],
    summary: "write_plan: the team lead writes the whole plan under its seven headings, with the reason",
    request: body(PlanWrite),
    responses: {
      200: json("Current revision", DocumentDetail),
      400: errorResponse("No reason, a missing heading, or too long"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("Not the lead of the function's team"),
      404: errorResponse("Business function not found"),
    },
  }),
  approval: createRoute({
    method: "post",
    path: "/api/v1/agents/me/plan/approval",
    tags: ["Agent (plan)"],
    summary: "request_plan_approval: the team lead asks the person to accept the plan's current revision, on the run's task",
    request: body(PlanApprovalCreate),
    responses: {
      201: json("Requested", TaskInteraction),
      400: errorResponse("A missing heading, or no task"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("Not the lead of the function's team"),
      404: errorResponse("Business function not found"),
      409: errorResponse("The person accepted the plan already"),
    },
  }),
};

export function planRoutes(deps: PlanRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.get, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.plans.get(companyId, id), 200);
  });
  app.openapi(r.write, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    return c.json(await deps.plans.write(p, c.req.valid("json")), 200);
  });
  app.openapi(r.approval, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.requireClaims(p, ["governance:approvals:request"]);
    if (p.taskId) await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.plans.requestApproval(p, c.req.valid("json")), 201);
  });
  return app;
}
