import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ToolActionApprove, ToolActionRequest, ToolActionRequestList } from "@hindsight-os/shared";
import { requireCapability, type CapabilityDeps } from "../auth/capabilities";
import type { CurrentActorResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import type { ToolActionRequestService } from "../services/tool-action-requests";
import { CompanyIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Tools"];
const RequestIdParam = z.object({ companyId: z.uuid(), id: z.uuid() });

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-action-requests",
  tags,
  summary: "Calls waiting on you, oldest first, each showing the call itself",
  request: { params: CompanyIdParam, query: z.object({ status: z.enum(["pending", "all"]).default("pending") }) },
  responses: { 200: { description: "Requests", content: { "application/json": { schema: ToolActionRequestList } } }, 404: errorResponse("Organization not found") },
});

const approveRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-action-requests/{id}/approve",
  tags,
  summary: "Make the call exactly as it was approved, and optionally stop being asked about this one",
  request: { params: RequestIdParam, body: { required: true, content: { "application/json": { schema: ToolActionApprove } } } },
  responses: {
    200: { description: "Approved and made", content: { "application/json": { schema: ToolActionRequest } } },
    404: errorResponse("No such request"),
    409: errorResponse("Already decided, too old, or the arguments changed after it was approved"),
    503: errorResponse("This instance has no secrets key, so an approval cannot be signed"),
  },
});

const rejectRoute = createRoute({
  method: "post",
  path: "/api/v1/companies/{companyId}/tool-action-requests/{id}/reject",
  tags,
  summary: "Decline the call; nothing is sent and the agent is told so it stops waiting",
  request: { params: RequestIdParam },
  responses: {
    200: { description: "Declined", content: { "application/json": { schema: ToolActionRequest } } },
    404: errorResponse("No such request"),
    409: errorResponse("Already decided"),
  },
});

export function toolActionRequestRoutes(deps: { toolActionRequests: ToolActionRequestService; currentActor: CurrentActorResolver; capabilities: CapabilityDeps }) {
  const app = new OpenAPIHono<AppEnv>();

  app.openapi(listRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json({ items: await deps.toolActionRequests.list(companyId, c.req.valid("query").status) }, 200);
  });

  app.openapi(approveRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    const body = c.req.valid("json");
    // The capability table gives this route `approvals:decide`. A yes that allows a tool also sets its permission.
    if (body.allowTool === true || body.allowConnection === true || body.rememberForThisTool === true) await requireCapability(deps.capabilities, c, companyId, "tools:configure");
    return c.json(await deps.toolActionRequests.approve(companyId, id, await deps.currentActor(c), body), 200);
  });

  app.openapi(rejectRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolActionRequests.reject(companyId, id, await deps.currentActor(c)), 200);
  });

  return app;
}
