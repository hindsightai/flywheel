import * as reviews from "../../src/services/work-product-lookbacks";
import * as schedule from "../../src/services/schedule";
import { vi } from "vitest";
import { tasks, taskInteractions, newId, workProductLookbacks, businessFunctions, deliverableTypes, workProductEvidence, workProductActivity, workProducts } from "@hindsightai/db";
import { ORDER_TO_CASH } from "@hindsightai/shared";
import { sql, eq } from "drizzle-orm";
import { setWorkMemoryPolicyWithin } from "../../src/services/work-product-memory";
import { disposition, memoryContext } from "../../src/services/work-product-memory-evidence";
import { installEvidencePolicy } from "../../src/services/work-evidence";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();

it.each([
  { knownDate: true, active: 0, held: false },
  { knownDate: false, active: 0, held: false },
  { knownDate: false, active: 1, held: false },
  { knownDate: false, active: 1, held: true },
  { knownDate: false, active: 2, held: false },
])(
  "settlement with $active active tasks, hold $held and date already recorded $knownDate",
  async ({ knownDate, active, held }) => {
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
    const stageId = stages.get("settled")!;
    for (let i = 0; i < active; i++) {
      const task = await t.ctx.db.transaction(tx => t.ctx.services.tasks.createWithin(tx, t.companyId,
        { title: "Check settlement", description: "Verify the recorded date.", status: "todo", priority: 0,
          assignee: { kind: "agent", id: t.writer.id }, parentTaskId: null, dueDate: null, businessFunctionId: t.functionId },
        t.by(), { workProduct: { id: workProduct.id, stageId }, silentAssign: true }));
      if (held) await t.ctx.db.insert(taskInteractions).values({ id: newId(), companyId: t.companyId,
        taskId: task.id, kind: "approve", title: "Confirm payment", payload: {} });
    }
    const receipt = { kind: "bank_settlement", bankTransactionId: "pay32", settledOn: "2026-01-15" };
    const posted = await t.ctx.request("POST", path, receipt);
    expect(posted.status, await posted.clone().text()).toBe(200);
    expect((await t.ctx.request("POST", path, receipt)).status).toBe(200);
    if (active > 1 || held) {
      const open = await t.ctx.db.select().from(tasks).where(eq(tasks.workProductId, workProduct.id));
      expect(open.map(task => task.status)).toEqual(Array(active).fill("todo"));
      expect((await t.ctx.db.select().from(workProducts).where(eq(workProducts.id, workProduct.id)))[0]?.closedAt).toBeNull();
      return;
    }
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
  await t.ctx.db.update(deliverableTypes).set({ resultAfterHours: 24 }).where(eq(deliverableTypes.id, t.articleTypeId));
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.editor.id }).where(eq(businessFunctions.id, t.functionId));
  // Fail after the actual database writes, then retry the same receipt.
  const snapshot = () => t.ctx.db.execute(sql`
    select
      (select to_jsonb(w) from flywheel.work_products w where id=${workProduct.id}) as work,
      (select count(*) from flywheel.documents where owner_id=${workProduct.id}) as documents,
      (select count(*) from flywheel.work_product_evidence where work_product_id=${workProduct.id}) as evidence,
      (select count(*) from flywheel.work_product_activity where work_product_id=${workProduct.id}) as activity,
      (select count(*) from flywheel.work_product_lookbacks where work_product_id=${workProduct.id}) as reviews,
      (select jsonb_agg(to_jsonb(m) order by m.id) from flywheel.work_product_memory_cases m where work_product_id=${workProduct.id}) as memory,
      (select count(*) from flywheel.function_milestones where business_function_id=${t.functionId}) as milestones,
      (select count(*) from flywheel.tasks where result_of_work_product_id=${workProduct.id}) as checks
  `);
  const before = await snapshot();
  expect(before).toHaveLength(1);
  await t.ctx.db.execute(sql`create function fail_receipt() returns trigger language plpgsql as $$
    begin raise exception 'injected failure after %', TG_TABLE_NAME; end $$`);
  try {
    for (const name of ["work_product_evidence", "work_product_lookbacks", "tasks"]) {
      const table = sql.identifier(name);
      await t.ctx.db.execute(sql`create trigger fail_receipt after insert on flywheel.${table}
        for each row execute function fail_receipt()`);
      try {
        expect((await t.ctx.request("POST", path, input)).status).toBe(500);
        expect(await snapshot()).toEqual(before);
      } finally {
        await t.ctx.db.execute(sql`drop trigger fail_receipt on flywheel.${table}`);
      }
    }
  } finally {
    await t.ctx.db.execute(sql`drop function fail_receipt()`);
  }
  // Force both owner confirmations and a competing terminal-stage retry
  // onto separate connections before the first writer can finish.
  const captures = vi.spyOn(reviews, "captureLookbackWithin");
  const checks = vi.spyOn(schedule, "putResultCheckWithin");
  const calls: Promise<Response>[] = [];
  let retry: Promise<void> | undefined;
  try {
    await t.ctx.db.transaction(async tx => {
      await tx.select().from(workProducts).where(eq(workProducts.id, workProduct.id)).for("update");
      const blocked = (count: number) => vi.waitFor(async () => {
        await tx.execute(sql`select pg_stat_clear_snapshot()`);
        const rows = await tx.execute(sql`select pid from pg_stat_activity where datname = current_database()
          and wait_event_type = 'Lock' and cardinality(pg_blocking_pids(pid)) > 0`);
        expect(rows.length).toBeGreaterThanOrEqual(count);
      }, { timeout: 5000 });
      calls.push(t.ctx.request("POST", path, input));
      await blocked(1);
      calls.push(t.ctx.request("POST", path, input));
      await blocked(2);
      retry = t.ctx.db.transaction(inner =>
        t.ctx.services.stageMoves.finishOwnerlessWithin(inner, t.companyId, workProduct.id, t.by()));
      await blocked(3);
    });
    await Promise.all([...calls, retry]);
    expect(captures).toHaveBeenCalledTimes(1);
    expect(checks).toHaveBeenCalledTimes(1);
  } finally {
    captures.mockRestore();
    checks.mockRestore();
  }
  const posted = await calls[0]!;
  const replay = await calls[1]!;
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
  expect(await t.ctx.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.workProductId, workProduct.id))).toHaveLength(1);
  expect(await t.ctx.db.select().from(tasks).where(eq(tasks.resultOfWorkProductId, workProduct.id))).toHaveLength(1);
});
