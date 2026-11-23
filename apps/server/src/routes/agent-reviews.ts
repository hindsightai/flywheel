import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { Id } from "@hindsight-os/shared";
import { requireAgentPrincipal, requireRun, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { ReviewService } from "../services/reviews";
import type { TrustService } from "../services/trust";
import { IdParam } from "./params";
import { errorResponse } from "./responses";

export interface AgentReviewRouteDeps {
  principal: PrincipalResolver;
  trust: Pick<TrustService, "assertInsideBoundary">;
  reviews: Pick<ReviewService, "record">;
}

/** Plan Task F2: `lessonChecks` is new. A call from before it gives `checks` only, and still works. */
const RecordReviewBody = z
  .object({
    checks: z
      .array(z.object({ ruleKey: Id, passed: z.boolean(), note: z.string().trim().max(2000).nullish() }))
      .max(50)
      .default([]),
    lessonChecks: z
      .array(z.object({ lessonId: Id, passed: z.boolean(), note: z.string().trim().max(2000).nullish() }))
      .max(50)
      .default([]),
  })
  .refine((body) => body.checks.length + body.lessonChecks.length > 0, { message: "Give at least one answer in checks or lessonChecks." });

const RecordedReview = z.object({
  workProductId: Id,
  revisionId: Id,
  checks: z.array(z.object({ ruleKey: Id, question: z.string(), passed: z.boolean().nullable(), note: z.string().nullable() })),
  lessonChecks: z.array(z.object({ lessonId: Id, text: z.string(), passed: z.boolean().nullable(), note: z.string().nullable() })),
});

/** Plan Part F, Task F1: `record_review`. The reviewer answers the checks of the person's rules for the current version. */
const recordReviewRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/work-products/{id}/review",
  tags: ["Agent (work products)"],
  summary: "record_review: answer the checks of the person's rules, and the lessons of the skill that made it, for the current version of the deliverable",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: RecordReviewBody } } } },
  responses: {
    200: { description: "Each check of the review, with its answer", content: { "application/json": { schema: RecordedReview } } },
    400: errorResponse("No answer in checks or in lessonChecks"),
    401: errorResponse("No agent key or no run"),
    403: errorResponse("Not the agent's own open task of the work product"),
    404: errorResponse("Work product not found"),
    422: errorResponse("A key that names no check of this review, an id that names no lesson of it, or no version to review"),
  },
});

export function agentReviewRoutes(deps: AgentReviewRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(recordReviewRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.reviews.record(p, c.req.valid("param").id, c.req.valid("json")), 200);
  });
  return app;
}
