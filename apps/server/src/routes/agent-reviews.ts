import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { DocumentAnnotation, Id, ReviewCommentResponse } from "@hindsight-os/shared";
import { requireAgentPrincipal, requireRun, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { createDocumentReviewHandoff } from "../services/document-review-handoff";
import type { ReviewService } from "../services/reviews";
import type { TrustService } from "../services/trust";
import { IdParam } from "./params";
import { errorResponse } from "./responses";

export interface AgentReviewRouteDeps {
  principal: PrincipalResolver;
  trust: Pick<TrustService, "assertInsideBoundary">;
  handoff: ReturnType<typeof createDocumentReviewHandoff>;
  reviews: Pick<ReviewService, "record">;
}

const RecordReviewBody = z.object({
  checks: z
    .array(z.object({ ruleKey: Id, passed: z.boolean(), note: z.string().trim().max(2000).nullish() }))
    .min(1)
    .max(50),
});

const RecordedReview = z.object({
  workProductId: Id,
  revisionId: Id,
  checks: z.array(z.object({ ruleKey: Id, question: z.string(), passed: z.boolean().nullable(), note: z.string().nullable() })),
});

/** Plan Part F, Task F1: `record_review`. The reviewer answers the checks of the person's rules for the current version. */
const recordReviewRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/work-products/{id}/review",
  tags: ["Agent (work products)"],
  summary: "record_review: answer the checks of the boss's rules for the current version of the deliverable",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: RecordReviewBody } } } },
  responses: {
    200: { description: "Each check of the review, with its answer", content: { "application/json": { schema: RecordedReview } } },
    400: errorResponse("No checks"),
    401: errorResponse("No agent key or no run"),
    403: errorResponse("Not the agent's own open task of the work product"),
    404: errorResponse("Work product not found"),
    422: errorResponse("A key that names no check of this review, or no version to review"),
  },
});

export function agentReviewRoutes(deps: AgentReviewRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(createRoute({
    method: "get", path: "/api/v1/agents/me/document-reviews/{id}", tags: ["Agent (document reviews)"],
    request: { params: IdParam }, responses: {
      200: { description: "Reviewer baseline and comments assigned to this task", content: { "application/json": { schema: z.object({
        documentId: Id, originalRevisionId: Id, reviewerRevisionId: Id, revisionNumber: z.number(), body: z.string(),
        note: z.string().nullable(), annotations: z.array(DocumentAnnotation),
      }) } } }, 404: errorResponse("Review not assigned"),
    },
  }), async c => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.handoff.read(p, c.req.valid("param").id), 200);
  });
  app.openapi(createRoute({
    method: "post", path: "/api/v1/agents/me/document-reviews/{id}/responses", tags: ["Agent (document reviews)"],
    request: { params: IdParam, body: { required: true, content: { "application/json": { schema: ReviewCommentResponse } } } },
    responses: { 201: { description: "Recorded response", content: { "application/json": { schema: z.object({ id: Id }) } } },
      404: errorResponse("Review or comment not assigned"), 409: errorResponse("Comment already accepted") },
  }), async c => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.handoff.respond(p, c.req.valid("param").id, c.req.valid("json")), 201);
  });
  app.openapi(recordReviewRoute, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    await deps.trust.assertInsideBoundary(p, { taskId: p.taskId });
    return c.json(await deps.reviews.record(p, c.req.valid("param").id, c.req.valid("json")), 200);
  });
  return app;
}
