import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { KeyResult, KeyResultCreate, KeyResultList, KeyResultPatch, KeyResultProgressCreate } from "@hindsight-os/shared";
import { requireAgentPrincipal, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { KeyResultService } from "../services/key-results";
import type { TrustService } from "../services/trust";
import { CompanyScopedIdParam, IdParam } from "./params";
import { errorResponse } from "./responses";

export interface KeyResultRouteDeps {
  keyResults: KeyResultService;
  /** Who edited: an edit on the Chief's draft board is recorded on her conversation under the editor's name. */
  currentActor: CurrentActorResolver;
  /** P10b: the agent door onto one key result — `report_key_result` arrives here. */
  principal: PrincipalResolver;
  trust: Pick<TrustService, "requireClaims">;
}

const tags = ["Key results"];
const GoalScopedParam = z.object({ companyId: z.uuid(), goalId: z.uuid() });
const keyResultJson = (description: string) => ({ description, content: { "application/json": { schema: KeyResult } } });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/goals/{goalId}/key-results",
  tags,
  summary: "A goal's key results, in position order",
  request: { params: GoalScopedParam },
  responses: {
    200: { description: "Key result list", content: { "application/json": { schema: KeyResultList } } },
    404: errorResponse("Company or goal not found"),
  },
});

const createKeyResultRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/goals/{goalId}/key-results",
  tags,
  summary: "Add a key result to a goal; a goal carries at most three",
  request: { params: GoalScopedParam, body: { required: true, content: { "application/json": { schema: KeyResultCreate } } } },
  responses: {
    201: keyResultJson("Created"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Company or goal not found"),
    409: errorResponse("The goal already carries three key results"),
  },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/api/v1/companies/{companyId}/key-results/{id}",
  tags,
  summary: "Edit a key result: its metric, numbers, date, or owner",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: KeyResultPatch } } } },
  responses: {
    200: keyResultJson("Updated"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Key result or owner not found"),
  },
});

const progressRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/key-results/{id}/progress",
  tags,
  summary: "Record a reading of the number: it is appended to the history and becomes the current value",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: KeyResultProgressCreate } } } },
  responses: {
    200: keyResultJson("Recorded"),
    400: errorResponse("Validation failed"),
    404: errorResponse("Key result not found"),
  },
});

const agentProgressRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/key-results/{id}/progress",
  tags: ["Agent (key results)"],
  summary: "report_key_result: the number you read, with where you read it",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: KeyResultProgressCreate } } } },
  responses: {
    200: keyResultJson("Recorded"),
    400: errorResponse("Validation failed"),
    401: errorResponse("No agent key"),
    404: errorResponse("Key result not found"),
  },
});

/**
 * `amend_key_result`: change what one number says, without redrawing the tree.
 *
 * The Chief could put a tree on the desk and report readings against it, and nothing in between. So when the
 * Boss said "that is a ceiling, not a target", her only move was to redraft the whole tree, which replaces every
 * goal under the objective. One wrong word on one number meant rewriting the company's plan.
 *
 * It takes the same patch the Boss's own route takes, and needs `objectives:write`, because deciding what a
 * target says is writing the tree. Reporting a reading stays open to everyone, as it is a measurement.
 */
const agentAmendRoute = createRoute({
  method: "patch",
  path: "/api/v1/agents/me/key-results/{id}",
  tags: ["Agent (key results)"],
  summary: "amend_key_result: change what one number says, without redrawing the tree",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: KeyResultPatch } } } },
  responses: {
    200: keyResultJson("Amended"),
    400: errorResponse("Validation failed"),
    401: errorResponse("No agent key"),
    403: errorResponse("Missing objectives:write"),
    404: errorResponse("Key result not found"),
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/key-results/{id}",
  tags,
  summary: "Remove a key result",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Removed" }, 404: errorResponse("Not found") },
});

export function keyResultRoutes(deps: KeyResultRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => {
    const { companyId, goalId } = c.req.valid("param");
    return c.json({ items: await deps.keyResults.list(companyId, goalId) }, 200);
  });
  app.openapi(createKeyResultRoute, async (c) => {
    const { companyId, goalId } = c.req.valid("param");
    return c.json(await deps.keyResults.create(companyId, goalId, c.req.valid("json")), 201);
  });
  app.openapi(patchRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.keyResults.patch(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  app.openapi(progressRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.keyResults.recordProgress(companyId, id, c.req.valid("json"), { actor: await deps.currentActor(c) }), 200);
  });
  /**
   * The owner of a number reports it, and so does the Chief — she holds `objectives:write` and the board is her
   * desk. Nobody else: a reading on a key result an agent neither owns nor is responsible for is not evidence,
   * it is noise, and the 403 says which of the two doors it failed.
   */
  app.openapi(agentProgressRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const { id } = c.req.valid("param");
    /*
     * Any agent in the company may report a number. The row says who said it and when.
     *
     * This asked for `objectives:write` from anyone who did not own the key result. A hire on the team has the
     * standard preset and does not have it, and the Chief writes ownership into a hire's mission prose far more
     * often than into `ownsKeyResultId`, so on a live company every key result had no owner at all. The agent that
     * counted twenty-four taxa reported them and was refused: "the key-result tool rejected my report because this
     * role lacks objectives:write access". The board then read zero while the work was done.
     *
     * Reporting is a measurement with provenance, not an edit to the tree. It appends a row naming the reporter,
     * the run and the source, which is what a review reads. Writing the tree itself, and deciding what the targets
     * are, still needs `objectives:write`.
     */
    await deps.keyResults.get(p.companyId, id);
    const reporter = { actor: { kind: "agent", id: p.agentId } as const, runId: p.runId };
    return c.json(await deps.keyResults.recordProgress(p.companyId, id, c.req.valid("json"), reporter), 200);
  });
  app.openapi(agentAmendRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    const { id } = c.req.valid("param");
    await deps.trust.requireClaims(p, ["objectives:write"]);
    await deps.keyResults.get(p.companyId, id);
    return c.json(await deps.keyResults.patch(p.companyId, id, c.req.valid("json"), { kind: "agent", id: p.agentId }), 200);
  });
  app.openapi(deleteRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.keyResults.remove(companyId, id);
    return c.body(null, 204);
  });
  return app;
}
