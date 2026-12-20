import { createRoute, OpenAPIHono, type z } from "@hono/zod-openapi";
import { ConnectionSuggestion, Improvement, ImprovementList } from "@hindsightai/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { ImprovementService } from "../services/improvements";
import type { TrustService } from "../services/trust";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface ImprovementRouteDeps {
  improvements: ImprovementService;
  principal: PrincipalResolver;
  trust: Pick<TrustService, "assertInsideBoundary">;
}

const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });

/**
 * Part 1: ways to do better. The open setup tasks that hold nothing, and the lead's suggestion of a tool.
 *
 * The lists are reads, so the company guard asks for `company:read`, the capability that reads tasks.
 */
const r = {
  ofFunction: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/business-functions/{id}/improvements",
    tags: ["Business functions"],
    summary: "Ways to do better: the open optional connect tasks and asks of one function",
    request: { params: CompanyScopedIdParam },
    responses: { 200: json("The improvements, oldest first", ImprovementList), 404: errorResponse("Business function not found") },
  }),
  ofCompany: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/improvements",
    tags: ["Business functions"],
    summary: "Ways to do better, for every function of the organization",
    request: { params: CompanyIdParam },
    responses: { 200: json("The improvements, oldest first", ImprovementList) },
  }),
  suggest: createRoute({
    method: "post",
    path: "/api/v1/agents/me/connection-suggestions",
    tags: ["Agent (setup)"],
    summary: "suggest_connection: an agent tells the boss a tool would make the work better. It holds nothing.",
    request: { body: { required: true, content: { "application/json": { schema: ConnectionSuggestion } } } },
    responses: {
      201: json("The optional connect task, as a way to do better", Improvement),
      400: errorResponse("No reason or cost, both or neither of slotKey and kind, or a slot the entry does not name"),
      401: errorResponse("No agent key"),
      404: errorResponse("Business function not found"),
      409: errorResponse("already_suggested, dismissed_recently or already_connected"),
    },
  }),
};

export function improvementRoutes(deps: ImprovementRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.ofFunction, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.improvements.list(companyId, id) }, 200);
  });
  app.openapi(r.ofCompany, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json({ items: await deps.improvements.listForCompany(companyId) }, 200);
  });
  app.openapi(r.suggest, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    if (p.taskId) await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.improvements.suggestConnection(p.companyId, p.agentId, c.req.valid("json"), p.taskId), 201);
  });
  return app;
}
