import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { KeyResult, KeyResultCreate, KeyResultList, KeyResultPatch } from "@hindsight-os/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { KeyResultService } from "../services/key-results";
import { CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface KeyResultRouteDeps {
  keyResults: KeyResultService;
  /** Who edited: an edit on the Chief's draft board is recorded on her conversation under the editor's name. */
  currentActor: CurrentActorResolver;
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
  app.openapi(deleteRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.keyResults.remove(companyId, id);
    return c.body(null, 204);
  });
  return app;
}
