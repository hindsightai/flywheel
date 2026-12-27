import { deliverableTypes, workProductEvidence, workProductActivity, workProducts } from "@hindsightai/db";
import { ORDER_TO_CASH } from "@hindsightai/shared";
import { eq } from "drizzle-orm";
import { setWorkMemoryPolicyWithin } from "../../src/services/work-product-memory";
import { disposition, memoryContext } from "../../src/services/work-product-memory-evidence";
import { installEvidencePolicy } from "../../src/services/work-evidence";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();

it.each([true, false])(
  "closes an obligation on signed settlement from its configured ledger (date already recorded: %s)",
  async (knownDate) => {
    const stages = await t.stagesFor(
      t.ticketTypeId,
      "collection",
      [{ key: "chase" }, { key: "settled", isTerminal: true }],
      [["chase", "settled"]],
    );
    await t.ctx.db
      .update(deliverableTypes)
      .set({ fields: [{ name: "reconciled", kind: "date", required: false, choice: false, identity: false }] })
      .where(eq(deliverableTypes.id, t.ticketTypeId));
    const template = ORDER_TO_CASH.finalEvidence![0]!.definition;
    await t.ctx.db.transaction((tx) =>
      installEvidencePolicy(tx, {
        companyId: t.companyId,
        businessFunctionId: t.functionId,
        typeId: t.ticketTypeId,
        stageId: stages.get("settled")!,
        expectedVersion: 0,
        key: "clearing",
        reason: "Reconciled obligations",
        definition: {
          ...template,
          receipt: { kind: "bank_settlement", settledOnField: "reconciled" },
          boundValues: { ledger: "Bank 3" },
        },
      }),
    );
    await t.ctx.db.transaction(tx => setWorkMemoryPolicyWithin(tx, t.companyId, t.ticketTypeId, {
      mode: "all", terminals: [{ stageId: stages.get("settled")!, outcome: "paid", evidence: "bank_confirmation" }],
    }));
    const { workProduct } = await t.ctx.db.transaction((tx) =>
      t.ctx.services.workProducts.createWithin(tx, {
        companyId: t.companyId,
        functionId: t.functionId,
        typeId: t.ticketTypeId,
        title: "Invoice 32",
        fields: knownDate ? { reconciled: "2026-01-15" } : {},
        by: t.by(),
        source: "person",
        task: null,
        scheduled: null,
      }),
    );
    await t.moveTo(workProduct.id, "settled");
    const path = `/api/v1/companies/${t.companyId}/work-products/${workProduct.id}/work-memory-receipt`;
    expect(
      (
        await t.ctx.request("POST", path, {
          kind: "bank_settlement",
          bankTransactionId: "pay32",
          settledOn: knownDate ? "2026-01-16" : "2099-01-01",
        })
      ).status,
    ).toBe(409);
    expect((await t.ctx.db.select().from(workProducts).where(eq(workProducts.id, workProduct.id)))[0]?.closedAt).toBeNull();
    const receipt = { kind: "bank_settlement", bankTransactionId: "pay32", settledOn: "2026-01-15" };
    const posted = await t.ctx.request("POST", path, receipt);
    expect(posted.status, await posted.clone().text()).toBe(200);
    expect((await t.ctx.request("POST", path, receipt)).status).toBe(200);
    const [observation] = await t.ctx.db
      .select()
      .from(workProductEvidence)
      .where(eq(workProductEvidence.workProductId, workProduct.id));
    const context = await memoryContext(t.ctx.db, workProduct.id);
    expect(await disposition(t.ctx.db, context!)).toMatchObject({ verified: true, outcome: "paid",
      receiptRefs: expect.arrayContaining([expect.objectContaining({ kind: "observation", id: observation!.id })]),
    });
    expect(observation).toMatchObject({
      reporter: "person",
      sourceDocumentRevisionId: (await posted.json()).revisionId,
      values: { ledger: "Bank 3", settledOn: "2026-01-15", status: "settled", bankTransactionId: "pay32" },
    });
    const [closed] = await t.ctx.db.select().from(workProducts).where(eq(workProducts.id, workProduct.id));
    expect(closed?.fields).toMatchObject({ reconciled: "2026-01-15" });
    const activity = await t.ctx.db.select().from(workProductActivity).where(eq(workProductActivity.workProductId, workProduct.id));
    expect(activity.filter((row) => row.kind === "closed")).toMatchObject([{ observationId: observation!.id }]);
  },
);

it("lets the boss verify a text-only delivery against the current approved article", async () => {
  const stages = await t.stagesFor(
    t.articleTypeId,
    "articles",
    [{ key: "draft" }, { key: "out", isTerminal: true }],
    [["draft", "out"]],
  );
  await t.ctx.db.transaction((tx) =>
    installEvidencePolicy(tx, {
      companyId: t.companyId,
      businessFunctionId: t.functionId,
      typeId: t.articleTypeId,
      stageId: stages.get("out")!,
      expectedVersion: 0,
      key: "publication-check",
      reason: "Verify the accepted edition",
      definition: {
        fields: [
          { name: "status", kind: "text", choices: ["published"] },
          { name: "revisionId", kind: "text", required: true },
        ],
        reporter: "person",
        requireApproval: true,
        receipt: { kind: "publication" },
        identityFields: ["revisionId"],
        acceptedValues: { status: "published" },
      },
    }),
  );
  const { workProduct } = await t.anArticle("A published article", null);
  const doc = await t.ctx.db.transaction((tx) =>
    t.ctx.services.documents.upsertWithin(
      tx,
      t.companyId,
      {
        ownerKind: "work_product",
        ownerId: workProduct.id,
        key: "deliverable",
        title: "Article",
        body: "Article copy",
      },
      t.by(),
      { baseRevisionId: null },
    ),
  );
  const revisionId = doc.row.currentRevisionId!;
  await t.moveTo(workProduct.id, "out");
  const path = `/api/v1/companies/${t.companyId}/work-products/${workProduct.id}/work-memory-receipt`;
  const input = { kind: "publication", revisionId, publishedAt: new Date().toISOString() };
  const [posted, replay] = await Promise.all([
    t.ctx.request("POST", path, input),
    t.ctx.request("POST", path, input),
  ]);
  expect(replay.status, await replay.clone().text()).toBe(200);
  expect(await replay.json()).toEqual(await posted.clone().json());
  const activities = await t.ctx.db.select().from(workProductActivity)
    .where(eq(workProductActivity.workProductId, workProduct.id));
  expect(activities.filter(row => row.kind === "sent_out")).toHaveLength(1);
  const changed = { ...input, publishedAt: new Date(Date.parse(input.publishedAt) - 1000).toISOString() };
  expect((await t.ctx.request("POST", path, changed)).status).toBe(409);
  expect(posted.status, await posted.clone().text()).toBe(200);
  const [result] = await t.ctx.db.select().from(workProducts).where(eq(workProducts.id, workProduct.id));
  expect(result?.sentOutAt).toBeInstanceOf(Date);
});
