import {
  businessFunctions, deliverableTypes, facts, functionMilestones, measures, newId, workProductActivity,
  workProductLookbacks, workProducts, type Database, type Executor,
} from "@hindsight-os/db";
import { and, desc, eq, gt, isNotNull, or, sql } from "drizzle-orm";
import { counterFor } from "../repos/facts";
import { findDeliveryApproval } from "../repos/interactions";
import { workOutcomeSql } from "../repos/work-outcomes";
import { currentDeliverableRevisionId } from "../repos/work-product-reads";
import { insertWorkProductActivity } from "../repos/work-products";
import { refreshWorkMemoryWithin } from "./work-product-memory";

type Scope = { companyId: string; functionId?: string; workId?: string; after?: string; limit?: number };

async function reconcileFunction(tx: Executor, companyId: string, functionId: string, apply: boolean) {
  let changes = 0;
  const scope = and(eq(workProducts.companyId, companyId), eq(workProducts.businessFunctionId, functionId));
  const outcome = workOutcomeSql();
  const date = sql<string>`${outcome}->>'completedAt'`;
  const [first] = await tx.select({ id: workProducts.id, date }).from(workProducts)
    .where(and(scope, sql`${outcome}->>'status' = 'published'`)).orderBy(date, workProducts.id).limit(1);
  const milestoneKey = and(eq(functionMilestones.businessFunctionId, functionId), eq(functionMilestones.key, "first_published"));
  const [previous] = await tx.select().from(functionMilestones).where(milestoneKey);
  if (first && (previous?.detail.workProductId !== first.id || previous.reachedAt.getTime() !== Date.parse(first.date))) {
    changes++;
    if (apply) {
      const details = { reachedAt: new Date(first.date), detail: { workProductId: first.id } };
      await tx.insert(functionMilestones).values({ companyId, businessFunctionId: functionId, key: "first_published", ...details })
        .onConflictDoUpdate({ target: [functionMilestones.businessFunctionId, functionMilestones.key], set: details });
    }
  } else if (!first && previous) {
    changes++;
    if (apply) await tx.delete(functionMilestones).where(milestoneKey);
  }

  const counters = await tx.select().from(measures).where(and(eq(measures.businessFunctionId, functionId),
    eq(measures.source, "count"), sql`${measures.sourceBinding}->>'capability' = 'publications_confirmed'`));
  for (const measure of counters) {
    const counter = counterFor(measure.sourceBinding);
    if (!counter) continue;
    const value = await counter(tx, companyId, functionId);
    const [latest] = await tx.select({ value: facts.value }).from(facts).where(eq(facts.measureId, measure.id))
      .orderBy(desc(facts.readAt), desc(facts.id)).limit(1);
    if (value === null || (latest && Number(latest.value) === value)) continue;
    changes++;
    if (apply) await tx.insert(facts).values({ id: newId(), companyId, measureId: measure.id, businessFunctionId: functionId,
      source: "count", value: String(value), readAt: new Date() });
  }
  return changes;
}

