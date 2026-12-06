import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { z } from "@hono/zod-openapi";
import { Fact, FactList, Id, FactRecord, ReadingRecord, ResultCheckReport } from "@hindsight-os/shared";
import { requireAgentPrincipal, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { FactService } from "../services/facts";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface FactRouteDeps {
  facts: FactService;
  currentActor: CurrentActorResolver;
  principal: PrincipalResolver;
}

const tags = ["Facts"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });

/**
 * Writing one reading.
 *
 * An agent writes it and a person cannot. No web form writes a fact, which is the rule the gate for P3 states:
 * a number reaches a tile because something read it, never because somebody typed it. A person who wants a
 * number recorded connects the account the number comes from.
 *
 * The body carries the number and the time it was true. It does not decide what read it. The service writes
 * `browser` when this agent's browser is open on the page the measure names, and `agent` every other time. An
 * agent that posts `source: "connector"` gets a row saying `agent`.
 */
const recordRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/facts",
  tags,
  summary: "Record one reading of one measure; the server decides what read it",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: FactRecord } } } },
  responses: {
    201: json("Fact", Fact),
    400: errorResponse("Validation failed"),
    401: errorResponse("This route is for agents; no web form writes a fact"),
    404: errorResponse("Organization or measure not found"),
  },
});

/**
 * Part 4: `record_reading`. An agent records one number for a deliverable, or for its whole function.
 *
 * The agent names the measure by its key. The server finds it in the task's function, copies the task's
 * choices into the dimensions, and decides the source as the route above does.
 */
const readingRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/facts",
  tags: ["Agent (facts)"],
  summary: "record_reading: an agent records one reading; the server copies the deliverable's choices",
  request: { body: { required: true, content: { "application/json": { schema: ReadingRecord } } } },
  responses: {
    201: json("Fact", Fact),
    400: errorResponse("Validation failed, or the task belongs to another business function"),
    401: errorResponse("No agent key"),
    404: errorResponse("Task or measure not found"),
    409: errorResponse("That reading is already recorded"),
  },
});

const collectRoute = createRoute({
  method: "post", path: "/api/v1/agents/me/collect-metric", tags,
  summary: "Collect authenticated readings from the configured source",
  request: { body: { required: true, content: { "application/json": { schema: z.object({ measureId: Id }).strict() } } } },
  responses: { 200: json("Source readings", FactList), 400: errorResponse("Source unavailable"), 403: errorResponse("Function outside this agent's scope") },
});

const checkRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/result-checks",
  tags,
  summary: "Report the outcome of one expected measure on a result check",
  request: { body: { required: true, content: { "application/json": { schema: ResultCheckReport } } } },
  responses: { 200: json("Result check outcome", ResultCheckReport), 400: errorResponse("Invalid outcome"), 403: errorResponse("Only the assigned reader can report"), 409: errorResponse("A fact was already reported") },
});

export function factRoutes(deps: FactRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(recordRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    // Agents only, and the company guard has already refused an agent from another company.
    await requireAgentPrincipal(deps.principal, c);
    const actor = await deps.currentActor(c);
    return c.json(await deps.facts.recordByAgent(companyId, c.req.valid("json"), actor), 201);
  });
  app.openapi(readingRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const actor = await deps.currentActor(c);
    return c.json(await deps.facts.recordReading(p.companyId, c.req.valid("json"), actor), 201);
  });
  app.openapi(collectRoute, async (c) => {
    const principal = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.facts.collectMetric(principal.companyId, principal.agentId, c.req.valid("json").measureId), 200);
  });
  app.openapi(checkRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.facts.reportCheck(p.companyId, p.agentId, c.req.valid("json")), 200);
  });
  return app;
}
