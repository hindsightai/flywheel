import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { z } from "@hono/zod-openapi";
import { ConnectorMetricSource, Id, KpiReadingList, KpiTargetSet, KpiTargetSetResult, Measure, MeasureDefine, MeasureList, ProgressQuery } from "@hindsight-os/shared";
import { requireAgentPrincipal, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { FactService } from "../services/facts";
import type { KpiService } from "../services/kpis";
import { CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface KpiRouteDeps {
  kpis: KpiService;
  facts: Pick<FactService, "listMeasures" | "configureSource" | "rename" | "define">;
  currentActor: CurrentActorResolver;
  principal: PrincipalResolver;
}

const tags = ["KPIs"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const notFound = errorResponse("Organization or business function not found");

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
  request: { params: CompanyScopedIdParam, query: ProgressQuery },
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

/**
 * Part 6, Task 6.2: a number the team reports from now on.
 *
 * A person may declare one. An agent may declare one only as the lead of the function's team, with a reason.
 * The progress route lists it as a change to the team.
 */
const renameRoute = createRoute({
  method: "patch", path: "/api/v1/companies/{companyId}/business-functions/{id}/measures", tags,
  summary: "Rename a measure and keep its existing series",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: z.union([
    z.object({ measureId: Id, name: z.string().trim().min(1).max(120), reason: z.string().trim().min(1).max(1000) }).strict(),
    z.object({ measureId: Id, sourceBinding: ConnectorMetricSource, reason: z.string().trim().min(1).max(1000) }).strict(),
  ]) } } } },
  responses: { 200: json("Measure", Measure), 403: errorResponse("Only the lead may rename a measure"), 404: notFound },
});

const declareMeasureRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/business-functions/{id}/measures",
  tags,
  summary: "Declare a number this function reports. An agent must lead the function's team and give a reason",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: MeasureDefine } } } },
  responses: {
    201: json("Measure", Measure),
    400: errorResponse("Validation failed"),
    403: errorResponse("Only the team lead shapes the team's work"),
    404: notFound,
    409: errorResponse("The function already reports a number with that key"),
  },
});

/**
 * set_target: the lead sets the target of one number and the day to reach it.
 *
 * The measure key goes in the body. A KPI's key is its measure's key. The route sits under `/agents/me`, which
 * the agent surface allows whole, so no slug needs to match a UUID slot.
 */
const setTargetRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/kpi-targets",
  tags: ["Agent (facts)"],
  summary: "set_target: the team lead sets the target, the start value and the day, with the reason",
  request: { body: { required: true, content: { "application/json": { schema: KpiTargetSet } } } },
  responses: {
    200: json("The KPI with its target", KpiTargetSetResult),
    400: errorResponse("Validation failed"),
    401: errorResponse("No agent key"),
    403: errorResponse("Only the team lead shapes the team's work"),
    404: errorResponse("Organization, function or number not found"),
    409: errorResponse("Nothing has read the number yet"),
  },
});

export function kpiRoutes(deps: KpiRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(readingsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.kpis.readingsOf(companyId, id, c.req.valid("query")) }, 200);
  });
  app.openapi(measuresRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.facts.listMeasures(companyId, id, await deps.currentActor(c)) }, 200);
  });
  app.openapi(declareMeasureRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.facts.define(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 201);
  });
  app.openapi(renameRoute, async c => {
    const { companyId, id } = c.req.valid("param");
    const input = c.req.valid("json");
    const actor = await deps.currentActor(c);
    return c.json("sourceBinding" in input ? await deps.facts.configureSource(companyId, id, input, actor) : await deps.facts.rename(companyId, id, input, actor), 200);
  });
  app.openapi(setTargetRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json({ kpi: await deps.kpis.setTarget(p.companyId, c.req.valid("json"), await deps.currentActor(c)) }, 200);
  });
  return app;
}
