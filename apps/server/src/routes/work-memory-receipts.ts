import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { type Database } from "@hindsight-os/db";
import { WorkMemoryReceipt, WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { ConflictError, NotFoundError } from "../errors";
import { lockCompany } from "../repos/companies";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import { findWorkProduct } from "../repos/work-products";
import type { DocumentService } from "../services/documents";
import { getWorkMemoryPolicy } from "../services/work-product-memory";
import { CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export function registerWorkMemoryReceiptRoute(
  app: OpenAPIHono<AppEnv>,
  db: Database,
  principal: PrincipalResolver,
  service: DocumentService,
) {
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
      const receipt = await db.transaction(async (tx) => {
        await lockCompany(tx, companyId);
        const work = await findWorkProduct(tx, companyId, id, { lock: true });
        if (!work) throw new NotFoundError("Work product unavailable.");
        const { policy, missingStageIds } = await getWorkMemoryPolicy(tx, companyId, work.typeId);
        const mapping = policy.terminals.find((t) => t.stageId === work.stageId);
        if (policy.mode === "disabled" || !mapping || missingStageIds.includes(mapping.stageId))
          throw new ConflictError("Choose a mapped terminal stage of an enabled work type.");
        const bank = input.kind === "bank_settlement";
        if (bank) {
          if (
            mapping.evidence !== "bank_confirmation" ||
            work.fields["paid-on"] !== input.settledOn ||
            input.settledOn > new Date().toISOString().slice(0, 10)
          )
            throw new ConflictError("The date on the bank statement must match the work product's payment date.");
        } else {
          const current = await findDocumentByOwnerKey(tx, companyId, "work_product", id, WORK_PRODUCT_DELIVERABLE_KEY);
          if (
            mapping.outcome !== "published" ||
            mapping.evidence !== "approved_summary" ||
            !work.approvedRevisionId ||
            work.approvedRevisionId !== input.revisionId ||
            current?.currentRevisionId !== input.revisionId ||
            Date.parse(input.publishedAt) > Date.now()
          )
            throw new ConflictError("Verify the release of the current approved revision at the observed time.");
        }
        const key = bank ? "bank-confirmation" : "publication-receipt";
        const body = JSON.stringify({ ...input, workProductId: id, ...(bank ? { status: "settled" } : {}) });
        const saved = await service.upsertWithin(
          tx,
          companyId,
          {
            ownerKind: "work_product",
            ownerId: id,
            key,
            title: bank ? "Verified bank settlement" : "Verified publication",
            body,
          },
          { kind: "user", id: by.id },
        );
        const revisionId = saved.row.currentRevisionId;
        if (!revisionId || saved.row.sourceTrust || (await findRevisionById(tx, companyId, revisionId))?.authorKind !== "user")
          throw new ConflictError("The receipt needs an unrestricted, person-authored revision.");
        return { revisionId };
      });
      return c.json(receipt, 200);
    },
  );
}
