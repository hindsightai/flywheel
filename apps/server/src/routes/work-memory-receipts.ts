import { readWorkOutcome } from "../repos/work-outcomes";
import { roleIn } from "../auth/capabilities";
import { captureLookbackWithin } from "../services/work-product-lookbacks";
import { refreshWorkMemoryWithin } from "../services/work-product-memory";
import { recountFunctionWithin } from "../services/facts";
import type { TenancySlot } from "@hindsight-os/shared";
import { findDeliveryApproval } from "../repos/interactions";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import { taskInteractions, type Database } from "@hindsight-os/db";
import { workMemoryInventory } from "../services/work-memory-inventory";
import { WorkMemoryAccountStatus, WorkMemoryReceipt, WORK_PRODUCT_DELIVERABLE_KEY } from "@hindsight-os/shared";
import { requireUser, type PrincipalResolver } from "../auth/current-actor";
import type { AppEnv } from "../env";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors";
import { lockCompany } from "../repos/companies";
import { findDocumentByOwnerKey, findRevisionById } from "../repos/documents";
import { currentCompletionEvidence, recordPersonEvidenceWithin } from "../services/work-evidence";
import type { TaskService } from "../services/tasks";
import type { StageMoves } from "../services/stage-moves";
import { openTasksOf, findWorkProduct, updateWorkProduct, insertWorkProductActivity } from "../repos/work-products";
import type { DocumentService } from "../services/documents";
import { getWorkMemoryPolicy } from "../services/work-product-memory";
import { CompanyScopedIdParam } from "./params";
import { errorResponse } from "./responses";

export type WorkReceiptCompletion = { tenancy: TenancySlot; tasks: Pick<TaskService, "patch">; stages: Pick<StageMoves, "finishOwnerlessWithin" | "recordResultWithin"> };

