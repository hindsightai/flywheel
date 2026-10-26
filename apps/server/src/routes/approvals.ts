import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { Approval, ApprovalComment, ApprovalCommentCreate, ApprovalCreate, ApprovalDecision, ApprovalDetail, ApprovalLink, ApprovalList, ApprovalListQuery } from "@hindsight-os/shared";
import { requireUser, type CurrentActorResolver, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { ApprovalService } from "../services/approvals";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Approvals"];
const approvalJson = (description: string) => ({ description, content: { "application/json": { schema: Approval } } });
const LinkedTaskParam = z.object({ companyId: z.uuid(), id: z.uuid(), taskId: z.uuid() });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/approvals",
  tags,
  summary: "The approvals waiting for the operator, oldest first; `status=all` lists the decided ones too",
  request: { params: CompanyIdParam, query: ApprovalListQuery },
  responses: { 200: { description: "Approvals", content: { "application/json": { schema: ApprovalList } } }, 404: errorResponse("Company not found") },
});

const createRouteDef = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/approvals",
  tags,
  summary: "Ask for a decision on something; the linked tasks show that they are waiting",
  request: { params: CompanyIdParam, body: { required: true, content: { "application/json": { schema: ApprovalCreate } } } },
  responses: { 201: approvalJson("Requested"), 400: errorResponse("Validation failed"), 401: errorResponse("Operator only: an agent asks through its own door"), 404: errorResponse("Task not found") },
});

const getRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/approvals/{id}",
  tags,
  summary: "One approval with the tasks it holds up and the conversation on it",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "Approval", content: { "application/json": { schema: ApprovalDetail } } }, 404: errorResponse("Not found") },
});

/** Approve, reject, and send back: the operator's at most two buttons, plus the one that asks for a revision. */
const decisionRoute = (verb: "approve" | "reject" | "request-revision", summary: string) =>
  createRoute({
    method: "post",
    path: `/api/v1/companies/{companyId}/approvals/{id}/${verb}`,
    tags,
    summary,
    request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ApprovalDecision } } } },
    responses: {
      200: approvalJson("Decided"),
      400: errorResponse("Validation failed"),
      401: errorResponse("Only the operator decides an approval"),
      404: errorResponse("Not found"),
      409: errorResponse("Already decided"),
    },
  });

const approveRoute = decisionRoute("approve", "Approve it; the agent that asked is woken to carry on");
const rejectRoute = decisionRoute("reject", "Reject it; the task stops waiting and nobody is woken");
const revisionRoute = decisionRoute("request-revision", "Send it back for a revision; only whoever asked can resubmit it");

const commentRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/approvals/{id}/comments",
  tags,
  summary: "Ask the requester a question, or answer one, on the approval itself",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ApprovalCommentCreate } } } },
  responses: { 201: { description: "Commented", content: { "application/json": { schema: ApprovalComment } } }, 400: errorResponse("Validation failed"), 404: errorResponse("Not found") },
});

const linkRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/approvals/{id}/tasks",
  tags,
  summary: "Also hold this task on the approval",
  request: { params: CompanyScopedIdParam, body: { required: true, content: { "application/json": { schema: ApprovalLink } } } },
  responses: { 204: { description: "Linked" }, 400: errorResponse("Validation failed"), 404: errorResponse("Not found") },
});

const unlinkRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/approvals/{id}/tasks/{taskId}",
  tags,
  summary: "Stop holding this task on the approval; the task shows the next cause still open",
  request: { params: LinkedTaskParam },
  responses: { 204: { description: "Unlinked" }, 400: errorResponse("Malformed id"), 404: errorResponse("Not found") },
});

export interface ApprovalRouteDeps {
  approvals: ApprovalService;
  principal: PrincipalResolver;
  currentActor: CurrentActorResolver;
}

export function approvalRoutes(deps: ApprovalRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json(await deps.approvals.list(c.req.valid("param").companyId, c.req.valid("query").status), 200));
  // The operator's own ask. An agent asks at /agents/me/approvals, where its claim is checked.
  app.openapi(createRouteDef, async (c) => {
    const user = await requireUser(deps.principal, c);
    return c.json(await deps.approvals.create(c.req.valid("param").companyId, c.req.valid("json"), { kind: "user", id: user.id }), 201);
  });
  app.openapi(getRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.approvals.get(companyId, id), 200);
  });
  app.openapi(approveRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    const body = c.req.valid("json");
    return c.json(await deps.approvals.approve(companyId, id, body.decisionNote, { kind: "user", id: user.id }, body.approvedHires), 200);
  });
  app.openapi(rejectRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    return c.json(await deps.approvals.reject(companyId, id, c.req.valid("json").decisionNote, { kind: "user", id: user.id }), 200);
  });
  app.openapi(revisionRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    return c.json(await deps.approvals.requestRevision(companyId, id, c.req.valid("json").decisionNote, { kind: "user", id: user.id }), 200);
  });
  app.openapi(commentRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.approvals.comment(companyId, id, c.req.valid("json").body, await deps.currentActor(c)), 201);
  });
  app.openapi(linkRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.approvals.link(companyId, id, c.req.valid("json").taskId);
    return c.body(null, 204);
  });
  app.openapi(unlinkRoute, async (c) => {
    const { companyId, id, taskId } = c.req.valid("param");
    await deps.approvals.unlink(companyId, id, taskId);
    return c.body(null, 204);
  });
  return app;
}
