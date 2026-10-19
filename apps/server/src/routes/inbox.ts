import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { Inbox } from "@hindsight-os/shared";
import type { CurrentUserResolver } from "../auth/current-user";
import type { AppEnv } from "../env";
import type { InboxService } from "../services/inbox";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface InboxRouteDeps {
  inbox: InboxService;
  currentUser: CurrentUserResolver;
}

const route = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/inbox",
  tags: ["Inbox"],
  summary: "Work that needs the current user: assigned open tasks and every task in review, each with a reason",
  request: { params: CompanyIdParam },
  responses: {
    200: { description: "Inbox", content: { "application/json": { schema: Inbox } } },
    404: errorResponse("Company not found"),
  },
});

export function inboxRoutes(deps: InboxRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(route, async (c) => c.json(await deps.inbox.list(c.req.valid("param").companyId, await deps.currentUser(c)), 200));
  return app;
}
