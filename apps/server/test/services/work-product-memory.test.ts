import {
  businessFunctions,
  workProductMemoryCases,
  pipelineStages,
  documents,
  documentRevisions,
  workProducts,
  tasks,
  newId,
} from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import { setUpArticleStages } from "../support/article-stages";
import type { SubmitWorkMemory } from "@hindsight-os/shared";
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
  expect(await caseRow(work)).toMatchObject({ status: "queued", outcome: "closed", sourceRevisionId: null });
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
  expect(await caseRow(work)).toMatchObject({ desiredOperation: "retain", outcome: "closed", sourceRevisionId: null });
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
  expect(await caseRow(work)).toMatchObject({ outcome: "closed", sourceRevisionId: null });
  const source = await caseDoc(work, "team-case-summary", body);
  await submit(work, source.revisionId, { nominationReason: excerpts.details });
  expect(await caseRow(work)).toMatchObject({ desiredOperation: "retain", outcome: "closed", sourceRevisionId: null });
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
  expect(await caseRow(work)).toMatchObject({ desiredOperation: "retain", outcome: "closed", sourceRevisionId: null });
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
  expect(await caseRow(workProduct.id)).toMatchObject({ outcome: "sent", sourceRevisionId: null });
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
