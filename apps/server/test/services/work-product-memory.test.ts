import {
  businessFunctions,
  workProductMemoryCases,
  pipelineStages,
  documents,
  documentRevisions,
  workProducts,
  tasks,
  newId,
} from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { setUpArticleStages } from "../support/article-stages";
import type { SubmitWorkMemory } from "@hindsightai/shared";
import { setCurrentRevision, setDocumentSourceTrust, deleteDocument } from "../../src/repos/documents";
import {
  getWorkMemoryPolicy,
  setWorkMemoryPolicyWithin,
  submitWorkMemoryWithin,
  isWorkMemoryCurrent,
  refreshWorkMemoryWithin,
} from "../../src/services/work-product-memory";

const t = setUpArticleStages();
it("binds Booked and Dropped to installed terminal IDs through renames and reports removed mappings", async () => {
  const ids = await t.stagesFor(
    t.ticketTypeId,
    "outreach",
    [{ key: "open" }, { key: "booked" }, { key: "dropped" }],
    [
      ["open", "booked"],
      ["open", "dropped"],
    ],
  );
  const terminals = ["booked", "dropped"].map((outcome) => ({
    stageId: ids.get(outcome)!,
    outcome,
    evidence: "approved_summary" as const,
  }));
  expect((await getWorkMemoryPolicy(t.ctx.db, t.companyId, t.ticketTypeId)).policy.mode).toBe("disabled");
  await t.ctx.db.transaction((tx) => setWorkMemoryPolicyWithin(tx, t.companyId, t.ticketTypeId, { mode: "all", terminals }));
  await t.ctx.db
    .update(pipelineStages)
    .set({ name: "Scheduled" })
    .where(eq(pipelineStages.id, ids.get("booked")!));
  expect((await getWorkMemoryPolicy(t.ctx.db, t.companyId, t.ticketTypeId)).policy.terminals).toEqual(terminals);
  await t.ctx.db.delete(pipelineStages).where(eq(pipelineStages.id, ids.get("dropped")!));
  expect((await getWorkMemoryPolicy(t.ctx.db, t.companyId, t.ticketTypeId)).missingStageIds).toEqual([ids.get("dropped")]);
  expect(await t.ctx.db.select().from(workProductMemoryCases)).toEqual([]);
});

async function caseDoc(workId: string, key: string, body: string, person = false, summary?: string) {
  const docId = newId(),
    revisionId = newId();
  await t.ctx.db
    .insert(documents)
    .values({ id: docId, companyId: t.companyId, key, ownerId: workId, ownerKind: "work_product", title: key });
  await t.ctx.db.insert(documentRevisions).values({
    id: revisionId,
    companyId: t.companyId,
    documentId: docId,
    revisionNumber: 1,
    body,
    summary: summary ?? null,
    authorKind: person ? "user" : "agent",
    authorId: person ? t.ctx.operator.id : t.writer.id,
  });
  await t.ctx.db.transaction((tx) => setCurrentRevision(tx, docId, revisionId));
  return { docId, revisionId };
}
const excerpts = { problem: "Invoice rejected", details: "Portal required PO", observedOutcome: "Accepted after correction" };
const body = Object.values(excerpts).join("\n");
const caseRow = async (workId: string) =>
  (await t.ctx.db.select().from(workProductMemoryCases).where(eq(workProductMemoryCases.workProductId, workId)))[0]!;
async function submit(id: string, revisionId: string, extra: Partial<SubmitWorkMemory> = {}) {
  const current = await caseRow(id);
  return t.ctx.db.transaction((tx) =>
    submitWorkMemoryWithin(
      tx,
      { companyId: t.companyId, workProductId: id, actorId: t.writer.id, isLead: true },
      { ...excerpts, sourceRevisionId: revisionId, expectedRevision: current?.desiredRevision ?? 0, ...extra },
    ),
  );
}
async function setupCase(mode: "all" | "exceptions", outcome: string, evidence: "approved_summary" | "bank_confirmation") {
  const ids = await t.stagesFor(
    t.ticketTypeId,
    "caseflow",
    [{ key: "open" }, { key: outcome, isTerminal: true }],
    [["open", outcome]],
  );
  await t.ctx.db.transaction((tx) =>
    setWorkMemoryPolicyWithin(tx, t.companyId, t.ticketTypeId, {
      mode,
      terminals: [{ stageId: ids.get(outcome)!, outcome, evidence }],
    }),
  );
  return (
    await t.ctx.services.workProducts.create(
      t.companyId,
      { typeId: t.ticketTypeId, functionId: t.functionId, title: "Case", fields: {} },
      t.by(),
    )
  ).id;
}

