import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Overview } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { OverviewService } from "../services/overview";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface OverviewRouteDeps {
  overview: OverviewService;
  principal: PrincipalResolver;
}

const route = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/overview",
  tags: ["Overview"],
  summary: "What waits on you across the organization, and one row per team: its waiting items, its main measure and its spend this month",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Overview", content: { "application/json": { schema: Overview } } },
    404: errorResponse("Organization not found"),
  },
});

export function overviewRoutes(deps: OverviewRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(route, async (c) => {
    await requireUser(deps.principal, c);
    return c.json(await deps.overview.get(c.req.valid("param").companyId), 200);
  });
  return app;
}
