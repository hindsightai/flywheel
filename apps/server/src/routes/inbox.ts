import type { MemberRole, MailReceipt } from "@hindsight-os/shared";
import type { createMailboxConversations, createMailboxService } from "../services/mailbox";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ConversationList, Inbox, InboxView, Mailbox, MailReceipts } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { AttentionService } from "../services/attention";
import type { InboxService } from "../services/inbox";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

import { actingMember, type CapabilityDeps } from "../auth/capabilities";

export interface InboxRouteDeps {
  history: (companyId: string, userId: string, role: MemberRole) => Promise<MailReceipt[]>;
  mailbox: ReturnType<typeof createMailboxService>;
  conversations: ReturnType<typeof createMailboxConversations>;
  capabilities: CapabilityDeps;
  inbox: InboxService;
  /** Archiving lives on the attention service because it is a property of the person, not of the task. */
  attention: Pick<AttentionService, "archive" | "unarchive">;
  principal: PrincipalResolver;
}

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/inbox",
  tags: ["Inbox"],
  summary:
    "Work that needs the current user: assigned open tasks and every task in review, each with a reason and an unread flag; dismissed tasks wait for new activity",
  request: { params: CompanyIdParam, query: z.object({ view: InboxView.default("all") }) },
  responses: {
    200: { description: "Inbox", content: { "application/json": { schema: Inbox } } },
    404: errorResponse("Organization not found"),
  },
});

const archivedRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/inbox/archived",
  tags: ["Inbox"],
  summary: "What the current user has put away for good",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Archived", content: { "application/json": { schema: Inbox } } }, 404: errorResponse("Organization not found") },
});

const archiveRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tasks/{id}/inbox-archive",
  tags: ["Inbox"],
  summary: "Put a task out of the current user's inbox for good",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Archived" }, 400: errorResponse("Malformed id"), 404: errorResponse("Organization or task not found") },
});

const unarchiveRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tasks/{id}/inbox-archive",
  tags: ["Inbox"],
  summary: "Bring an archived task back",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Back" }, 400: errorResponse("Malformed id"), 404: errorResponse("Organization or task not found") },
});

const undismissRoute = createRoute({
  method: "delete",
  path: "/api/v1/companies/{companyId}/tasks/{id}/dismiss",
  tags: ["Inbox"],
  summary: "Bring a dismissed task back now rather than waiting for it to change",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Back" }, 400: errorResponse("Malformed id"), 404: errorResponse("Organization or task not found") },
});

const readRoute = createRoute({
  method: "put",
  path: "/api/v1/companies/{companyId}/tasks/{id}/read",
  tags: ["Inbox"],
  summary: "Mark a task read for the current user; idempotent",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Read" }, 400: errorResponse("Malformed id"), 404: errorResponse("Organization or task not found") },
});

const dismissRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tasks/{id}/dismiss",
  tags: ["Inbox"],
  summary: "Dismiss a task from the current user's inbox until it changes again",
  request: { params: CompanyScopedIdParam },
  responses: { 204: { description: "Dismissed" }, 400: errorResponse("Malformed id"), 404: errorResponse("Organization or task not found") },
});

export function inboxRoutes(deps: InboxRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/companies/{companyId}/mailbox",
      tags: ["Inbox"],
      request: { params: CompanyIdParam },
      responses: { 200: { description: "The boss’s inbox", content: { "application/json": { schema: Mailbox } } } },
    }),
    async (c) => {
      const { companyId } = c.req.valid("param");
      const { user, role } = await actingMember(deps.capabilities, c, companyId);
      return c.json(await deps.mailbox(companyId, user.id, role), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/companies/{companyId}/mailbox/history",
      tags: ["Inbox"],
      request: { params: CompanyIdParam },
      responses: { 200: { description: "Decisions", content: { "application/json": { schema: MailReceipts } } } },
    }),
    async (c) => {
      const { companyId } = c.req.valid("param");
      const { user, role } = await actingMember(deps.capabilities, c, companyId);
      return c.json({ items: await deps.history(companyId, user.id, role) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/companies/{companyId}/mailbox/conversations",
      tags: ["Inbox"],
      request: { params: CompanyIdParam },
      responses: { 200: { description: "Conversations", content: { "application/json": { schema: ConversationList } } } },
    }),
    async (c) => {
      const { companyId } = c.req.valid("param");
      const { user, role } = await actingMember(deps.capabilities, c, companyId);
      return c.json(await deps.conversations.list({ companyId, userId: user.id, role }), 200);
    },
  );
  app.openapi(listRoute, async (c) =>
    c.json(await deps.inbox.list(c.req.valid("param").companyId, await requireUser(deps.principal, c), c.req.valid("query").view), 200),
  );
  app.openapi(archivedRoute, async (c) =>
    c.json(await deps.inbox.archived(c.req.valid("param").companyId, await requireUser(deps.principal, c)), 200),
  );
  app.openapi(archiveRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.attention.archive(companyId, id, (await requireUser(deps.principal, c)).id);
    return c.body(null, 204);
  });
  app.openapi(unarchiveRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.attention.unarchive(companyId, id, (await requireUser(deps.principal, c)).id);
    return c.body(null, 204);
  });
  app.openapi(undismissRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    await deps.inbox.undismiss(companyId, id, await requireUser(deps.principal, c));
    return c.body(null, 204);
  });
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