/** Re-derive local reads. Source activity, document revisions, reviews and delivery jobs remain evidence. */
export async function reconcileHistoricalWork(db: Database, scope: Scope, apply: boolean) {
  return db.transaction(async tx => {
    const query = tx.select({ work: workProducts, outcome: workOutcomeSql(), isDeliverable: deliverableTypes.isDeliverable })
      .from(workProducts).innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
      .where(and(eq(workProducts.companyId, scope.companyId), scope.functionId ? eq(workProducts.businessFunctionId, scope.functionId) : undefined,
        scope.workId ? eq(workProducts.id, scope.workId) : or(isNotNull(workProducts.sentOutAt), isNotNull(workProducts.closedAt)),
        scope.after ? gt(workProducts.id, scope.after) : undefined)).orderBy(workProducts.id).limit(scope.limit ?? 100);
    const candidates = apply ? await query.for("update") : await query;
    const rows = [];
    let corrections = 0;
    const functions = new Set<string>();
    for (const { work, outcome: existingOutcome, isDeliverable } of candidates) {
      let outcome = existingOutcome;
      functions.add(work.businessFunctionId);
      const workId = work.id;
      const eventScope = eq(workProductActivity.workProductId, workId);
      const revision = outcome.revisionId ?? await currentDeliverableRevisionId(tx, work.companyId, workId);
      const approval = revision ? await findDeliveryApproval(tx, work.companyId, workId, revision) : null;
      const wasInPublishedGallery = !!work.sentOutAt && isDeliverable && work.deliveryAuthorization === null;
      const [handoff] = await tx.select({ id: workProductActivity.id }).from(workProductActivity)
        .where(and(eventScope, eq(workProductActivity.kind, "sent_out"))).limit(1);
      const restore = !work.deliveryAuthorization && handoff && work.approvedRevisionId && work.sentOutAt
        ? await findDeliveryApproval(tx, work.companyId, workId, work.approvedRevisionId, false, work.sentOutAt) : null;
      if (apply && restore) {
        await tx.update(workProducts).set({ deliveryAuthorization: { kind: "review", revisionId: work.approvedRevisionId,
          interactionId: restore.id, ruleId: typeof restore.payload.ruleId === "string" ? restore.payload.ruleId : null } }).where(eq(workProducts.id, workId));
        const [linked] = await tx.select({ value: workOutcomeSql() }).from(workProducts).where(eq(workProducts.id, workId));
        outcome = linked!.value;
      }
      const classification = outcome.completedAt ? "verified_outcome" : handoff ? "handoff_only" : "insufficient_history";
      let note: string | null = null;
      if (wasInPublishedGallery && outcome.status !== "published")
        note = `Removed from published work. The historical gallery counted the send-out on ${work.sentOutAt!.toISOString()}. No accepted publication evidence establishes the delivered revision as published.`;
      else if (wasInPublishedGallery && outcome.completedAt && work.sentOutAt?.toISOString() !== outcome.completedAt)
        note = `Publication date corrected from the handoff date to ${outcome.completedAt} using accepted evidence for revision ${outcome.revisionId}.`;
      const [correction] = note ? await tx.select({ id: workProductActivity.id }).from(workProductActivity)
        .where(and(eventScope, eq(workProductActivity.kind, "outcome_corrected"), eq(workProductActivity.note, note))).limit(1) : [];
      const [receipt] = await tx.select().from(workProductLookbacks).where(eq(workProductLookbacks.workProductId, workId));
      const expected = work.stopReason ? "stopped" : outcome.completedAt ? outcome.status : null;
      const date = work.stopReason ? work.closedAt : outcome.completedAt ? new Date(outcome.completedAt) : null;
      const fixReceipt = !!receipt && (!receipt.retiredReason || receipt.retiredReason === "outcome_unverified") &&
        (expected ? receipt.retiredReason !== null || expected !== receipt.terminalOutcome || date?.getTime() !== receipt.closedAt.getTime()
          : receipt.retiredReason !== "outcome_unverified");
      const needsCorrection = !!restore || (!!note && !correction) || fixReceipt;
      rows.push({ workProductId: workId, functionId: work.businessFunctionId, wasInPublishedGallery, classification, outcome, approvalId: approval?.id ?? null, restoredApprovalId: restore?.id ?? null, handoffEventId: handoff?.id ?? null, needsCorrection });
      if (!apply || !needsCorrection) continue;
      if (note && !correction) await insertWorkProductActivity(tx, { companyId: work.companyId, workProductId: work.id, kind: "outcome_corrected", actor: null, note });
      if (fixReceipt) {
        if (expected && date && expected !== "unverified" && expected !== "scheduled") {
          await tx.update(workProductLookbacks).set({ terminalOutcome: expected, closedAt: date, retiredReason: null })
            .where(eq(workProductLookbacks.workProductId, workId));
        }
        else await tx.update(workProductLookbacks).set({ retiredReason: "outcome_unverified" }).where(eq(workProductLookbacks.workProductId, workId));
      }
      await refreshWorkMemoryWithin(tx, workId);
      corrections++;
    }
    let functionChanges = 0;
    for (const id of [...functions].sort()) {
      if (apply) await tx.select({ id: businessFunctions.id }).from(businessFunctions).where(eq(businessFunctions.id, id)).for("update");
      functionChanges += await reconcileFunction(tx, scope.companyId, id, apply);
    }
    return { rows, corrections, functionChanges };
  }, { isolationLevel: "repeatable read", accessMode: apply ? "read write" : "read only" });
}
