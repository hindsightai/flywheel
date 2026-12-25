import { startRun } from "../support/fixtures";
import { businessFunctions, newId, workProductLookbacks as receipts } from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { dispatchPendingLookbacks } from "../../src/services/work-product-lookbacks";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();

async function pendingReport() {
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id, lookbacksEnabled: true })
    .where(eq(businessFunctions.id, t.functionId));
  await t.articleStages();
  const { workProduct } = await t.anArticle();
  await t.ctx.db.transaction(tx => t.ctx.services.stageMoves.stopWithin(tx, {
    companyId: t.companyId, workProductId: workProduct.id, reason: "Duplicate premise", by: t.by(), taskId: null,
  }));
  await dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills);
  const read = async () => (await t.ctx.db.select().from(receipts).where(eq(receipts.workProductId, workProduct.id)))[0]!;
  const { leadTaskId } = await read();
  const agent = { kind: "agent" as const, agentId: t.writer.id, companyId: t.companyId, taskId: leadTaskId!, runId: (await startRun(t.ctx, t.companyId, t.writer.id, leadTaskId!)).id, keyId: newId(), claims: [] };
  const reports = t.ctx.services.lookbackReports;
  const { revisionId } = await reports.complete(agent, { disposition: "finding", findings: [{
    report: "This draft reused an already rejected premise.", sourceRefs: [`work_product:${workProduct.id}`], stageIds: [],
  }] });
  return { reports: t.ctx.services.workMemoryDelivery, read, revisionId, bank: t.ctx.hindsight };
}

it("retries an accepted write after timeout with the same document and committed revision", async () => {
  const { reports, read, revisionId, bank } = await pendingReport();
  const retain = bank.retainDocument.bind(bank);
  const writes = vi.spyOn(bank, "retainDocument").mockImplementationOnce(async input => {
    await retain(input);
    throw new Error("Timed out waiting for acknowledgement");
  });
  try {
    expect(await reports.deliverPending()).toBe(0);
    const pending = await read();
    expect(pending.retentionStatus).toBe("pending");
    expect(await reports.deliverPending(new Date(Date.now() + 3600000))).toBe(1);
    expect(writes.mock.calls[1]?.[0]).toEqual(writes.mock.calls[0]?.[0]);
    expect([...bank.documents.values()].flatMap(group => [...group.keys()])).toHaveLength(1);
    expect(await read()).toMatchObject({ retentionStatus: "delivered", retainedRevisionId: revisionId, lastDeliveryError: null });
  } finally {
    writes.mockRestore();
  }
});

it.each(["success", "failure"])("serializes a retried finding while the first write is still running (%s)", async late => {
  const { reports, read, revisionId, bank } = await pendingReport();
  let began!: () => void, finish!: () => void;
  const started = new Promise<void>(resolve => { began = resolve; });
  const delayed = new Promise<void>(resolve => { finish = resolve; });
  const retain = bank.retainDocument.bind(bank);
  const writes = vi.spyOn(bank, "retainDocument").mockImplementationOnce(async input => {
    began();
    await delayed;
    await retain(input);
    if (late === "failure") throw new Error("Previous worker lost the response");
  });
  const first = reports.deliverPending();
  try {
    await started;
    expect(await reports.deliverPending(new Date(Date.now() + 3600000))).toBe(0);
    finish();
    expect(await first).toBe(late === "success" ? 1 : 0);
    if (late === "failure") expect(await reports.deliverPending(new Date(Date.now() + 3600000))).toBe(1);
    expect(await read()).toMatchObject({ retentionStatus: "delivered", retainedRevisionId: revisionId, lastDeliveryError: null });
    expect([...bank.documents.values()].flatMap(group => [...group.keys()])).toHaveLength(1);
  } finally {
    finish();
    await first;
    writes.mockRestore();
  }
});

it("releases the scheduler while memory is slow and drains the aborted write before shutdown", async () => {
  const { reports, read, bank } = await pendingReport();
  let began!: () => void;
  const started = new Promise<void>(resolve => { began = resolve; });
  const writes = vi.spyOn(bank, "retainDocument").mockImplementationOnce(async (_input, signal) => {
    began();
    await new Promise<void>((_resolve, reject) => signal!.addEventListener("abort", () => reject(signal!.reason), { once: true }));
  });
  try {
    const tick = t.ctx.runtime.tick();
    await started;
    await tick;
    reports.startDelivery(new Date());
    expect(writes).toHaveBeenCalledTimes(1);
    await reports.stopDelivery();
    expect(await read()).toMatchObject({ retentionStatus: "pending", retainedRevisionId: null });
  } finally {
    await reports.stopDelivery();
    writes.mockRestore();
  }
});
