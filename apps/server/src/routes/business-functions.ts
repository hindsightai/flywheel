import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { BusinessFunction, BusinessFunctionCreate, BusinessFunctionList, BusinessFunctionPatch, CalendarDay, CommitmentSet, CommitmentSlotDay, DecisionList, DeliverableTypeCreate, FunctionProgress, FunctionRecords, ProgressQuery, RemovalPreview } from "@hindsight-os/shared";
import { requireAgentPrincipal, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { ForbiddenError } from "../errors";
import type { BusinessFunctionService } from "../services/business-functions";
import type { DecisionService } from "../services/decisions";
import type { FunctionRemovalService } from "../services/function-removal";
import type { ProgressService } from "../services/progress";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface BusinessFunctionRouteDeps {
  businessFunctions: BusinessFunctionService;
  progress: ProgressService;
  decisions: Pick<DecisionService, "list">;
  functionRemoval: FunctionRemovalService;
  /** Plan 2026-11-24, Task G1: the records of one function. */
  records: (companyId: string, businessFunctionId: string) => Promise<FunctionRecords>;
  currentActor: CurrentActorResolver;
  principal: PrincipalResolver;
}

const tags = ["Business functions"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const body = <T extends z.ZodType>(schema: T) => ({ body: { required: true, content: { "application/json": { schema } } } });
const notFound = errorResponse("Not found");

const r = {
  list: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/business-functions",
    tags,
    summary: "The company's business functions, with their traits, types and promise",
    request: { params: CompanyIdParam },
    responses: { 200: json("Business functions", BusinessFunctionList), 404: notFound },
  }),
  create: createRoute({
    method: "post",
    path: "/api/v1/companies/{companyId}/business-functions",
    tags,
    summary: "A business function, with its types and its promise",
    request: { params: CompanyIdParam, ...body(BusinessFunctionCreate) },
    responses: {
      201: json("Business function", BusinessFunction),
      400: errorResponse("Validation failed"),
      404: errorResponse("Company, team or pipeline not found"),
      409: errorResponse("A function with that slug already exists"),
    },
  }),
  get: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/business-functions/{id}",
    tags,
    summary: "One business function",
    request: { params: CompanyScopedIdParam },
    responses: { 200: json("Business function", BusinessFunction), 400: errorResponse("Malformed id"), 404: notFound },
  }),
  patch: createRoute({
    method: "patch",
    path: "/api/v1/companies/{companyId}/business-functions/{id}",
    tags,
    summary: "Rename it, move it, change its traits, its stages or its promise; the slug is immutable",
    request: { params: CompanyScopedIdParam, ...body(BusinessFunctionPatch) },
    responses: { 200: json("Business function", BusinessFunction), 400: errorResponse("Validation failed"), 404: notFound },
  }),
  addType: createRoute({
    method: "post",
    path: "/api/v1/companies/{companyId}/business-functions/{id}/deliverable-types",
    tags,
    summary: "A type this function tracks or produces, with its own field list. An agent must lead the function's team and give a reason",
    request: { params: CompanyScopedIdParam, ...body(DeliverableTypeCreate) },
    responses: {
      201: json("Business function", BusinessFunction),
      400: errorResponse("Validation failed"),
      403: errorResponse("Only the team lead shapes the team's work"),
      404: notFound,
      409: errorResponse("A type with that key already exists in this function"),
    },
  }),
  slots: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/business-functions/{id}/slots",
    tags,
    summary: "One day of clock slots in the promise's timezone, and the record since the first slot passed",
    request: { params: CompanyScopedIdParam, query: z.object({ day: CalendarDay.optional() }) },
    responses: { 200: json("The day's slots", CommitmentSlotDay), 400: errorResponse("Malformed id or day"), 404: notFound },
  }),
  /**
   * Task 4.4: "Is this team getting better?" A person and an agent both read it.
   *
   * Per measure, one point per UTC day (default: the last 30 days). A count or an amount of money is the sum of
   * the day's readings; a percent or a time in seconds is their mean. A deliverable read twice in a day counts once.
   * With `choice`, the median per value of that choice over the window, each with its sample size.
   */
  progress: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/business-functions/{id}/progress",
    tags,
    summary: "The function's numbers per day, the changes made to the team, and the median per value of one choice",
    request: { params: CompanyScopedIdParam, query: ProgressQuery },
    responses: { 200: json("The function's progress", FunctionProgress), 400: errorResponse("Malformed id or window"), 404: notFound },
  }),
  /** PRD 4.11: "Decisions from results", with the change of the north star's measure after each decision. */
  decisions: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/business-functions/{id}/decisions",
    tags,
    summary: "The decisions of the function from its results, newest first, each with the north star's median before and after it, and the counts of decisions and gains",
    request: { params: CompanyScopedIdParam },
    responses: { 200: json("The decisions of the function", DecisionList), 400: errorResponse("Malformed id"), 404: notFound },
  }),
  /** Plan 2026-11-24, Task G1: what the Plan page shows under the plan. The lead's prompt reads the same records. */
  records: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/business-functions/{id}/records",
    tags,
    summary: "The records of the function: its active goals, its agents with their stages, its routines, its running tests and its open hypotheses",
    request: { params: CompanyScopedIdParam },
    responses: { 200: json("The records of the function", FunctionRecords), 400: errorResponse("Malformed id"), 404: notFound },
  }),
  removal: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/business-functions/{id}/removal",
    tags,
    summary: "What a delete of the function removes: its agents, tasks, routines, measures, rules, documents and memory",
    request: { params: CompanyScopedIdParam },
    responses: { 200: json("What the delete removes", RemovalPreview), 400: errorResponse("Malformed id"), 403: errorResponse("Only a person can delete a function"), 404: notFound },
  }),
  remove: createRoute({
    method: "delete",
    path: "/api/v1/companies/{companyId}/business-functions/{id}",
    tags,
    summary: "Stop the function's work, delete its memory in the bank, then delete it. Closed tasks and runs stay",
    request: { params: CompanyScopedIdParam },
    responses: {
      204: { description: "Deleted" },
      400: errorResponse("Malformed id"),
      403: errorResponse("Only a person can delete a function"),
      404: notFound,
      502: errorResponse("Hindsight unavailable; the function was kept, with its work stopped"),
    },
  }),
};