export function registerWorkMemoryReceiptRoute(
  app: OpenAPIHono<AppEnv>,
  db: Database,
  principal: PrincipalResolver,
  service: DocumentService,
  completion: WorkReceiptCompletion,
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
      if (input.kind === "publication" && await roleIn({ db, tenancy: completion.tenancy }, by, companyId) !== "owner")
        throw new ForbiddenError("The organization owner confirms publication.");
      const receipt = await db.transaction(async (tx) => {
        await lockCompany(tx, companyId);
        const work = await findWorkProduct(tx, companyId, id, { lock: true });
        if (!work) throw new NotFoundError("Work product unavailable.");
        const { policy, missingStageIds } = await getWorkMemoryPolicy(tx, companyId, work.typeId);
        const mapping = policy.terminals.find((t) => t.stageId === work.stageId);
        const gate = await currentCompletionEvidence(tx, companyId, work);
        const configured = gate?.definition.receipt;
        if (gate && (!configured || configured.kind !== input.kind || work.stopReason))
          throw new ConflictError("This final stage does not accept that receipt.");
        if (!gate && (policy.mode === "disabled" || !mapping || missingStageIds.includes(mapping.stageId)))
          throw new ConflictError("Choose a mapped terminal stage of an enabled work type.");
        const bank = input.kind === "bank_settlement";
        const paymentDateField = configured?.kind === "bank_settlement" ? configured.settledOnField : null;
        if (bank) {
          const recorded = work.fields[paymentDateField ?? "paid-on"];
          if (
            (!configured && mapping?.evidence !== "bank_confirmation") ||
            (recorded !== input.settledOn && (!paymentDateField || recorded != null)) ||
            input.settledOn > new Date().toISOString().slice(0, 10)
          )
            throw new ConflictError("The date on the bank statement must match the work product's payment date.");
        } else {
          if (configured?.kind === "publication" && configured.afterHandoff)
            throw new ConflictError("Use Confirm publication after the recipient receives the revision.");
          const authorized = work.deliveryAuthorization?.revisionId === input.revisionId ||
            !!await findDeliveryApproval(tx, companyId, id, input.revisionId, true);
          if (!authorized) throw new ConflictError("Verify the authorized delivery revision before confirming publication.");
          const current = await findDocumentByOwnerKey(tx, companyId, "work_product", id, WORK_PRODUCT_DELIVERABLE_KEY);
          if (
            (!configured && (mapping?.outcome !== "published" || mapping?.evidence !== "approved_summary")) ||
            !work.approvedRevisionId ||
            work.approvedRevisionId !== input.revisionId ||
            current?.currentRevisionId !== input.revisionId ||
            Date.parse(input.publishedAt) > Date.now()
          )
            throw new ConflictError("Verify the release of the current approved revision at the observed time.");
        }
        const key = bank ? "bank-confirmation" : "publication-receipt";
        const body = JSON.stringify({ ...input, workProductId: id, ...(bank ? { status: "settled" } : {}) });
        if (!bank && !gate && !work.sentOutAt) throw new ConflictError("Hand over the selected revision before confirming publication.");
        if (!bank && work.sentOutAt) {
          const prior = await findDocumentByOwnerKey(tx, companyId, "work_product", id, key);
          const version = prior?.currentRevisionId && await findRevisionById(tx, companyId, prior.currentRevisionId);
          if (version && version.authorKind === "user") {
            if (version.body === body) return { revisionId: version.id };
            if ((await readWorkOutcome(tx, companyId, id))?.status === "published")
              throw new ConflictError("An owner receipt already exists for this publication.");
          }
        }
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
        if (gate && configured) {
          const observedAt = bank ? new Date(input.settledOn + "T00:00:00Z").toISOString() : input.publishedAt;
          const values = bank
            ? {
                ledger: String(gate.definition.boundValues?.ledger ?? ""),
                bankTransactionId: input.bankTransactionId,
                status: "settled",
                settledOn: input.settledOn,
              }
            : { status: "published", revisionId: input.revisionId };
          const observation = await recordPersonEvidenceWithin(tx, {
            companyId,
            actorId: by.id,
            sourceDocumentRevisionId: revisionId,
            workProductId: id,
            input: {
              evidenceType: gate.evidenceType,
              observedAt,
              values,
              idempotencyKey: "receipt:" + revisionId,
              ...(!bank && { revisionId: input.revisionId }),
            },
          });
          if (bank && paymentDateField && work.fields[paymentDateField] == null) {
            await updateWorkProduct(tx, companyId, id, { fields: { ...work.fields, [paymentDateField]: input.settledOn } });
            await insertWorkProductActivity(tx, {
              companyId,
              workProductId: id,
              kind: "fields_changed",
              actor: { kind: "user", id: by.id },
              observationId: observation.observationId,
              note: `Recorded ${paymentDateField} from the verified settlement.`,
            });
          }
          if (!work.sentOutAt && !work.closedAt) {
            const current = (await openTasksOf(tx, companyId, id)).filter(
              (t) => t.workProductStageId === work.stageId && !t.waitsForStage,
            );
            const actor = { kind: "user", id: by.id } as const;
            if (current.length === 1) {
              const [hold] = await tx
                .select({ id: taskInteractions.id })
                .from(taskInteractions)
                .where(
                  and(
                    eq(taskInteractions.companyId, companyId),
                    eq(taskInteractions.taskId, current[0]!.id),
                    eq(taskInteractions.status, "pending"),
                    eq(taskInteractions.kind, "approve"),
                  ),
                )
                .limit(1);
              if (!hold)
                await completion.tasks.patch(
                  companyId,
                  current[0]!.id,
                  { status: "done", resolution: "Delivery verified by the boss." },
                  actor,
                  { transaction: tx },
                );
            } else if (!current.length) await completion.stages.finishOwnerlessWithin(tx, companyId, id, actor);
          }
        }
        if (!bank && work.sentOutAt) {
          await captureLookbackWithin(tx, work);
          await refreshWorkMemoryWithin(tx, id);
          await recountFunctionWithin(tx, c.get("log"), companyId, work.businessFunctionId);
          await completion.stages.recordResultWithin(tx, work, null, { revisionId: input.revisionId });
        }
        return { revisionId };
      });
      return c.json(receipt, 200);
    },
  );
}
