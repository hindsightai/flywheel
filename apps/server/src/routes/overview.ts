import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Overview, OverviewSeries, OverviewSeriesQuery } from "@hindsight-os/shared";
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
  summary: "Counts by status, the inbox size, the month's spend, the latest runs, and the 20 most recent activity rows",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Overview", content: { "application/json": { schema: Overview } } },
    404: errorResponse("Company not found"),
  },
});

const seriesRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/overview/series",
  tags: ["Overview"],
  summary: "Per-day counts for the dashboard charts: runs finished by outcome, tasks created by their status now, the success rate",
  request: { params: CompanyIdParam, query: OverviewSeriesQuery },
  responses: {
    200: { description: "One bucket per UTC day, oldest first", content: { "application/json": { schema: OverviewSeries } } },
    404: errorResponse("Company not found"),
  },
});

export function overviewRoutes(deps: OverviewRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(route, async (c) => c.json(await deps.overview.get(c.req.valid("param").companyId, await requireUser(deps.principal, c)), 200));
  app.openapi(seriesRoute, async (c) => {
    await requireUser(deps.principal, c);
    return c.json(await deps.overview.series(c.req.valid("param").companyId, c.req.valid("query").days), 200);
  });
  return app;
}