/**
 * set_cadence: the lead sets the function's promise from the person's answer.
 *
 * The function goes in the body. The route sits under `/agents/me`, which the agent surface allows whole.
 */
const setCommitmentRoute = createRoute({
  method: "put",
  path: "/api/v1/agents/me/commitment",
  tags: ["Agent (facts)"],
  summary: "set_cadence: the team lead sets the function's promise and its work in progress cap, with the reason",
  request: body(CommitmentSet),
  responses: {
    200: json("The function with its promise", BusinessFunction),
    400: errorResponse("Validation failed"),
    401: errorResponse("No agent key"),
    403: errorResponse("Only the team lead shapes the team's work"),
    404: errorResponse("Company or function not found"),
  },
});

export function businessFunctionRoutes(deps: BusinessFunctionRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(r.list, async (c) => c.json({ items: await deps.businessFunctions.list(c.req.valid("param").companyId) }, 200));
  app.openapi(r.create, async (c) => c.json(await deps.businessFunctions.create(c.req.valid("param").companyId, c.req.valid("json"), await deps.currentActor(c)), 201));
  app.openapi(r.get, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.businessFunctions.get(companyId, id), 200);
  });
  app.openapi(r.patch, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.businessFunctions.patch(companyId, id, c.req.valid("json")), 200);
  });
  app.openapi(setCommitmentRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    return c.json(await deps.businessFunctions.setCommitment(p.companyId, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  app.openapi(r.addType, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.businessFunctions.addDeliverableType(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 201);
  });
  app.openapi(r.slots, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.businessFunctions.slotsOfDay(companyId, id, c.req.valid("query").day), 200);
  });
  app.openapi(r.removal, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.functionRemoval.preview(companyId, id), 200);
  });
  app.openapi(r.remove, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = await deps.currentActor(c);
    if (actor.kind !== "user") throw new ForbiddenError("Only a person can delete a function");
    await deps.functionRemoval.removeFunction(companyId, id, actor);
    return c.body(null, 204);
  });
  app.openapi(r.decisions, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.decisions.list(companyId, id), 200);
  });
  app.openapi(r.records, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.records(companyId, id), 200);
  });
  app.openapi(r.progress, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.progress.read(companyId, id, c.req.valid("query")), 200);
  });
  return app;
}
