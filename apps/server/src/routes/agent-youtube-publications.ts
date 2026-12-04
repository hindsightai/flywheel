import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { Database } from "@hindsight-os/db";
import { Id, YoutubePublicationObservation } from "@hindsight-os/shared";
import { requireAgentPrincipal, requireRun, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { TaskService } from "../services/tasks";
import type { TrustService } from "../services/trust";
import { recordYoutubePublication } from "../services/youtube-publications";
import { IdParam } from "./params";
import { errorResponse } from "./responses";

const record = createRoute({
  method: "post", path: "/api/v1/agents/me/work-products/{id}/youtube-publication", tags: ["Agent (work products)"],
  summary: "Record the observed Studio visibility of an approved video and complete its upload when public",
  request: { params: IdParam, body: { required: true, content: { "application/json": { schema: YoutubePublicationObservation } } } },
  responses: {
    200: { description: "Observation recorded", content: { "application/json": { schema: z.object({ workProductId: Id, completed: z.boolean(), taskId: Id.nullable() }) } } },
    400: errorResponse("Invalid observation"), 401: errorResponse("No agent run"), 403: errorResponse("Outside this team or task boundary"),
    404: errorResponse("Work product not found"), 409: errorResponse("Conflicting identity, revision or task state"),
  },
});

export function agentYoutubePublicationRoutes(deps: { db: Database; principal: PrincipalResolver; tasks: TaskService; trust: TrustService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(record, async (c) => {
    const p = requireRun(await requireAgentPrincipal(deps.principal, c));
    return c.json(await recordYoutubePublication(deps, p, c.req.valid("param").id, c.req.valid("json")), 200);
  });
  return app;
}