it("validates exact case evidence, suppresses a restricted source immediately and retains its removal after deletion", async () => {
  const work = await setupCase("all", "resolved", "approved_summary");
  expect(await caseRow(work)).toBeUndefined();
  await t.moveTo(work, "resolved");
  expect(await caseRow(work)).toMatchObject({ status: "queued", outcome: "completed", sourceRevisionId: null });
  const source = await caseDoc(work, "team-case-summary", body);
  await expect(submit(work, source.revisionId, { problem: "Another customer" })).rejects.toThrow(/Quote/);
  await expect(submit(work, source.revisionId, { details: "https://private.example/signed" })).rejects.toThrow(/without links/);
  await submit(work, source.revisionId);
  const safe = await caseRow(work);
  expect(safe).toMatchObject({ desiredOperation: "retain", outcome: "resolved", canonicalUrl: null });
  expect(await isWorkMemoryCurrent(t.ctx.db, safe)).toBe(true);
  await expect(submit(work, source.revisionId, { expectedRevision: 0 })).rejects.toThrow(/changed/);
  await t.ctx.db.transaction((tx) =>
    setDocumentSourceTrust(tx, t.companyId, source.docId, {
      state: "quarantined",
      sourceAgentId: t.writer.id,
      sourceRunId: null,
      promotedBy: null,
      promotedAt: null,
    }),
  );
  expect(await isWorkMemoryCurrent(t.ctx.db, safe)).toBe(false);
  expect(await caseRow(work)).toMatchObject({ desiredOperation: "retain", outcome: "completed", sourceRevisionId: null });
  await t.ctx.db.delete(workProducts).where(eq(workProducts.id, work));
  await t.ctx.db.transaction((tx) => refreshWorkMemoryWithin(tx, work));
  expect(await caseRow(work)).toMatchObject({ id: safe.id, summary: null, desiredOperation: "remove" });
});

it("requires an exception nomination and a matched bank settlement before recording Paid", async () => {
  const work = await setupCase("exceptions", "paid", "bank_confirmation");
  await t.ctx.db
    .update(workProducts)
    .set({ fields: { "paid-on": "2026-02-04" } })
    .where(eq(workProducts.id, work));
  await t.moveTo(work, "paid");
  expect(await caseRow(work)).toMatchObject({ outcome: "completed", sourceRevisionId: null });
  const source = await caseDoc(work, "team-case-summary", body);
  await submit(work, source.revisionId, { nominationReason: excerpts.details });
  expect(await caseRow(work)).toMatchObject({ desiredOperation: "retain", outcome: "completed", sourceRevisionId: null });
  const receipt = { kind: "bank_settlement", bankTransactionId: "statement-row-7", settledOn: "2026-02-04" };
  const path = `/api/v1/companies/${t.companyId}/work-products/${work}/work-memory-receipt`;
  expect((await t.ctx.request("POST", path, { ...receipt, settledOn: "2026-02-05" })).status).toBe(409);
  const posted = await t.ctx.request("POST", path, receipt);
  expect(posted.status, await posted.clone().text()).toBe(200);
  const proof = (await posted.json()) as { revisionId: string };
  expect(await (await t.ctx.request("POST", path, receipt)).json()).toEqual(proof);
  const [document] = await t.ctx.db.select().from(documents).where(eq(documents.currentRevisionId, proof.revisionId));
  const settled = await caseRow(work);
  expect(settled).toMatchObject({ desiredOperation: "retain", outcome: "paid" });
  await t.ctx.db.transaction((tx) => deleteDocument(tx, t.companyId, document!.id));
  expect(await isWorkMemoryCurrent(t.ctx.db, settled)).toBe(false);
  expect(await caseRow(work)).toMatchObject({ desiredOperation: "retain", outcome: "completed", sourceRevisionId: null });
});

