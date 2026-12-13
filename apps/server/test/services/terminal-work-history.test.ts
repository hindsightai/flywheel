import { setUpArticleStages } from "../support/article-stages";
import { eq } from "drizzle-orm";
import { deliverableTypes, workProducts } from "@hindsight-os/db";
import { installEvidencePolicy } from "../../src/services/work-evidence";
import { disposition, memoryContext } from "../../src/services/work-product-memory-evidence";
import { boundAgent, startRun } from "../support/fixtures";
import { refreshWorkMemoryWithin, setWorkMemoryPolicyWithin } from "../../src/services/work-product-memory";

const t = setUpArticleStages();

it("keeps a stopped work product searchable without a nomination or a lookback", async () => {
  await t.articleStages();
  const { workProduct } = await t.anArticle("How refrigerated trains changed shipping");
  await t.ctx.db.transaction((tx) =>
    t.ctx.services.stageMoves.stopWithin(tx, {
      companyId: t.companyId,
      workProductId: workProduct.id,
      reason: "Private editorial discussion",
      by: t.by(),
      taskId: null,
    }),
  );
  await t.ctx.services.workMemoryDelivery.deliverPending();
  const documents = [...t.ctx.hindsight.documents.values()].flatMap((bank) => [...bank.values()]);
  expect(documents).toHaveLength(1);
  expect(documents[0]?.documentId).toBe(`work_product:${workProduct.id}`);
  expect(documents[0]?.content).toContain(workProduct.title);
  expect(documents[0]?.tags).toContain("outcome:stopped");
  expect(documents[0]?.content).not.toContain("Private editorial discussion");
  await t.ctx.db.transaction((tx) => refreshWorkMemoryWithin(tx, workProduct.id));
  expect(await t.ctx.services.workMemoryDelivery.deliverPending()).toBe(0);
});

it("distinguishes a verified publication from a sent-only artifact in the team bank", async () => {
  const stages = await t.stagesFor(t.articleTypeId, "publication", [
    { key: "release", isTerminal: true, ownerAgentId: t.writer.id },
  ], []);
  const stageId = stages.get("release")!;
  const typeId = t.articleTypeId;
  await t.ctx.db.update(deliverableTypes).set({ completedBy: "publish" }).where(eq(deliverableTypes.id, typeId));
  const mapping = { stageId, outcome: "published", evidence: "accepted_observation" as const };
  await t.ctx.db.transaction(tx => setWorkMemoryPolicyWithin(tx, t.companyId, typeId, { mode: "all", terminals: [mapping] }));
  const { workProduct: historic } = await t.anArticle("Historic delivery without a publication check");
  await t.ctx.db.update(workProducts).set({ sentOutAt: new Date() }).where(eq(workProducts.id, historic.id));
  await t.ctx.db.transaction(tx => refreshWorkMemoryWithin(tx, historic.id));

  await t.ctx.db.transaction(tx => installEvidencePolicy(tx, {
    companyId: t.companyId, businessFunctionId: t.functionId, typeId, stageId, key: "release-receipt",
    definition: {
      fields: [{ name: "page", kind: "text" }, { name: "released", kind: "boolean" }],
      identityFields: ["page"], acceptedValues: { released: true }, reporter: "stage_owner", requireApproval: false,
      publicLink: { origin: "https://example.com", path: "/articles", queryParameter: "page", identityField: "page" },
    }, reason: "Verify that the article is available", expectedVersion: 0,
  }));
  const { workProduct, openedTask } = await t.anArticle("Verified new article");
  const { row: doc } = await t.ctx.db.transaction(tx => t.ctx.services.documents.upsertWithin(tx, t.companyId, {
    ownerKind: "work_product", ownerId: workProduct.id, key: "deliverable", title: workProduct.title, body: "Release text",
  }, t.by(), { baseRevisionId: null }));
  const revisionId = doc.currentRevisionId!;
  await t.ctx.db.update(workProducts).set({ approvedRevisionId: revisionId,
    deliveryAuthorization: { revisionId, kind: "policy", interactionId: null, ruleId: null } }).where(eq(workProducts.id, workProduct.id));
  const run = await startRun(t.ctx, t.companyId, t.writer.id, openedTask!.id);
  const writer = t.writer as { id: string; apiKey: { token: string } };
  const key = boundAgent(writer.apiKey.token, run.id);
  const observe = (released: boolean) => t.ctx.request("POST", `/api/v1/agents/me/work-products/${workProduct.id}/evidence`, {
    evidenceType: "release-receipt", revisionId, idempotencyKey: released ? "released" : "draft",
    observedAt: new Date().toISOString(), values: { page: "one&host=elsewhere", released },
  }, key);
  const draft = await observe(false);
  expect(draft.status, await draft.clone().text()).toBe(200);
  expect(await draft.json()).toMatchObject({ completed: false });
  const published = await observe(true);
  expect(published.status, await published.clone().text()).toBe(200);
  const result = await published.json();
  expect(result.completed).toBe(true);
  const ctx = await memoryContext(t.ctx.db, workProduct.id);
  expect(await disposition(t.ctx.db, ctx!)).toMatchObject({
    outcome: "published", verified: true, url: "https://example.com/articles?page=one%26host%3Delsewhere",
    receiptRefs: expect.arrayContaining([expect.objectContaining({ kind: "observation", id: result.observationId })]),
  });
  await t.ctx.services.workMemoryDelivery.deliverPending();
  const docs = [...t.ctx.hindsight.documents.values()].flatMap(bank => [...bank.values()]);
  expect(docs.find(doc => doc.documentId === `work_product:${workProduct.id}`)?.tags).toContain("outcome:published");
  expect(docs.find(doc => doc.documentId === `work_product:${historic.id}`)?.tags).toContain("outcome:unverified");
  // A later change to the memory label cannot turn the original publication check into a payment.
  await t.ctx.db.transaction(tx => setWorkMemoryPolicyWithin(tx, t.companyId, typeId, {
    mode: "all", terminals: [{ stageId, outcome: "paid", evidence: "bank_confirmation" }],
  }));
  const remapped = await memoryContext(t.ctx.db, workProduct.id);
  expect(await disposition(t.ctx.db, remapped!)).toMatchObject({ verified: false });
  await t.ctx.services.workMemoryDelivery.deliverPending();
  expect([...t.ctx.hindsight.documents.values()].flatMap(bank => [...bank.values()])
    .find(doc => doc.documentId === `work_product:${workProduct.id}`)?.tags).toContain("outcome:published");
});
