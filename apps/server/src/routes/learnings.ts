import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { LearningEventList } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { LearningsService } from "../services/learnings";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const learnings = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/learnings",
  tags: ["Learnings"],
  summary: "What the organization learned, newest first: the acts of the job, answered requests, and the moves of the boss",
  request: { params: CompanyIdParam, query: z.object({ before: z.iso.datetime().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }) },
  responses: { 200: { description: "Learnings", content: { "application/json": { schema: LearningEventList } } }, 404: errorResponse("Not found") },
});

export function learningsRoutes(deps: { learnings: LearningsService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(learnings, async (c) => {
    const { before, limit } = c.req.valid("query");
    return c.json(await deps.learnings.learnings(c.req.valid("param").companyId, before ? new Date(before) : null, limit), 200);
  });
  return app;
}