it.each(["before", "after"] as const)(
  "binds an approved concept %s product creation and refuses unrelated approvals",
  async (order) => {
    await t.articleStages();
    await t.ctx.db.transaction((tx) =>
      setWorkMemoryPolicyWithin(tx, t.companyId, t.articleTypeId, {
        mode: "all",
        commitmentDecisionKey: "concept",
        captureStopped: true,
        terminals: [],
      }),
    );
    const origin = await t.ctx.services.tasks.create(
      t.companyId,
      {
        title: "Select next concept",
        description: "Commission the approved pitch",
        businessFunctionId: t.functionId,
        status: "todo",
        priority: 0,
        assignee: { kind: "agent", id: t.writer.id },
        projectId: null,
        parentTaskId: null,
        dueDate: null,
      },
      t.by(),
    );
    const ask = (taskId: string) =>
      t.ctx.db.transaction((tx) =>
        t.ctx.services.interactions.requestApprovalWithin(
          tx,
          t.companyId,
          taskId,
          {
            title: "Commission the rail car concept",
            decisionKey: "concept",
            subject: { kind: "document", title: "Rail car", body, documentId: null, previousBody: null },
          },
          { kind: "agent", id: t.writer.id },
        ),
      );
    const early = order === "before" ? await ask(origin.id) : null;
    if (early) await t.ctx.services.interactions.accept(t.companyId, early.id, {}, t.by());
    const { workProduct: work, openedTask } = await t.ctx.db.transaction((tx) =>
      t.ctx.services.workProducts.createWithin(tx, {
        companyId: t.companyId,
        functionId: t.functionId,
        typeId: t.articleTypeId,
        title: "Rail car",
        fields: { term: "rail" },
        by: t.by(),
        source: "agent",
        scheduled: null,
        createdByTaskId: origin.id,
        commitmentApprovalId: early?.id,
        task: { title: "Research rail cars", description: "Find the mechanism" },
      }),
    );
    await caseDoc(work.id, "deliverable", body);
    if (!early) {
      expect(await caseRow(work.id)).toBeUndefined();
      const late = await ask(openedTask!.id);
      await t.ctx.services.interactions.accept(t.companyId, late.id, {}, t.by());
    }
    const captured = await caseRow(work.id);
    expect(captured).toMatchObject({ outcome: "committed", desiredOperation: "retain" });
    expect(await isWorkMemoryCurrent(t.ctx.db, captured)).toBe(true);
    await t.ctx.db.transaction((tx) => refreshWorkMemoryWithin(tx, work.id));
    expect((await caseRow(work.id)).desiredRevision).toBe(captured.desiredRevision);
    const other = await t.anArticle("Unapproved");
    await caseDoc(other.workProduct.id, "deliverable", body);
    expect(await caseRow(other.workProduct.id)).toBeUndefined();
    const rejected = await ask(other.openedTask!.id);
    await t.ctx.services.interactions.reject(t.companyId, rejected.id, { reason: "Same promise" }, t.by());
    expect(await caseRow(other.workProduct.id)).toMatchObject({ outcome: "stopped", status: "pending_evidence" });
  },
);

it("accepts a prepared account only on completed terminal work and verifies a produced handover against its signed-off artifact", async () => {
  const stages = await t.stagesFor(
    t.articleTypeId,
    "handover",
    [{ key: "draft" }, { key: "handover", isTerminal: true, ownerAgentId: t.writer.id }],
    [["draft", "handover"]],
  );
  await t.ctx.db.transaction((tx) =>
    setWorkMemoryPolicyWithin(tx, t.companyId, t.articleTypeId, {
      mode: "all",
      terminals: [{ stageId: stages.get("handover")!, outcome: "completed", evidence: "approved_summary" }],
    }),
  );
  const { workProduct: work } = await t.anArticle("New page", null);
  const source = await caseDoc(work.id, "deliverable", body);
  await t.aWrittenTask(work.id, stages.get("handover")!, t.writer.id);
  const entered = await t.moveTo(work.id, "handover");
  await submit(work.id, source.revisionId);
  expect(await caseRow(work.id)).toMatchObject({ status: "pending_evidence", outcome: null });
  await t.done(entered.openedTask!.id);
  expect(await caseRow(work.id)).toMatchObject({ desiredOperation: "retain", outcome: "completed" });
});

