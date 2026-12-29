import { authorizeMutation } from "../auth/run-authority";
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { Database } from "@hindsightai/db";
import { DashboardLayout, ReplaceDashboardLayout } from "@hindsightai/shared";
import { createActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { ForbiddenError } from "../errors";
import { readDashboardLayout, replaceDashboardLayout } from "../services/dashboard-layout";
import { requireLeadWhenAgent, requireOnTeam } from "../services/team-lead";
import { CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export function dashboardLayoutRoutes(db: Database, principal: PrincipalResolver) {
  const app = new OpenAPIHono<AppEnv>();
  const actorOf = createActorResolver(principal);
  const path = "/api/v1/companies/{companyId}/business-functions/{id}/dashboard-layout" as const;
  const responses = {
    200: {
      description: "Function dashboard with available bindings and revision",
      content: { "application/json": { schema: DashboardLayout } },
    },
    400: errorResponse("Invalid layout or metric binding"),
    403: errorResponse("Insufficient permission"),
    404: errorResponse("Function not found"),
    409: errorResponse("Dashboard revision changed"),
  };
  app.openapi(
    createRoute({
      method: "get",
      path,
      tags: ["Business functions"],
      summary: "Read the function's dashboard",
      request: { params: CompanyScopedIdParam },
      responses,
    }),
    async (c) => {
      const { companyId, id } = c.req.valid("param");
      const actor = await actorOf(c);
      return c.json(
        await db.transaction(async (tx) => {
          await authorizeMutation(tx, actor, { companyId, functionIds: [id], standing: true });
          if (actor.kind === "agent")
            await requireOnTeam(tx, companyId, id, actor.id, () => new ForbiddenError("This function belongs to another team."));
          return readDashboardLayout(tx, companyId, id);
        }),
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "put",
      path,
      tags: ["Business functions"],
      summary: "Replace the function's dashboard at its expected revision",
      request: {
        params: CompanyScopedIdParam,
        body: { required: true, content: { "application/json": { schema: ReplaceDashboardLayout } } },
      },
      responses,
    }),
    async (c) => {
      const { companyId, id } = c.req.valid("param");
      const input = c.req.valid("json");
      const actor = await actorOf(c);
      return c.json(
        await db.transaction(async (tx) => {
          await requireLeadWhenAgent(tx, companyId, id, actor, input.reason);
          return replaceDashboardLayout(tx, companyId, id, input.expectedRevision, input.definition);
        }),
        200,
      );
    },
  );
  return app;
}
