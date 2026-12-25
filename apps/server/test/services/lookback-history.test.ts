import { startRun } from "../support/fixtures";
import { businessFunctions, deliverableTypes, newId, tasks, workProductActivity, workProductLookbackHistory, workProductLookbacks, workProducts } from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { manualPublicationEvidence } from "@hindsightai/shared";
import { installEvidencePolicy } from "../../src/services/work-evidence";
import { readLookbackSource } from "../../src/services/lookback-source";
import { reconcileHistoricalWork } from "../../src/services/historical-work-outcomes";
import { captureLookbackWithin, dispatchPendingLookbacks } from "../../src/services/work-product-lookbacks";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();
const dispatch = () => dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills);
const lead = async (taskId: string) => ({ kind: "agent" as const, companyId: t.companyId, agentId: t.writer.id, taskId, runId: (await startRun(t.ctx, t.companyId, t.writer.id, taskId)).id, keyId: newId(), claims: [] });
const current = async () => (await t.ctx.db.select().from(workProductLookbacks))[0]!;
const history = () => t.ctx.db.select().from(workProductLookbackHistory);
const enable = () => t.ctx.db.update(businessFunctions).set({ lookbacksEnabled: true, leadAgentId: t.writer.id }).where(eq(businessFunctions.id, t.functionId));

it("recovers the reviewed handoff from the original report even after the receipt was overwritten by publication", async () => {
  await enable();
  const stages = await t.stagesFor(t.articleTypeId, "papers", [{ key: "prepare" }, { key: "accepted", isTerminal: true }], [["prepare", "accepted"]]);
  const { workProduct: work } = await t.anArticle("Proceedings", null);
  const doc = await t.ctx.db.transaction(tx => t.ctx.services.documents.upsertWithin(tx, t.companyId, {
    ownerKind: "work_product", ownerId: work.id, key: "deliverable", title: work.title, body: "Delivered correction",
  }, t.by(), { baseRevisionId: null }));
  await t.moveTo(work.id, "accepted");
  const first = await current();
  await t.ctx.db.update(workProductLookbacks).set({ evidenceKey: null, terminalOutcome: "sent_out" });
  await dispatch();
  const oldTask = (await current()).leadTaskId!;
  const { revisionId: firstReport } = await t.ctx.services.lookbackReports.complete(await lead(oldTask), { disposition: "finding",
    findings: [{ report: "The team completed the handoff.", sourceRefs: ["work_product:" + work.id], stageIds: [] }] });
  const released = new Date(first.closedAt.getTime() - 1000); // The observed date can be backdated.
  await t.ctx.db.update(deliverableTypes).set({ workMemoryPolicy: { mode: "all", terminals: [
    { stageId: stages.get("accepted")!, outcome: "published", evidence: "approved_summary" },
  ] } }).where(eq(deliverableTypes.id, t.articleTypeId));
  const proof = await t.ctx.db.transaction(tx => t.ctx.services.documents.upsertWithin(tx, t.companyId, {
    ownerKind: "work_product", ownerId: work.id, key: "publication-receipt", title: "Confirmed release",
    body: JSON.stringify({ kind: "publication", workProductId: work.id, revisionId: doc.row.currentRevisionId, publishedAt: released.toISOString() }),
  }, t.by()));
  await t.ctx.db.update(workProductLookbacks).set({ closedAt: released, terminalOutcome: "published" });
  const correction = newId();
  await t.ctx.db.insert(workProductActivity).values({ id: correction, companyId: t.companyId, workProductId: work.id,
    kind: "outcome_corrected", note: "The owner confirmed publication after handoff." });
  const scope = { companyId: t.companyId, workId: work.id };
  expect((await reconcileHistoricalWork(t.ctx.db, scope, false)).rows[0]?.needsCorrection).toBe(true);
  expect(await history()).toHaveLength(0);
  await reconcileHistoricalWork(t.ctx.db, scope, true);
  expect((await reconcileHistoricalWork(t.ctx.db, scope, true)).corrections).toBe(0);
  expect(await history()).toMatchObject([{ terminalOutcome: "sent_out", closedAt: first.closedAt, leadTaskId: oldTask,
    reportRevisionId: firstReport, disposition: "finding", retentionStatus: "pending" }]);
  expect(await current()).toMatchObject({ terminalOutcome: "published", generation: 2, leadTaskId: null, disposition: null, closedAt: released });
  expect(await dispatch()).toBe(1);
  const nextTask = (await current()).leadTaskId!;
  expect(nextTask).not.toBe(oldTask);
  const [task] = await t.ctx.db.select().from(tasks).where(eq(tasks.id, nextTask));
  for (const source of [proof.row.currentRevisionId, doc.row.currentRevisionId, firstReport, correction]) expect(task?.description).toContain(source);
  expect(task?.description).toContain("The owner confirmed publication after handoff.");
  await expect(t.ctx.services.lookbackReports.complete(await lead(oldTask), { disposition: "no_finding" })).rejects.toThrow();
  expect(await current()).toMatchObject({ disposition: null });
});

