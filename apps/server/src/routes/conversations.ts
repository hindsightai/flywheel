import type { createMailThreads } from "../services/mail-threads";
import type { createMailFeedback } from "../services/mail-feedback";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ChatList, Task, TaskComment, MailThreadList, FeedbackList, MailCompose, MailReply } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { NotFoundError } from "../errors";
import type { ConversationService } from "../services/conversations";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface ConversationRouteDeps {
  feedback: ReturnType<typeof createMailFeedback>;
  conversations: ConversationService;
  mail: ReturnType<typeof createMailThreads>;
  principal: PrincipalResolver;
}

const tags = ["Chats"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });
const AgentRefParam = z.object({ companyId: z.uuid(), agentRef: z.string().min(1) });
const offOrMissing = errorResponse("Agent chat is not turned on, or the agent does not exist");

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/chats",
  tags,
  summary: "Your conversations with this organization's agents",
  request: { params: CompanyIdParam },
  responses: { 200: json("Chats", ChatList), 404: offOrMissing },
});

const findRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/chats/{agentRef}",
  tags,
  summary: "Your conversation with one agent; a read never starts one",
  request: { params: AgentRefParam },
  responses: { 200: json("Chat", Task), 404: errorResponse("No conversation yet, or chat is off") },
});

const openRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/chats/{agentRef}",
  tags,
  summary: "Open the conversation with one agent, or return the one that exists",
  request: { params: AgentRefParam },
  responses: { 200: json("Chat", Task), 404: offOrMissing, 409: errorResponse("Ambiguous reference") },
});

const boardRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/board-chat",
  tags,
  summary: "Open the board-room conversation: the same thing, with the organization's CEO",
  request: { params: CompanyIdParam },
  responses: { 200: json("Chat", Task), 404: errorResponse("No CEO, or chat is off") },
});

export function conversationRoutes(deps: ConversationRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();

  const path = "/api/v1/companies/{companyId}/mailbox/threads";
  const threadParam = CompanyIdParam.extend({ id: z.uuid() });
  app.openapi(
    createRoute({ method: "get", path, tags, request: { params: CompanyIdParam }, responses: { 200: json("Conversations", MailThreadList) } }),
    async (c) => {
      const user = await requireUser(deps.principal, c);
      return c.json({ items: await deps.mail.list(c.req.valid("param").companyId, user.id) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path,
      tags,
      request: { params: CompanyIdParam, body: json("Message", MailCompose) },
      responses: { 200: json("Conversation", z.object({ id: z.uuid() })) },
    }),
    async (c) => {
      const user = await requireUser(deps.principal, c);
      return c.json(await deps.mail.compose(c.req.valid("param").companyId, user.id, c.req.valid("json")), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: path + "/{id}",
      tags,
      request: { params: threadParam },
      responses: { 200: json("Messages", z.object({ items: z.array(TaskComment) })) },
    }),
    async (c) => {
      const user = await requireUser(deps.principal, c);
      const { id, companyId } = c.req.valid("param");
      return c.json({ items: await deps.mail.messages(companyId, user.id, id) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: path + "/{id}",
      tags,
      request: { params: threadParam, body: json("Reply", MailReply) },
      responses: { 200: json("Sent message", TaskComment) },
    }),
    async (c) => {
      const user = await requireUser(deps.principal, c);
      const { id, companyId } = c.req.valid("param");
      return c.json(await deps.mail.reply(companyId, user.id, id, c.req.valid("json")), 200);
    },
  );
  const feedbackPath = "/api/v1/companies/{companyId}/mailbox/feedback";
  app.openapi(
    createRoute({
      method: "get",
      path: feedbackPath,
      tags,
      request: { params: CompanyIdParam },
      responses: { 200: json("Invitations", FeedbackList) },
    }),
    async (c) => {
      const user = await requireUser(deps.principal, c);
      return c.json({ items: await deps.feedback.list(c.req.valid("param").companyId, user.id) }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: feedbackPath + "/{id}",
      tags,
      request: { params: threadParam, body: json("Feedback or dismissal", z.object({ body: z.string().trim().min(1).max(4000).nullable() })) },
      responses: { 204: { description: "Recorded" } },
    }),
    async (c) => {
      const user = await requireUser(deps.principal, c);
      const { id, companyId } = c.req.valid("param");
      await deps.feedback.respond(companyId, user.id, id, c.req.valid("json").body);
      return c.body(null, 204);
    },
  );
  app.openapi(listRoute, async (c) => {
    const user = await requireUser(deps.principal, c);
    return c.json({ items: await deps.conversations.list(c.req.valid("param").companyId, user) }, 200);
  });

  app.openapi(findRoute, async (c) => {
    const { companyId, agentRef } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    const chat = await deps.conversations.find(companyId, agentRef, user);
    // A GET that created the conversation would mean a link preview, a prefetch or a double render opened one.
    if (!chat) throw new NotFoundError("No conversation with that agent yet", { agentRef });
    return c.json(chat, 200);
  });

  app.openapi(openRoute, async (c) => {
    const { companyId, agentRef } = c.req.valid("param");
    const user = await requireUser(deps.principal, c);
    return c.json(await deps.conversations.open(companyId, agentRef, user), 200);
  });

  app.openapi(boardRoute, async (c) => {
    const user = await requireUser(deps.principal, c);
    return c.json(await deps.conversations.board(c.req.valid("param").companyId, user), 200);
  });

  return app;
}
