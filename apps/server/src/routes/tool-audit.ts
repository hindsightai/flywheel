import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { Id, ToolAuditEventList, ToolInvocationDetail, ToolInvocationList, ToolInvocationStatus } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { ToolInvocationsService } from "../services/tool-invocations";
import { CompanyIdParam, CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

const tags = ["Tools"];

const InvocationQuery = z.object({
  connectionId: Id.optional(),
  agentId: Id.optional(),
  runId: Id.optional(),
  status: ToolInvocationStatus.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

const listRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-invocations",
  tags,
  summary: "Every call that was attempted, newest first, refused ones included",
  request: { params: CompanyIdParam, query: InvocationQuery },
  responses: { 200: { description: "Calls", content: { "application/json": { schema: ToolInvocationList } } }, 404: errorResponse("Organization not found") },
});

const detailRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-invocations/{id}",
  tags,
  summary: "One call with the step it reached: decided, credential resolved, started, finished",
  request: { params: CompanyScopedIdParam },
  responses: { 200: { description: "The call", content: { "application/json": { schema: ToolInvocationDetail } } }, 404: errorResponse("No such invocation") },
});

const auditRoute = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/tool-audit",
  tags,
  summary: "The trail every decision, call and change left, newest first",
  request: { params: CompanyIdParam, query: z.object({ connectionId: Id.optional(), type: z.string().max(60).optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }) },
  responses: { 200: { description: "Audit events", content: { "application/json": { schema: ToolAuditEventList } } }, 404: errorResponse("Organization not found") },
});

export function toolAuditRoutes(deps: { toolInvocations: ToolInvocationsService }) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(listRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json({ items: await deps.toolInvocations.list(companyId, c.req.valid("query")) }, 200);
  });
  app.openapi(detailRoute, async (c) => {
    const { companyId, id } = c.req.valid("param");
    return c.json(await deps.toolInvocations.get(companyId, id), 200);
  });
  app.openapi(auditRoute, async (c) => {
    const { companyId } = c.req.valid("param");
    return c.json({ items: await deps.toolInvocations.auditTrail(companyId, c.req.valid("query")) }, 200);
  });
  return app;
}
