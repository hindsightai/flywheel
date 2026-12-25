import { startRun } from "../support/fixtures";
import { findCompanyById } from "../../src/repos/companies";
import { and, eq } from "drizzle-orm";
import { businessFunctions, documentRevisions, legacyLookbackDocuments as legacy, newId, workProductLookbacks as receipts, workProductMemoryCases as cases } from "@hindsightai/db";
import { dispatchPendingLookbacks } from "../../src/services/work-product-lookbacks";
import { refreshWorkMemoryWithin } from "../../src/services/work-product-memory";
import { reconcileLegacyLookbacks } from "../../src/services/legacy-lookback-reconciliation";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();
async function oldFinding() {
  const db = t.ctx.db;
  await db.update(businessFunctions).set({ leadAgentId: t.writer.id, lookbacksEnabled: true }).where(eq(businessFunctions.id, t.functionId));
  await t.articleStages();
  const { workProduct: work } = await t.anArticle("Cold shipping");
  await db.transaction(tx => t.ctx.services.stageMoves.stopWithin(tx, { companyId: t.companyId, workProductId: work.id, reason: "Duplicate", by: t.by(), taskId: null }));
  await dispatchPendingLookbacks(db, t.ctx.services.tasks, t.ctx.services.skills);
  const [r] = await db.select().from(receipts).where(eq(receipts.workProductId, work.id));
  const principal = { kind: "agent" as const, agentId: t.writer.id, companyId: t.companyId, taskId: r!.leadTaskId!, runId: (await startRun(t.ctx, t.companyId, t.writer.id, r!.leadTaskId!)).id, keyId: newId(), claims: [] };
  const { revisionId } = await t.ctx.services.lookbackReports.complete(principal, { disposition: "finding", findings: [{
    report: "This concept repeated earlier work.", sourceRefs: [`work_product:${work.id}`], stageIds: [],
  }] });
  const [rev] = await db.select().from(documentRevisions).where(eq(documentRevisions.id, revisionId!));
  const [c] = await db.select().from(cases).where(eq(cases.workProductId, work.id));
  const { teamBanks } = t.ctx.services;
  const org = await findCompanyById(db, t.companyId);
  const target = await teamBanks.ofTeamId(org!, r!.teamId);
  const link = `/api/v1/companies/${t.companyId}/documents/${rev!.documentId}/revisions/${rev!.revisionNumber}`;
  await db.insert(legacy).values({ companyId: t.companyId, workProductId: work.id, businessFunctionId: t.functionId, teamId: r!.teamId,
    sourceBankId: target!.bankId, sourceProviderFingerprint: target!.providerFingerprint, reportRevisionId: revisionId!, localReportUrl: link });
  const original = { bankId: target!.bankId, documentId: `lookback:${work.id}`, timestamp: r!.closedAt.toISOString(), content: rev!.body,
    tags: ["kind:lookback", `team:${r!.teamId}`, `business_function:${t.functionId}`],
    metadata: { local_report_revision: revisionId!, work_product_id: work.id, report_url: link } };
  await target!.hindsight.retainDocument(original);
  await db.transaction(tx => refreshWorkMemoryWithin(tx, work.id));
  const read = async () => (await db.select().from(legacy).where(and(eq(legacy.companyId, t.companyId),eq(legacy.workProductId, work.id))))[0]!;
  let clock = Date.now();
  const reconcile = () => reconcileLegacyLookbacks(db, teamBanks, new Date(clock += 600_000));
  return { work, original, target: target!, c, reconcile, read };
}

it("verifies the original and live replacement, then retires the legacy ID without changing the local report link", async () => {
  const { original, reconcile, read, work } = await oldFinding();
  expect((await read()).status).toBe("verify_original");
  await reconcile();
  expect((await read()).status).toBe("verified");
  const documents = t.ctx.hindsight.documents.get(original.bankId)!;
  expect(documents.has(original.documentId)).toBe(true);
  await t.ctx.services.workMemoryDelivery.deliverPending();
  await reconcile();
  await reconcile();
  expect((await read())).toMatchObject({ status: "retired", localReportUrl: original.metadata.report_url });
  expect(documents.has(original.documentId)).toBe(false);
  expect(documents.get(`work_product:${work.id}`)?.content).toContain(original.content);
});

it("persists a review and withholds the legacy finding when its remote audience differs", async () => {
  const { original, reconcile, read, work } = await oldFinding();
  await t.ctx.hindsight.retainDocument({ ...original, tags: [...original.tags, `team:${newId()}`] });
  await reconcile();
  expect((await read()).status).toBe("review");
  await t.ctx.services.workMemoryDelivery.deliverPending();
  const docs = t.ctx.hindsight.documents.get(original.bankId)!;
  expect(docs.has(original.documentId)).toBe(true);
  expect(docs.get(`work_product:${work.id}`)?.content).not.toContain(original.content);
});

it("keeps a durable deletion intent when the legacy delete succeeds but times out", async () => {
  const { original, reconcile, read } = await oldFinding();
  await reconcile();
  await t.ctx.services.workMemoryDelivery.deliverPending();
  await reconcile();
  expect((await read()).status).toBe("retiring");
  const bank = t.ctx.hindsight;
  const remove = bank.removeDocument.bind(bank);
  const spy = vi.spyOn(bank, "removeDocument").mockImplementationOnce(async (addr, signal) => {
    await remove(addr, signal);
    throw new Error("Acknowledgement timed out.");
  });
  try {
    await reconcile();
    expect((await read()).status).toBe("retiring");
    expect(bank.documents.get(original.bankId)?.has(original.documentId)).toBe(false);
    await reconcile();
    expect((await read()).status).toBe("retired");
    expect(spy).toHaveBeenCalledTimes(1);
  } finally { spy.mockRestore(); }
});

it("leaves an unproven historical provider for review without reading its bank", async () => {
  const { reconcile, read, work } = await oldFinding();
  await t.ctx.db.update(legacy).set({ sourceProviderFingerprint: null }).where(eq(legacy.workProductId, work.id));
  const spy = vi.spyOn(t.ctx.hindsight, "getDocumentRevision");
  try {
    await reconcile();
    expect((await read()).status).toBe("review");
    expect(spy).not.toHaveBeenCalled();
  } finally { spy.mockRestore(); }
});
