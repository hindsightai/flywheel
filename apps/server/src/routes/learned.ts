import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { LearnedCorrection, LearnedCorrectionCreate, LearnedList } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { MemoryService } from "../services/memory";
import { errorResponse } from "./responses";

export interface LearnedRouteDeps {
  memory: Pick<MemoryService, "listLearned" | "correct">;
  principal: PrincipalResolver;
}

const tags = ["What the team learned"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const personOnly = errorResponse("An agent key cannot read or correct what the team learned");
/** `requireUser`: the route is for a person. */
const noPerson = errorResponse("No person is signed in");
const unavailable = errorResponse("Hindsight did not answer");

/**
 * Part 5, Task 5.6: the models of one team, for the team page.
 *
 * "What works", the model of each identity value, and the caller's own model. Hindsight writes each one.
 */
const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/business-functions/{id}/learned",
  tags,
  summary: "What the team learned: the team's mental models and the caller's own model",
  request: { params: z.object({ companyId: z.uuid(), id: z.uuid() }) },
  responses: { 200: json("The models", LearnedList), 400: errorResponse("Malformed id"), 401: noPerson, 403: personOnly, 404: errorResponse("Organization or business function not found"), 502: unavailable },
});

/**
 * Part 5, Task 5.6: a person corrects one model. The words are kept as `kind:correction`, and the model is refreshed.
 */
const correctRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/learned/corrections",
  tags,
  summary: "A person corrects a model; the team learns it on the next refresh",
  request: { params: z.object({ companyId: z.uuid() }), body: { required: true, content: { "application/json": { schema: LearnedCorrectionCreate } } } },
  responses: { 201: json("The correction", LearnedCorrection), 400: errorResponse("Validation failed"), 401: noPerson, 403: personOnly, 404: errorResponse("Organization, business function or model not found"), 502: unavailable },
});

export function learnedRoutes(deps: LearnedRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => {
    const user = await requireUser(deps.principal, c);
    const { companyId, id } = c.req.valid("param");
    return c.json({ items: await deps.memory.listLearned(companyId, id, user.id) }, 200);
  });
  app.openapi(correctRoute, async (c) => {
    const user = await requireUser(deps.principal, c);
    const { companyId } = c.req.valid("param");
    return c.json(await deps.memory.correct(companyId, user.id, c.req.valid("json")), 201);
  });
  return app;
}
