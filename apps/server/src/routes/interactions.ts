import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { DocumentReviewTargetResponse, DocumentReviewSubmit, AnswerOutcome, InteractionAccept, InteractionReject, InteractionRequestChange, InteractionRespond, InteractionVerdicts, TaskInteraction, TaskInteractionList } from "@hindsight-os/shared";
import { requireCapability, type CapabilityDeps } from "../auth/capabilities";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { InteractionService } from "../services/interactions";
import { CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Interactions"];

/** Every answer answers with the resolved card, and fails the same three ways. */
const answered = {
  200: { description: "Answered", content: { "application/json": { schema: TaskInteraction } } },
  400: errorResponse("Validation failed"),
  404: errorResponse("Not found"),
  409: errorResponse("Already answered"),
};

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/{id}/interactions",
  tags,
  summary: "Everything an agent has asked about this task, oldest first, with what the boss answered",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Interactions", content: { "application/json": { schema: TaskInteractionList } } }, 404: errorResponse("Task not found") },
});

const outcomeRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tasks/{id}/answer-outcome",
  tags,
  summary: "What the boss's answer on this task did: the work it started, and the requests of the same function that still wait",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Answer outcome", content: { "application/json": { schema: AnswerOutcome } } }, 404: errorResponse("Task not found") },
});

const respondRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/interactions/{id}/respond",
  tags,
  summary: "Answer the questions the agent asked; it is woken with your answer",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: InteractionRespond } } } },
  responses: answered,
});

const acceptRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/interactions/{id}/accept",
  tags,
  summary: "Approve it: tick the options you want, or accept the tasks it suggested",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: InteractionAccept } } } },
  responses: answered,
});

const rejectRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/interactions/{id}/reject",
  tags,
  summary: "Decline it, with a sentence saying why",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: InteractionReject } } } },
  responses: answered,
});

const requestChangeRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/interactions/{id}/request-change",
  tags,
  summary: "Send a request to approve back, with a note that says what to change; the agent is woken with the note",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: InteractionRequestChange } } } },
  responses: answered,
});

const verdictsRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/interactions/{id}/verdicts",
  tags,
  summary: "Give each item its verdict",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: InteractionVerdicts } } } },
  responses: answered,
});

const documentReviewPath = "/api/v1/companies/{companyId}/interactions/{id}/document-review";
const reviewTargetRoute = createRoute({
  method: "get", path: documentReviewPath, tags, summary: "The editable text revision pinned to this review",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Review target", content: { "application/json": { schema: DocumentReviewTargetResponse } } } },
});
const submitReviewRoute = createRoute({
  method: "post", path: documentReviewPath, tags, summary: "Decide the review with edits and passage feedback",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: DocumentReviewSubmit } } } },
  responses: answered,
});

export interface InteractionRouteDeps {
  interactions: InteractionService;
  currentActor: CurrentActorResolver;
  /** A yes that allows a tool sets the tool's permission, so it needs `tools:configure`, as the Tools page does. */
  capabilities: CapabilityDeps;
}

/**
 * The operator's door. There is no `/cancel` and no `/dismiss`: an unanswered question ages in the inbox, and the
 * only ways out are the operator's answer and the asking agent's withdrawal (Decisions).
 */
export function interactionRoutes(deps: InteractionRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(reviewTargetRoute, async c => {
    const { companyId, id } = c.req.valid("param");
    const { user, role } = await requireCapability(deps.capabilities, c, companyId, "decisions:answer");
    return c.json(await deps.interactions.documentReviewTarget({ companyId, userId: user.id, role }, id), 200);
  });
  app.openapi(submitReviewRoute, async c => {
    const { companyId, id } = c.req.valid("param");
    const { user, role } = await requireCapability(deps.capabilities, c, companyId, "decisions:answer");
    return c.json(await deps.interactions.submitDocumentReview({ companyId, userId: user.id, role }, id, c.req.valid("json")), 200);
  });
  app.openapi(listRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.interactions.list(companyId, id), 200);
  });
  app.openapi(outcomeRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.interactions.outcome(companyId, id), 200);
  });
  app.openapi(respondRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.interactions.respond(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  app.openapi(acceptRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const body = c.req.valid("json");
    // The capability table gives this route `decisions:answer`. A yes that allows a tool also sets its permission.
    if (body.allowTool === true || body.allowConnection === true || body.rememberForThisTool === true) await requireCapability(deps.capabilities, c, companyId, "tools:configure");
    // Part E, Task E3b: a yes that changes an agent's setting needs what `PATCH agents/{id}` needs.
    if ((await deps.interactions.effectKindOf(companyId, id)) === "turn_on_shell_network") await requireCapability(deps.capabilities, c, companyId, "agents:configure");
    return c.json(await deps.interactions.accept(companyId, id, body, await deps.currentActor(c)), 200);
  });
  app.openapi(rejectRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.interactions.reject(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  app.openapi(requestChangeRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.interactions.requestChange(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  app.openapi(verdictsRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.interactions.verdicts(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  return app;
}
