import { eq } from "drizzle-orm";
import { agentWakeupRequests, deliverableTypes, facts, functionMilestones, measures, newId, requestThreads, taskInteractions, workProductActivity, workProductLookbacks, workProducts } from "@hindsight-os/db";
import { setUpArticleStages } from "../support/article-stages";
import { reconcileHistoricalWork } from "../../src/services/historical-work-outcomes";

const t = setUpArticleStages();

it("audits the original gallery read-only, then corrects a handoff once without waking a publisher", async () => {
  const { workProduct: work } = await t.anArticle("Handoff awaiting publication", null);
  const at = new Date("2026-12-10T23:54:00Z");
  const db = t.ctx.db;
  await db.update(deliverableTypes).set({ completedBy: "publish" }).where(eq(deliverableTypes.id, work.typeId));
  await db.update(workProducts).set({ sentOutAt: at }).where(eq(workProducts.id, work.id));
  await db.insert(workProductActivity).values({ id: newId(), companyId: work.companyId, workProductId: work.id, kind: "sent_out", createdAt: at });
  await db.insert(workProductLookbacks).values({ companyId: work.companyId, businessFunctionId: t.functionId, workProductId: work.id,
    teamId: (await t.ctx.services.businessFunctions.get(t.companyId,t.functionId)).teamId, closedAt: at, terminalOutcome: "sent_out", stages: [] });
  await db.insert(functionMilestones).values({ companyId: t.companyId, businessFunctionId: t.functionId, key: "first_published", reachedAt: at, detail: { workProductId: work.id } });
  const [measure] = await db.insert(measures).values({ id: newId(), companyId: t.companyId, businessFunctionId: t.functionId, key: "published", name: "Published", unit: "count", source: "count", sourceBinding: { capability: "publications_confirmed" } }).returning();
  await db.insert(facts).values({ id: newId(), companyId: t.companyId, businessFunctionId: t.functionId, measureId: measure!.id, readAt: at, source: "count", value: "1" });
  const scope = { companyId: t.companyId, workId: work.id };
  const sideEffects = async () => Promise.all([db.select().from(agentWakeupRequests), db.select().from(requestThreads), db.select().from(taskInteractions)]);
  const before = await sideEffects();
  const audit = await reconcileHistoricalWork(db, scope, false);
  expect(audit.rows[0]).toMatchObject({ workProductId: work.id, wasInPublishedGallery: true, classification: "handoff_only", approvalId: null, needsCorrection: true });
  expect(await db.select().from(workProductActivity).where(eq(workProductActivity.kind, "outcome_corrected"))).toHaveLength(0);
  const applied = await reconcileHistoricalWork(db, scope, true);
  expect(applied.corrections).toBe(1);
  expect((await reconcileHistoricalWork(db, scope, true)).corrections).toBe(0);
  expect((await reconcileHistoricalWork(db, scope, false)).rows[0]?.needsCorrection).toBe(false);
  expect(await db.select().from(workProductActivity).where(eq(workProductActivity.kind, "outcome_corrected"))).toHaveLength(1);
  expect(await db.select().from(workProductActivity).where(eq(workProductActivity.kind, "sent_out"))).toHaveLength(1);
  expect(await db.select().from(workProductLookbacks)).toMatchObject([{ retiredReason: "outcome_unverified" }]);
  expect(await db.select().from(functionMilestones).where(eq(functionMilestones.key, "first_published"))).toHaveLength(0);
  expect((await db.select().from(facts).where(eq(facts.measureId, measure!.id))).map(f => Number(f.value)).sort()).toEqual([0, 1]);
  expect(await sideEffects()).toEqual(before);
});

it.each([true, false])("restores the delivered revision's review linkage only if approval preceded handoff (%s)", async before => {
  await t.articleStages();
  const { workProduct: work, openedTask: task } = await t.anArticle();
  const db = t.ctx.db;
  const { row: doc } = await db.transaction(tx => t.ctx.services.documents.upsertWithin(tx, t.companyId, {
    ownerKind: "work_product", ownerId: work.id, key: "deliverable", title: work.title, body: "Approved copy",
  }, t.by(), { baseRevisionId: null }));
  const revisionId = doc.currentRevisionId!;
  const sentAt = new Date();
  await db.update(workProducts).set({ approvedRevisionId: revisionId, sentOutAt: sentAt }).where(eq(workProducts.id, work.id));
  await db.insert(workProductActivity).values({ id: newId(), companyId: t.companyId, workProductId: work.id, kind: "sent_out", createdAt: sentAt });
  const approval = newId();
  await db.insert(taskInteractions).values({ id: approval, companyId: t.companyId, taskId: task!.id, kind: "approve",
    title: "Approve final delivery", status: "accepted", resolvedByKind: "user", resolvedById: t.ctx.operator.id,
    resolvedAt: new Date(sentAt.getTime() + (before ? -1 : 1) * 1000), requestedByAgentId: t.writer.id,
    payload: { revisionId, effect: { kind: "send_out", taskId: task!.id } }, result: { effectState: "done" } });
  const scope = { companyId: t.companyId, workId: work.id };
  await reconcileHistoricalWork(db, scope, true);
  const [saved] = await db.select().from(workProducts).where(eq(workProducts.id, work.id));
  expect(saved?.deliveryAuthorization).toEqual(before ? { revisionId, kind: "review", interactionId: approval, ruleId: null } : null);
  expect((await reconcileHistoricalWork(db, scope, true)).corrections).toBe(0);
});