it("suppresses a reopened ticket and requires a fresh account for its next closure on the same identity", async () => {
  const work = await setupCase("all", "resolved", "approved_summary");
  await t.moveTo(work, "resolved");
  const source = await caseDoc(work, "deliverable", body);
  await submit(work, source.revisionId);
  const before = await caseRow(work);
  const [original] = await t.ctx.db.select().from(workProducts).where(eq(workProducts.id, work));
  // External reconciliation of a tracked case can correct closure independently of the interactive move service.
  await t.ctx.db.update(workProducts).set({ closedAt: null }).where(eq(workProducts.id, work));
  expect(await isWorkMemoryCurrent(t.ctx.db, before)).toBe(false);
  await t.ctx.db.transaction((tx) => refreshWorkMemoryWithin(tx, work));
  expect(await caseRow(work)).toMatchObject({ id: before.id, desiredOperation: "remove" });
  await t.ctx.db
    .update(workProducts)
    .set({ closedAt: new Date(original!.closedAt!.getTime() + 10_000) })
    .where(eq(workProducts.id, work));
  await t.ctx.db.transaction((tx) => refreshWorkMemoryWithin(tx, work));
  expect(await caseRow(work)).toMatchObject({ id: before.id, desiredOperation: "retain", sourceRevisionId: null });
  await submit(work, source.revisionId);
  expect(await caseRow(work)).toMatchObject({ id: before.id, desiredOperation: "retain" });
});

it("refuses a deliverable whose source task became a private conversation", async () => {
  const work = await setupCase("all", "resolved", "approved_summary");
  await t.moveTo(work, "resolved");
  const source = await caseDoc(work, "deliverable", body);
  const task = await t.ctx.services.tasks.create(
    t.companyId,
    {
      title: "Case investigation",
      description: "Diagnose the symptom",
      businessFunctionId: t.functionId,
      status: "todo",
      priority: 0,
      assignee: { kind: "agent", id: t.writer.id },
      projectId: null,
      parentTaskId: null,
      dueDate: null,
    },
    t.by(),
  );
  await t.ctx.db.update(documentRevisions).set({ taskId: task.id }).where(eq(documentRevisions.id, source.revisionId));
  await submit(work, source.revisionId);
  const live = await caseRow(work);
  await t.ctx.db
    .update(tasks)
    .set({ conversationAgentId: t.writer.id, conversationUserId: t.ctx.operator.id })
    .where(eq(tasks.id, task.id));
  expect(await isWorkMemoryCurrent(t.ctx.db, live)).toBe(false);
  await expect(submit(work, source.revisionId)).rejects.toThrow(/Quote/);
});

it("keeps the lead's separately written Brief pending when the approval names another revision", async () => {
  await t.articleStages();
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id }).where(eq(businessFunctions.id, t.functionId));
  await t.ctx.db.transaction((tx) =>
    setWorkMemoryPolicyWithin(tx, t.companyId, t.articleTypeId, { mode: "all", terminals: [], commitmentDecisionKey: "concept" }),
  );
  const { workProduct, openedTask } = await t.anArticle();
  const ask = await t.ctx.db.transaction((tx) =>
    t.ctx.services.interactions.requestApprovalWithin(
      tx,
      t.companyId,
      openedTask!.id,
      { title: "Approve a concept", decisionKey: "concept", revisionId: newId() },
      { kind: "agent", id: t.writer.id },
    ),
  );
  await t.ctx.services.interactions.accept(t.companyId, ask.id, {}, t.by());
  const source = await caseDoc(workProduct.id, "deliverable", body, false, "Brief");
  expect(await caseRow(workProduct.id)).toMatchObject({ desiredOperation: "remove", status: "pending_evidence" });
  await submit(workProduct.id, source.revisionId);
  expect(await caseRow(workProduct.id)).toMatchObject({ desiredOperation: "remove", status: "pending_evidence" });
});

it("records a named approved release through the user receipt route with a dated source", async () => {
  const stages = await t.stagesFor(
    t.articleTypeId,
    "public-page",
    [{ key: "draft" }, { key: "published", isTerminal: true }],
    [["draft", "published"]],
  );
  await t.ctx.db.transaction((tx) =>
    setWorkMemoryPolicyWithin(tx, t.companyId, t.articleTypeId, {
      mode: "all",
      terminals: [{ stageId: stages.get("published")!, outcome: "published", evidence: "approved_summary" }],
    }),
  );
  const { workProduct } = await t.anArticle("Portal guidance", null);
  const source = await caseDoc(workProduct.id, "deliverable", body);
  await t.moveTo(workProduct.id, "published");
  await submit(workProduct.id, source.revisionId);
  expect(await caseRow(workProduct.id)).toMatchObject({ outcome: "handed_over", sourceRevisionId: source.revisionId, canonicalUrl: null, receiptRefs: [expect.objectContaining({ kind: "closure" })] });
  const path = `/api/v1/companies/${t.companyId}/work-products/${workProduct.id}/work-memory-receipt`;
  const input = { kind: "publication", publishedAt: new Date().toISOString(), revisionId: source.revisionId };
  expect((await t.ctx.request("POST", path, { ...input, revisionId: newId() })).status).toBe(409);
  const response = await t.ctx.request("POST", path, input);
  expect(response.status, await response.clone().text()).toBe(200);
  const { revisionId } = (await response.json()) as { revisionId: string };
  expect(await caseRow(workProduct.id)).toMatchObject({
    desiredOperation: "retain",
    outcome: "published",
    receiptRefs: expect.arrayContaining([expect.objectContaining({ kind: "document_revision", id: revisionId })]),
  });
});

