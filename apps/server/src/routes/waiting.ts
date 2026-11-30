import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { z } from "@hono/zod-openapi";
import { WaitingQueue } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { WaitingService } from "../services/waiting";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

export interface WaitingRouteDeps {
  waiting: WaitingService;
  principal: PrincipalResolver;
}

const tags = ["Waiting on you"];
const json = <T extends z.ZodType>(description: string, schema: T) => ({ description, content: { "application/json": { schema } } });

const r = {
  list: createRoute({
    method: "get",
    path: "/api/v1/companies/{companyId}/waiting",
    tags,
    summary: "Every pending request to approve or to answer, grouped by business function, with the rules agents proposed",
    request: { params: CompanyIdParam },
    responses: { 200: json("The queue", WaitingQueue), 404: errorResponse("Organization not found") },
  }),
};

export function waitingRoutes(deps: WaitingRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  /** The person's own queue, like the review queue beside it: an agent key reads its work through its own door. */
  app.openapi(r.list, async (c) => {
    await requireUser(deps.principal, c);
    return c.json(await deps.waiting.list(c.req.valid("param").companyId), 200);
  });
  return app;
}
