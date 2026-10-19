import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Inbox } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { InboxService } from "../services/inbox";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export interface InboxRouteDeps {
  inbox: InboxService;
  principal: PrincipalResolver;
}

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/inbox",
  tags: ["Inbox"],
  summary: "Work that needs the current user: assigned open tasks and every task in review, each with a reason and an unread flag; dismissed tasks wait for new activity",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Inbox", content: { "application/json": { schema: Inbox } } },
    404: errorResponse("Company not found"),
  },
});

const readRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/tasks/{id}/read",
  tags: ["Inbox"],
  summary: "Mark a task read for the current user; idempotent",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Read" }, 400: errorResponse("Malformed id"), 404: errorResponse("Company or task not found") },
});

const dismissRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tasks/{id}/dismiss",
  tags: ["Inbox"],
  summary: "Dismiss a task from the current user's inbox until it changes again",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Dismissed" }, 400: errorResponse("Malformed id"), 404: errorResponse("Company or task not found") },
});

export function inboxRoutes(deps: InboxRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => c.json(await deps.inbox.list(c.req.valid("param").companyId, await requireUser(deps.principal, c)), 200));
  app.openapi(readRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.inbox.markRead(companyId, id, await requireUser(deps.principal, c));
    return c.body(null, 204);
  });
  app.openapi(dismissRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.inbox.dismiss(companyId, id, await requireUser(deps.principal, c));
    return c.body(null, 204);
  });
  return app;
}