it("delivers a sourced account and updates the same document when the first result arrives", async () => {
  const sample = (await import("../../eval/similar-work/finished-article.json")).default;
  const { MeasureDefine } = await import("@hindsightai/shared");
  const stages = await t.stagesFor(t.articleTypeId, "guides", [{ key: "draft" }, { key: "handover", isTerminal: true }], [["draft", "handover"]]);
  await t.ctx.db.transaction(tx => setWorkMemoryPolicyWithin(tx, t.companyId, t.articleTypeId, {
    mode: "all", terminals: [{ stageId: stages.get("handover")!, outcome: "published", evidence: "approved_summary" }],
  }));
  const {workProduct} = await t.anArticle(sample.title, null);
  const source = await caseDoc(workProduct.id, "deliverable", sample.brief + "\n\n" + sample.output, false, sample.review);
  await t.moveTo(workProduct.id, "handover");
  const bankDocs = () => [...t.ctx.hindsight.documents.values()].flatMap(bank => [...bank.values()]);
  await t.ctx.services.workMemoryDelivery.deliverPending();
  expect(bankDocs()).toHaveLength(1);
  expect(bankDocs()[0]).toMatchObject({ documentId: `work_product:${workProduct.id}`, metadata: {source_revision_id: source.revisionId} });
  const receipt = await t.ctx.request("GET", `/api/v1/companies/${t.companyId}/work-products/${workProduct.id}/work-memory-receipt`);
  expect(receipt.status).toBe(200);
  expect(await receipt.json()).toMatchObject({ quality: "descriptive", delivery: "delivered",
    sourcePath: `/api/v1/companies/${t.companyId}/documents/${source.docId}/revisions/1` });
  expect(bankDocs()[0]!.content).toContain(sample.brief);
  expect(bankDocs()[0]!.content).toContain(sample.output);
  expect(bankDocs()[0]!.content).not.toMatch(/published|Search clicks/);
  expect(bankDocs()[0]!.content).toContain(sample.review);
  const release = await t.ctx.request("POST", `/api/v1/companies/${t.companyId}/work-products/${workProduct.id}/work-memory-receipt`,
    { kind: "publication", publishedAt: new Date().toISOString(), revisionId: source.revisionId });
  expect(release.status).toBe(200);
  await t.ctx.services.workMemoryDelivery.deliverPending();
  expect(bankDocs()).toHaveLength(1);
  expect(bankDocs()[0]?.tags).toContain("outcome:published");
  expect(bankDocs()[0]?.content).not.toContain("Search clicks");
  const measure = await t.ctx.services.facts.define(t.companyId, t.functionId, MeasureDefine.parse({
    key: "search-clicks", name: "Search clicks", unit: "count", source: "browser", from: "Search console",
    origin: "https://search.example", readAtClock: "07:00", timezone: "UTC",
  }));
  const fact = await t.ctx.services.facts.record(t.companyId, { measureId: measure.id, taskId: null, workProductId: workProduct.id,
    value: 1, dimensions: {}, sampleSize: null, readAt: "2026-12-08T12:00:00Z" }, t.by(), "browser");
  await t.ctx.services.workMemoryDelivery.deliverPending();
  expect(bankDocs()).toHaveLength(1);
  expect(bankDocs()[0]!.content).toContain("Search clicks: 1");
  expect((await caseRow(workProduct.id)).receiptRefs).toContainEqual(expect.objectContaining({kind:"fact", id:fact.id}));
});

