import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { z } from "@hono/zod-openapi";
import { Experiment, ExperimentDecide, ExperimentList, ExperimentStartRequest } from "@hindsight-os/shared";
import { requireAgentPrincipal, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { ExperimentService } from "../services/experiments";
import { CompanyScopedIdParam, IdParam } from "./params";
import { errorResponse } from "./responses";

export interface ExperimentRouteDeps {
  experiments: ExperimentService;
  principal: PrincipalResolver;
}

const tags = ["Experiments"];
const agentTags = ["Agent (experiments)"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });

/** The function goes in the query, so the route sits under `/agents/me` and needs no slug in a company path. */
const FunctionQuery = Experiment.pick({ businessFunctionId: true });

const startRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/experiments",
  tags: agentTags,
  summary: "start_experiment: an agent of the team starts a test of one choice",
  request: { body: { required: true, content: { "application/json": { schema: ExperimentStartRequest } } } },
  responses: {
    201: json("The test", Experiment),
    400: errorResponse("Validation failed, or the function does not test"),
    401: errorResponse("No agent key"),
    403: errorResponse("The function is not the work of the agent's team"),
    404: errorResponse("Function or number not found"),
    409: errorResponse("A test on this choice is already running"),
  },
});

const agentListRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/experiments",
  tags: agentTags,
  summary: "list_experiments: the tests of one function, each with the median of its two values",
  request: { query: FunctionQuery },
  responses: { 200: json("Tests", ExperimentList), 401: errorResponse("No agent key"), 403: errorResponse("The function is not the work of the agent's team"), 404: errorResponse("Function not found") },
});

const decideRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/experiments/{id}/decide",
  tags: agentTags,
  summary: "decide_experiment: keep, drop or extend a running test",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: ExperimentDecide } } } },
  responses: {
    200: json("The test", Experiment),
    400: errorResponse("Validation failed"),
    401: errorResponse("No agent key"),
    403: errorResponse("The test is not the work of the agent's team"),
    404: errorResponse("Test not found"),
    409: errorResponse("The test is decided already"),
  },
});

const personListRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/business-functions/{id}/experiments",
  tags,
  summary: "The tests of a function, each with the median of its two values",
  request: { params: CompanyScopedIdParam },
  responses: { 200: json("Tests", ExperimentList), 400: errorResponse("Malformed id"), 404: errorResponse("Organization or business function not found") },
});

export function experimentRoutes(deps: ExperimentRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(startRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const { businessFunctionId, ...input } = c.req.valid("json");
    return c.json(await deps.experiments.start(p.companyId, p.agentId, businessFunctionId, input), 201);
  });
  app.openapi(agentListRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const { businessFunctionId } = c.req.valid("query");
    return c.json({ items: await deps.experiments.listForAgent(p.companyId, p.agentId, businessFunctionId) }, 200);
  });
  app.openapi(decideRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.experiments.decide(p.companyId, p.agentId, c.req.valid("param").id, c.req.valid("json")), 200);
  });
  app.openapi(personListRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.experiments.list(companyId, id) }, 200);
  });
  return app;
}
