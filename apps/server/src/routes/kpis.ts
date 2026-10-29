import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { z } from "@hono/zod-openapi";
import { KpiReadingList, MeasureList } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { FactService } from "../services/facts";
import type { KpiService } from "../services/kpis";
import { CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface KpiRouteDeps {
  kpis: KpiService;
  facts: Pick<FactService, "listMeasures">;
}

const tags = ["KPIs"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const notFound = errorResponse("Company or business function not found");

/**
 * Every number a function reports, with what each one reads.
 *
 * One request fills a dashboard card: the KPI, the measure behind it, the value, the time the newest reading
 * was taken, and whether anything has verified it. A KPI nothing has read answers a null value and a fact
 * count of zero, so the screen can say it has never been read rather than drawing a nought.
 */
const readingsRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/business-functions/{id}/kpis",
  tags,
  summary: "The function's KPIs, each with its value, when it was read, and whether it is verified",
  request: { params: CompanyScopedIdParam },
  responses: { 200: json("KPIs and their readings", KpiReadingList), 400: errorResponse("Malformed id"), 404: notFound },
});

const measuresRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/business-functions/{id}/measures",
  tags,
  summary: "The numbers this function reports, and what reads each one",
  request: { params: CompanyScopedIdParam },
  responses: { 200: json("Measures", MeasureList), 400: errorResponse("Malformed id"), 404: notFound },
});

export function kpiRoutes(deps: KpiRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(readingsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.kpis.readingsOf(companyId, id) }, 200);
  });
  app.openapi(measuresRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.facts.listMeasures(companyId, id) }, 200);
  });
  return app;
}