it("a scoped historical repair fills a missing review once; inventory has no side effects", async () => {
  const { workProductLookbacks } = await import("@hindsightai/db");
  const { repairWorkMemory, workMemoryInventory } = await import("../../src/services/work-memory-inventory");
  await t.articleStages();
  const { workProduct } = await t.anArticle();
  const [sourceTask] = await t.ctx.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.workProductId, workProduct.id));
  await t.ctx.db.transaction(tx => t.ctx.services.stageMoves.stopWithin(tx, {companyId:t.companyId, workProductId:workProduct.id,
    reason:"An existing guide already answers the question.",by:t.by(),taskId:sourceTask!.id}));
  await t.ctx.services.workMemoryDelivery.deliverPending();
  await t.ctx.db.delete(workProductLookbacks).where(eq(workProductLookbacks.workProductId, workProduct.id));
  const scope = {companyId:t.companyId,workId:workProduct.id,limit:1};
  expect(await workMemoryInventory(t.ctx.db,scope)).toMatchObject([{review:"missing",delivery:"delivered"}]);
  const initial = await repairWorkMemory(t.ctx.db,scope,true);
  expect(initial).toMatchObject([{review:"pending"}]);
  expect(await repairWorkMemory(t.ctx.db,scope,true)).toEqual(initial);
  expect((await caseRow(workProduct.id)).summary?.observedOutcome).toContain("An existing guide already answers");
});

it.skipIf(process.env.FLYWHEEL_RUN_RECALL_CONTRACT !== "1")("finds the generated finished-work account in an isolated Hindsight bank", async () => {
  const { createRealHindsight } = await import("@hindsightai/hindsight-client");
  const sample = (await import("../../eval/similar-work/finished-article.json")).default;
  const hs = createRealHindsight({ baseUrl: process.env.FLYWHEEL_HINDSIGHT_URL!, apiKey: process.env.FLYWHEEL_HINDSIGHT_API_KEY });
  const bankId = "flywheel-contract-finished-work-" + newId();
  await t.stagesFor(t.articleTypeId, "reports", [{ key: "draft" }, { key: "handed-over", isTerminal: true }], [["draft", "handed-over"]]);
  const { workProduct } = await t.anArticle(sample.title, null);
  await caseDoc(workProduct.id, "deliverable", sample.brief + "\n\n" + sample.output);
  await t.moveTo(workProduct.id, "handed-over");
  await t.ctx.services.workMemoryDelivery.deliverPending();
  const [account] = [...t.ctx.hindsight.documents.values()].flatMap(bank => [...bank.values()]);
  if (!account) throw new Error("No finished-work document was generated.");
  try {
    await hs.ensureBank({ bankId, reflectMission: "Find completed work by what the team did.", disposition: { skepticism: 3, literalism: 3, empathy: 3 } });
    await hs.retainDocument({ ...account, bankId });
    const proof = await hs.getDocumentRevision({ bankId, documentId: account.documentId, includeProof: true });
    expect(proof?.revision).toBe(account.metadata.summary_revision);
    expect(proof?.proof?.content).toContain(sample.brief);
    await expect.poll(async () => (await hs.recallDocuments({ bankId, query: sample.query, tags: account.tags, maxTokens: 512 }))
      .map(result => result.documentId), { timeout: 90_000, interval: 1_000 }).toContain(account.documentId);
  } finally {
    await hs.deleteBank(bankId);
  }
}, 150_000);

it("retains the outcome of a custom fileless case and withdraws its prose when its source becomes restricted", async () => {
  await t.stagesFor(t.ticketTypeId, "incident-response",
    [{ key: "investigating" }, { key: "restored", isTerminal: true }], [["investigating", "restored"]]);
  const incident = await t.ctx.services.workProducts.create(t.companyId,
    { typeId: t.ticketTypeId, functionId: t.functionId, title: "Restore the index worker", fields: {} }, t.by());
  const explanation = "A queue stopped draining after its worker lost its lease. The team renewed the lease and observed the backlog drain.";
  const source = await caseDoc(incident.id, "team-case-summary", explanation);
  await t.moveTo(incident.id, "restored");
  const delivered = () => [...t.ctx.hindsight.documents.values()].flatMap(bank => [...bank.values()]);
  await t.ctx.services.workMemoryDelivery.deliverPending();
  expect(delivered()).toHaveLength(1);
  expect(delivered()[0]?.content).toContain(explanation);
  await t.ctx.db.transaction(tx => setDocumentSourceTrust(tx, t.companyId, source.docId, {
    state: "quarantined", sourceAgentId: t.writer.id, sourceRunId: null, promotedBy: null, promotedAt: null,
  }));
  await t.ctx.services.workMemoryDelivery.deliverPending();
  expect(delivered()).toHaveLength(1);
  expect(delivered()[0]).toMatchObject({ documentId: `work_product:${incident.id}`, metadata: { account_quality: "receipt" } });
  expect(delivered()[0]?.content).not.toContain(explanation);
});
