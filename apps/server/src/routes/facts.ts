import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { z } from "@hono/zod-openapi";
import { Fact, FactRecord } from "@hindsight-os/shared";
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
    404: errorResponse("Company or measure not found"),
  },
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
  return app;
}
