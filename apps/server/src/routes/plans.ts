import { createRoute, OpenAPIHono, type z } from "@hono/zod-openapi";
import { BusinessFunctionPlan, PlanAcceptedNow, PlanApprovalCreate, PlanWrite, PlanWritten, TaskInteraction } from "@hindsight-os/shared";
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
    summary: "The function's plan: the document, whether the boss accepted it, and the newest request to accept it",
    request: { params: CompanyScopedIdParam },
    responses: { 200: json("The plan", BusinessFunctionPlan), 404: errorResponse("Not found") },
  }),
  write: createRoute({
    method: "post",
    path: "/api/v1/agents/me/plan",
    tags: ["Agent (plan)"],
    summary: "write_plan: the team lead writes the whole plan, with the reason",
    request: body(PlanWrite),
    responses: {
      200: json("Current revision. accepted is true when no rule held the plan and this write accepted it", PlanWritten),
      400: errorResponse("No reason, no text, or too long"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("Not the lead of the function's team"),
      404: errorResponse("Business function not found"),
      409: errorResponse("The function has no north star that the boss confirmed, or the function has no pipeline, or testing is set"),
    },
  }),
  approval: createRoute({
    method: "post",
    path: "/api/v1/agents/me/plan/approval",
    tags: ["Agent (plan)"],
    summary: "request_plan_approval: the team lead asks to accept the plan's current revision. A rule decides whether the boss accepts it",
    request: body(PlanApprovalCreate),
    responses: {
      200: json("No rule holds the plan, so the server accepted it", PlanAcceptedNow),
      201: json("A rule holds the plan, so the boss decides this request", TaskInteraction),
      400: errorResponse("No plan written yet, or no task"),
      401: errorResponse("No agent key or no run"),
      403: errorResponse("Not the lead of the function's team"),
      404: errorResponse("Business function not found"),
      409: errorResponse("The function has no north star that the boss confirmed, or the boss accepted the plan already"),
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
    const result = await deps.plans.requestApproval(p, c.req.valid("json"));
    return "accepted" in result ? c.json(result, 200) : c.json(result, 201);
  });
  return app;
}
