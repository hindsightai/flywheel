import type { Database } from "@hindsightai/db";
import { WorkMemoryAccountStatus, WorkMemoryReceipt } from "@hindsightai/shared";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { NotFoundError } from "../errors";
import { workMemoryInventory } from "../services/work-memory-inventory";
import type { WorkProductService } from "../services/work-products";
import { CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export function registerWorkMemoryReceiptRoute(
  app: OpenAPIHono<AppEnv>,
  db: Database,
  principal: PrincipalResolver,
  workProducts: Pick<WorkProductService, "recordReceipt">,
) {
  app.openapi(createRoute({
    method: "get", path: "/api/v1/companies/{companyId}/work-products/{id}/work-memory-receipt",
    tags: ["Work products"], summary: "Inspect the finished work's local account and delivery acknowledgement",
    request: { params: CompanyScopedIdParam },
    responses: { 200: { description: "Current account", content: { "application/json": { schema: WorkMemoryAccountStatus } } },
      404: errorResponse("Finished work unavailable") },
  }), async c => {
    await requireUser(principal, c);
    const { companyId, id } = c.req.valid("param");
    const [account] = await workMemoryInventory(db, { companyId, workId: id, limit: 1 });
    if (!account) throw new NotFoundError("Finished work unavailable.");
    return c.json(WorkMemoryAccountStatus.parse(account), 200);
  });
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/companies/{companyId}/work-products/{id}/work-memory-receipt",
      tags: ["Work products"],
      summary: "Record the person's verified bank settlement or publication observation",
      request: {
        params: CompanyScopedIdParam,
        body: { required: true, content: { "application/json": { schema: WorkMemoryReceipt } } },
      },
      responses: {
        200: {
          description: "Work-owned evidence revision",
          content: { "application/json": { schema: z.object({ revisionId: z.uuid() }) } },
        },
        400: errorResponse("Invalid receipt"),
        401: errorResponse("A person must verify the receipt"),
        404: errorResponse("Work product unavailable"),
        409: errorResponse("The receipt disagrees with the current work or capture policy"),
      },
    }),
    async (c) => {
      const by = await requireUser(principal, c);
      const { companyId, id } = c.req.valid("param");
      const input = c.req.valid("json");
      const receipt = await workProducts.recordReceipt(companyId, id, input, by);
      return c.json(receipt, 200);
    },
  );
}
