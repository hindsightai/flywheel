import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { ActivityHub } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { ActivityService } from "../services/activity";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const route = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/activity",
  tags: ["Activity"],
  summary: "The activity hub: recent runs, today's run and cost counts, and the activity feed",
  request: { params: CompanyIdParam },
  responses: { 200: { description: "Activity hub", content: { "application/json": { schema: ActivityHub } } }, 404: errorResponse("Company not found") },
});

export function activityRoutes(deps: { activity: ActivityService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(route, async (c) => c.json(await deps.activity.get(c.req.valid("param").companyId), 200));
  return app;
}
