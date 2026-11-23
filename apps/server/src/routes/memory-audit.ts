import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { MemoryAudit } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import type { MemoryAuditService } from "../services/memory-audit";
import { errorResponse } from "./responses";

/**
 * Plan Task G1: the system page reads the newest weekly count of the memory writes that nothing reads. Any person who
 * can read the organization reads it. Nothing here starts a count.
 */
export interface MemoryAuditRouteDeps {
  memoryAudit: Pick<MemoryAuditService, "read">;
}

const read = createRoute({
  method: "get",
  path: "/api/v1/companies/{companyId}/memory-audit",
  tags: ["Memory"],
  summary: "The newest weekly count of the memory writes that nothing reads, and when the next count runs",
  request: { params: z.object({ companyId: z.uuid() }) },
  responses: {
    200: { description: "The count", content: { "application/json": { schema: MemoryAudit } } },
    400: errorResponse("Malformed id"),
    404: errorResponse("Organization not found"),
  },
});

export function memoryAuditRoutes(deps: MemoryAuditRouteDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.openapi(read, async (c) => c.json(await deps.memoryAudit.read(c.req.valid("param").companyId), 200));
  return app;
}
