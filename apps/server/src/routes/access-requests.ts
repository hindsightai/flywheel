import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { AccessRequest, ClassifyAccessRequest, RecheckAccessResource, AccessRequestCreate, AccessRequestDecide, AccessRequestList, AccessRequestSignIn, AccessRequestSignInResult, AccessRequestUseSavedLogin, AccessRequestVerification, AccessRequestView } from "@hindsight-os/shared";
import type { CurrentActorResolver } from "../auth/current-actor";
import { requireAgentPrincipal, requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { AccessRequestService } from "../services/access-requests";
import type { TrustService } from "../services/trust";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const agentTags = ["Agent (access)"];
const operatorTags = ["Access"];
const AccessRequestIdParam = z.object({ companyId: z.uuid(), id: z.uuid() });

const askRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/access-requests",
  tags: agentTags,
  summary: "request_access: ask the boss to connect an account the work needs — never a credential, and never a value",
  request: { body: { required: true, content: { "application/json": { schema: AccessRequestCreate } } } },
  responses: {
    201: { description: "Asked", content: { "application/json": { schema: AccessRequest } } },
    400: errorResponse("Validation failed"),
    401: errorResponse("No agent key"),
    403: errorResponse("Missing claim"),
    409: errorResponse("You have already asked for that account and nobody has answered yet"),
  },
});

const verifyRoute = createRoute({
  method: "post",
  path: "/api/v1/agents/me/access-requests/{id}/verify",
  tags: agentTags,
  summary: "Record whether the completed sign-in reaches the requested resource",
  request: { params: z.object({ id: z.uuid() }), body: { required: true, content: { "application/json": { schema: AccessRequestVerification } } } },
  responses: { 200: { description: "Verification recorded", content: { "application/json": { schema: AccessRequest } } }, 404: errorResponse("Request not found"), 409: errorResponse("No matching sign-in"), 400: errorResponse("Observation does not match result") },
});

const mineRoute = createRoute({
  method: "get",
  path: "/api/v1/agents/me/access-requests",
  tags: agentTags,
  summary: "The accounts this organization has asked for and where each stands, so you can see what is still outstanding",
  responses: { 200: { description: "Access requests", content: { "application/json": { schema: AccessRequestList } } }, 401: errorResponse("No agent key"), 403: errorResponse("Missing claim") },
});

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/access-requests",
  tags: operatorTags,
  summary: "Accounts the agents have asked for, oldest first, with the organization's browser connection beside them",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Access requests and the browser door", content: { "application/json": { schema: AccessRequestView } } }, 404: errorResponse("Organization not found") },
});

const decideRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/access-requests/{id}/decide",
  tags: operatorTags,
  summary: "Answer an account ask: name the connection that answers it, or decline it; either way it is said on the Chief's conversation",
  request: { params: AccessRequestIdParam, body: { required: true, content: { "application/json": { schema: AccessRequestDecide } } } },
  responses: {
    200: { description: "Decided", content: { "application/json": { schema: AccessRequest } } },
    400: errorResponse("A connected decision must say which connection answered the ask"),
    404: errorResponse("No such ask, or no such connection"),
    409: errorResponse("Already decided"),
  },
});

const signInRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/access-requests/{id}/sign-in",
  tags: operatorTags,
  summary: "Open a browser at the account's sign-in page, for the boss to sign in on; the team reuses the session",
  request: { params: AccessRequestIdParam, body: { required: true, content: { "application/json": { schema: AccessRequestSignIn } } } },
  responses: {
    200: { description: "The browser is open; go to the task's Browser tab", content: { "application/json": { schema: AccessRequestSignInResult } } },
    400: errorResponse("This ask names no site, so say which page you sign in on"),
    404: errorResponse("No such ask"),
    409: errorResponse("Already decided"),
  },
});

/** The yes to the saved login question. A no is a decline, through the decide route. */
const useSavedLoginRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/access-requests/{id}/use-saved-login",
  tags: operatorTags,
  summary: "Use a saved login of the same account for the site the ask names, and close the ask as connected",
  request: { params: AccessRequestIdParam, body: { required: true, content: { "application/json": { schema: AccessRequestUseSavedLogin } } } },
  responses: {
    200: { description: "The saved login holds the site, and the ask is connected", content: { "application/json": { schema: AccessRequest } } },
    400: errorResponse("The question names another saved login"),
    404: errorResponse("No such ask"),
    409: errorResponse("Already decided"),
  },
});

export interface AccessRequestRouteDeps {
  principal: PrincipalResolver;
  currentActor: CurrentActorResolver;
  trust: Pick<TrustService, "requireClaims"> & Partial<Pick<TrustService, "assertInsideBoundary">>;
  accessRequests: Pick<AccessRequestService, "acknowledge" | "dispatchCheck" | "raise" | "list" | "view" | "decide" | "signIn" | "useSavedLogin" | "verify" | "classify" | "recheck">;
}

/**
 * P10b Task 9: the two doors an account ask passes through.
 *
 * The agent's is the sibling of `POST /api/v1/agents/me/secret-proposals` and carries the same claim — asking a
 * person for something the work needs is one permission, and "may ask for a key" and "may ask for an account"
 * being two switches on the trust page is a distinction nobody asked for. The operator's is the answer, and it is
 * the one place a `tool_connections` row is bound to an ask.
 *
 * Reading is open to any agent of the company rather than only the asker: what the company is already waiting on
 * is exactly the thing a second agent should not ask for again.
 */