it.each(["pending", "delivered"])("preserves a custom service case’s %s finding across concurrent capture and dispatch", async status => {
  await enable();
  await t.stagesFor(t.ticketTypeId, "support", [{ key: "opened" }, { key: "resolved", isTerminal: true }], [["opened", "resolved"]]);
  const work = await t.ctx.services.workProducts.create(t.companyId, { typeId: t.ticketTypeId, functionId: t.functionId, title: "Custom service case", fields: {} }, t.by());
  await t.moveTo(work.id, "resolved");
  await dispatch();
  const finding = async (taskId: string, report: string) => t.ctx.services.lookbackReports.complete(await lead(taskId), {
    disposition: "finding", findings: [{ report, sourceRefs: ["work_product:" + work.id], stageIds: [] }],
  });
  const first = await finding((await current()).leadTaskId!, "The first investigation.");
  const delivery = t.ctx.services.workMemoryDelivery;
  if (status === "delivered") expect(await delivery.deliverPending()).toBe(1);
  const corrected = new Date(Date.now() - 86_400_000);
  await t.ctx.db.update(workProducts).set({ closedAt: corrected }).where(eq(workProducts.id, work.id));
  const capture = () => t.ctx.db.transaction(tx => captureLookbackWithin(tx, { companyId: t.companyId, id: work.id }));
  expect((await Promise.all([capture(), capture()])).sort()).toEqual([false, true]);
  expect((await Promise.all([dispatch(), dispatch()])).sort()).toEqual([0, 1]);
  const second = await finding((await current()).leadTaskId!, "The corrected investigation.");
  expect(second.revisionId).not.toBe(first.revisionId);
  if (status === "pending") expect(await delivery.deliverPending()).toBe(1);
  expect(await history()).toMatchObject([{ retainedRevisionId: first.revisionId, retentionStatus: "delivered" }]);
  expect(await delivery.deliverPending()).toBe(1);
  expect(await current()).toMatchObject({ retainedRevisionId: second.revisionId, retentionStatus: "delivered" });
  expect(await capture()).toBe(false);
  expect(await dispatch()).toBe(0);
});


it("opens the confirmation source with the handoff, observed and recorded dates and the reviewed revision", async () => {
  await enable();
  const stages = await t.stagesFor(t.articleTypeId, "journal", [{ key: "draft" }, { key: "handoff", isTerminal: true }], [["draft", "handoff"]]);
  await t.ctx.db.transaction(tx => installEvidencePolicy(tx, { companyId: t.companyId, businessFunctionId: t.functionId,
    typeId: t.articleTypeId, stageId: stages.get("handoff")!, expectedVersion: 0, key: "editor-confirmation",
    definition: manualPublicationEvidence, reason: "The editor confirms releases." }));
  const { workProduct: work } = await t.anArticle("Safety bulletin", null);
  const { row: doc } = await t.ctx.db.transaction(tx => t.ctx.services.documents.upsertWithin(tx, t.companyId, {
    ownerKind: "work_product", ownerId: work.id, key: "deliverable", title: work.title, body: "Accepted revision",
  }, t.by(), { baseRevisionId: null }));
  await t.moveTo(work.id, "handoff");
  const observed = new Date(Date.now() - 3600_000).toISOString();
  const input = { revisionId: doc.currentRevisionId!, publishedAt: observed, externalReference: "https://example.org/bulletin" };
  const url = `/api/v1/companies/${t.companyId}/work-products/${work.id}/confirm-publication`;
  const response = await t.ctx.request("POST", url, input);
  expect(response.status).toBe(200);
  const detail = await response.json();
  const proof = detail.evidenceHistory[0];
  expect((await t.ctx.request("POST", url, input)).status).toBe(200);
  expect(await dispatch()).toBe(1);
  const taskId = (await current()).leadTaskId!;
  const [task] = await t.ctx.db.select().from(tasks).where(eq(tasks.id, taskId));
  for (const item of [detail.outcome.handedOverAt, proof.recordedAt, observed, proof.id, doc.currentRevisionId, t.ctx.operator.id]) expect(task?.description).toContain(item);
  const source = await readLookbackSource(t.ctx.db, await lead(taskId), "observation:" + proof.id);
  expect(source.content).toMatchObject({ reporter: "person", actorId: t.ctx.operator.id, revisionId: doc.currentRevisionId, sourceDocumentRevisionId: expect.any(String) });
  expect(task?.description).toContain(source.content.sourceDocumentRevisionId);
  expect(await history()).toHaveLength(0);
});

it("rejects a superseded open assignment before dispatch and cancels its original task", async () => {
  await enable();
  await t.stagesFor(t.ticketTypeId, "claims", [{ key: "open" }, { key: "settled", isTerminal: true }], [["open", "settled"]]);
  const work = await t.ctx.services.workProducts.create(t.companyId, { typeId: t.ticketTypeId, functionId: t.functionId, title: "Claim", fields: {} }, t.by());
  await t.moveTo(work.id, "settled");
  await dispatch();
  const firstTask = (await current()).leadTaskId!;
  await t.ctx.db.transaction(async tx => {
    await tx.update(workProducts).set({ closedAt: new Date(Date.now() - 3600_000) }).where(eq(workProducts.id, work.id));
    await captureLookbackWithin(tx, { companyId: t.companyId, id: work.id });
  });
  await expect(t.ctx.services.lookbackReports.complete(await lead(firstTask), { disposition: "no_finding" })).rejects.toThrow();
  expect(await dispatch()).toBe(1);
  const [original] = await t.ctx.db.select().from(tasks).where(eq(tasks.id, firstTask));
  expect(original?.status).toBe("cancelled");
  expect(await history()).toMatchObject([{ leadTaskId: firstTask, retiredReason: "superseded", disposition: null }]);
  expect(await current()).toMatchObject({ generation: 2, disposition: null });
});
