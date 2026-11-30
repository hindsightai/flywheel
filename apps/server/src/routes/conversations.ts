import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ChatList, Task } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { NotFoundError } from "../errors";
import type { ConversationService } from "../services/conversations";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface ConversationRouteDeps {
  conversations: ConversationService;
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