export function accessRequestRoutes(deps: AccessRequestRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();

  app.openapi(askRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["tools:request"]);
    if (c.req.valid("json").draft && p.taskId) await deps.trust.assertInsideBoundary?.(p, { taskId: p.taskId });
    return c.json(await deps.accessRequests.raise(p.companyId, c.req.valid("json"), { kind: "agent", id: p.agentId }, p.runId), 201);
  });

  app.openapi(createRoute({
    method: "post", path: "/api/v1/agents/me/access-requests/{id}/classify", tags: agentTags,
    summary: "Identify the service, resource and operation for an assigned request",
    request: { params: z.object({ id: z.uuid() }), body: { required: true, content: { "application/json": { schema: ClassifyAccessRequest } } } },
    responses: { 200: { description: "Resource identified", content: { "application/json": { schema: AccessRequest } } },
      404: errorResponse("Assignment unavailable"), 409: errorResponse("Request changed") },
  }), async c => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["tools:request"]);
    if (p.taskId) await deps.trust.assertInsideBoundary?.(p, { taskId: p.taskId });
    return c.json(await deps.accessRequests.classify(p.companyId, c.req.valid("param").id, p.agentId, p.runId, c.req.valid("json")), 200);
  });

  app.openapi(createRoute({
    method: "post", path: "/api/v1/agents/me/access-requests/{id}/recheck", tags: agentTags,
    summary: "Dispatch an access check in the original request context",
    request: { params: z.object({ id: z.uuid() }) },
    responses: { 200: { description: "Request status", content: { "application/json": { schema: AccessRequest } } },
      404: errorResponse("Request not found"), 409: errorResponse("Verification unavailable") },
  }), async c => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["tools:request"]);
    if (p.taskId) await deps.trust.assertInsideBoundary?.(p, { taskId: p.taskId });
    return c.json(await deps.accessRequests.dispatchCheck(p.companyId, c.req.valid("param").id, p), 200);
  });

  app.openapi(createRoute({
    method: "post", path: "/api/v1/agents/me/access-requests/{id}/acknowledge", tags: agentTags,
    summary: "Record the reply to an informational access question",
    request: { params: z.object({ id: z.uuid() }), body: { required: true, content: { "application/json": {
      schema: z.object({ attemptId: z.uuid(), message: z.string().trim().min(1).max(600) }),
    } } } },
    responses: { 200: { description: "Answer recorded", content: { "application/json": { schema: AccessRequest } } },
      404: errorResponse("Request not found"), 409: errorResponse("Request requires verification") },
  }), async c => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["tools:request"]);
    if (p.taskId) await deps.trust.assertInsideBoundary?.(p, { taskId: p.taskId });
    const { attemptId, message } = c.req.valid("json");
    return c.json(await deps.accessRequests.acknowledge(p.companyId, c.req.valid("param").id, p, attemptId, message), 200);
  });

  app.openapi(verifyRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["tools:request"]);
    if (p.taskId) await deps.trust.assertInsideBoundary?.(p, { taskId: p.taskId });
    return c.json(await deps.accessRequests.verify(p.companyId, c.req.valid("param").id, p.agentId, p.taskId, c.req.valid("json"), p.runId), 200);
  });

  app.openapi(mineRoute, async (c) => {
    const p = await requireAgentPrincipal(deps.principal, c);
    await deps.trust.requireClaims(p, ["tools:request"]);
    return c.json({ items: await deps.accessRequests.list(p.companyId, { agentId: p.agentId, taskId: p.taskId }) }, 200);
  });

  app.openapi(listRoute, async (c) => {
    const user = await requireUser(deps.principal, c);
    return c.json(await deps.accessRequests.view(c.req.valid("param").companyId, user.id), 200);
  });

  app.openapi(createRoute({
    method: "post", path: "/api/v1/companies/{companyId}/access-requests/{id}/recheck", tags: operatorTags,
    summary: "Verify the requested destination again using the same account",
    request: { params: AccessRequestIdParam, body: { required: true, content: { "application/json": { schema: RecheckAccessResource } } } },
    responses: { 200: { description: "The requesting agent will check the destination", content: { "application/json": { schema: AccessRequest } } },
      404: errorResponse("Request not found"), 409: errorResponse("The account or request has changed") },
  }), async c => {
    const actor = await requireUser(deps.principal, c);
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.accessRequests.recheck(companyId, id, actor.id, c.req.valid("json")), 200);
  });
  app.openapi(signInRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const actor = await requireUser(deps.principal, c);
    // The browser runs on the company's sign-in task, which belongs to the person who opened it.
    return c.json(await deps.accessRequests.signIn(companyId, id, c.req.valid("json"), { id: actor.id }), 200);
  });

  app.openapi(decideRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await requireUser(deps.principal, c);
    return c.json(await deps.accessRequests.decide(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });
  app.openapi(useSavedLoginRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await requireUser(deps.principal, c);
    return c.json(await deps.accessRequests.useSavedLogin(companyId, id, c.req.valid("json"), await deps.currentActor(c)), 200);
  });

  return app;
}
