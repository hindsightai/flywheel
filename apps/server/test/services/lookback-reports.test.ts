import { businessFunctions, newId, tasks, workProductLookbacks } from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import { dispatchPendingLookbacks } from "../../src/services/work-product-lookbacks";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();

async function review() {
  await t.ctx.db
    .update(businessFunctions)
    .set({ leadAgentId: t.writer.id, lookbacksEnabled: true })
    .where(eq(businessFunctions.id, t.functionId));
  const stages = await t.articleStages();
  return { ...(await closeArticle()), stage: stages.get("draft")!, reports: t.ctx.services.lookbackReports };
}

async function closeArticle() {
  const { workProduct } = await t.anArticle();
  await t.ctx.db.transaction((tx) =>
    t.ctx.services.stageMoves.stopWithin(tx, {
      companyId: t.companyId,
      workProductId: workProduct.id,
      reason: "Duplicate premise",
      by: t.by(),
      taskId: null,
    }),
  );
  await dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills);
  const [receipt] = await t.ctx.db
    .select()
    .from(workProductLookbacks)
    .where(eq(workProductLookbacks.workProductId, workProduct.id));
  const agent = {
    kind: "agent" as const,
    agentId: t.writer.id,
    companyId: t.companyId,
    taskId: receipt!.leadTaskId!,
    runId: newId(),
    keyId: newId(),
    claims: [],
  };
  return { agent, receipt: receipt! };
}

it("records a clean review locally and closes the review task", async () => {
  const { agent, reports } = await review();
  await expect(
    t.ctx.services.tasks.patch(t.companyId, agent.taskId, { status: "done", resolution: "Reviewed" }, t.by()),
  ).rejects.toThrow("assigned lead");
  expect(await reports.complete(agent, { disposition: "no_finding" })).toEqual({ disposition: "no_finding", revisionId: null });
  const [task] = await t.ctx.db.select().from(tasks).where(eq(tasks.id, agent.taskId));
  expect(task?.status).toBe("done");
  expect(await reports.deliverPending()).toBe(0);
  expect(t.ctx.hindsight.documents.size).toBe(0);
});

it("accepts only the bound lead, captured stages and evidence for this case, and delivers one revision on retry", async () => {
  const { agent, receipt, stage, reports } = await review();
  const finding = {
    report: "The lead kept the topic rule after confirming the same premise had been rejected.",
    stageIds: [stage, stage],
    sourceRefs: [`work_product:${receipt.workProductId}`],
  };
  await expect(reports.reflect({ ...agent, agentId: t.editor.id }, { question: "Why?", stageIds: [] })).rejects.toThrow();
  await expect(reports.reflect(agent, { question: "Why?", stageIds: [newId()] })).rejects.toThrow();
  await expect(
    reports.complete(agent, { disposition: "finding", findings: [{ ...finding, sourceRefs: [`task:${newId()}`] }] }),
  ).rejects.toThrow();
  await t.ctx.services.documents.create(
    t.companyId,
    { ownerKind: "task", ownerId: agent.taskId, key: "lookback", title: "Review notes", body: "An unfinished draft." },
    t.by(),
  );
  const [first, second] = await Promise.all(
    [1, 2].map(() => reports.complete(agent, { disposition: "finding", findings: [finding] })),
  );
  expect(first?.revisionId).toBeTruthy();
  expect(second).toEqual(first);
  t.ctx.hindsight.setUnreachable("offline");
  expect(await reports.deliverPending()).toBe(0);
  t.ctx.hindsight.setUnreachable(null);
  expect(await reports.deliverPending(new Date(Date.now() + 3600000))).toBe(1);
  expect(await reports.deliverPending()).toBe(0);
  const docs = [...t.ctx.hindsight.documents.values()].flatMap((bank) => [...bank.values()]);
  expect(docs).toHaveLength(1);
  expect(docs[0]).toMatchObject({
    documentId: `lookback:${receipt.workProductId}`,
    tags: ["kind:lookback", `team:${receipt.teamId}`, `business_function:${receipt.businessFunctionId}`, `stage:${stage}`],
    metadata: { local_report_revision: first!.revisionId },
  });
});

it("links a precedent to the exact HOS report revision when the next lead asks about it", async () => {
  const { agent, receipt, reports } = await review();
  await reports.complete(agent, {
    disposition: "finding",
    findings: [
      {
        report: "The Producer adopted the revised topic test.",
        stageIds: [],
        sourceRefs: [`work_product:${receipt.workProductId}`],
      },
    ],
  });
  await reports.deliverPending();
  const next = await closeArticle();
  const answer = await reports.reflect(next.agent, { question: "Have we changed how we select a topic?", stageIds: [] });
  const [record] = [...t.ctx.hindsight.documents.values()].flatMap((bank) => [...bank.values()]);
  expect(answer.references).toHaveLength(1);
  expect(answer.references[0]).toMatchObject({
    documentId: `lookback:${receipt.workProductId}`,
    reportUrl: record!.metadata.report_url,
    localDocumentId: expect.any(String),
  });
});

it("leaves review tasks with the original product in portable organization bundles", async () => {
  const { agent } = await review();
  const [task] = await t.ctx.db.select().from(tasks).where(eq(tasks.id, agent.taskId));
  const base = `/api/v1/companies/${t.companyId}/exports`;
  const exported = await t.ctx.request("POST", base, { include: {}, agents: "all" });
  expect(exported.status).toBe(201);
  const bundle = await (await t.ctx.request("GET", `${base}/${(await exported.json()).id}/content`)).json();
  expect(bundle.tasks.length).toBeGreaterThan(0);
  expect(bundle.tasks.map((row: { identifier: string }) => row.identifier)).not.toContain(task!.identifier);
});
