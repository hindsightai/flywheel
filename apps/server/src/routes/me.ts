import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { Database } from "@hindsight-os/db";
import { MeResponse } from "@hindsight-os/shared";
import type { CurrentUserResolver } from "../auth/current-user";
import type { AppEnv } from "../env";
import { listMemberships } from "../repos/users";
import { errorResponse } from "./responses";

export interface MeDeps {
  db: Database;
  currentUser: CurrentUserResolver;
}

const route = createRoute({
  method: "get",
  path: "/api/v1/me",
  tags: ["Me"],
  summary: "The current user and their company memberships",
  responses: {
    200: { description: "Current user", content: { "application/json": { schema: MeResponse } } },
    500: errorResponse("Unexpected failure"),
  },
});

export function meRoutes(deps: MeDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(route, async (c) => {
    const user = await deps.currentUser(c);
    const memberships = await listMemberships(deps.db, user.id);
    return c.json({ user, memberships }, 200);
  });
  return app;
}
