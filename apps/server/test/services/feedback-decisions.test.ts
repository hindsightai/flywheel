import { businessFunctions, newId, taskComments, rules } from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();
async function example() {
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id }).where(eq(businessFunctions.id, t.functionId));
  await t.articleStages();
  const { openedTask: task } = await t.anArticle();
  const p = {
    kind: "agent" as const,
    agentId: t.writer.id,
    companyId: t.companyId,
    runId: newId(),
    taskId: task!.id,
    keyId: newId(),
    claims: [],
  };
  const id = newId();
  await t.ctx.db
    .insert(taskComments)
    .values({
      companyId: t.companyId,
      id,
      taskId: p.taskId,
      authorKind: "user",
      authorId: t.ctx.operator.id,
      body: "Send the final text.",
    });
  const sourceId = "comment:" + id;
  const ruleId = newId();
  await t.ctx.db
    .insert(rules)
    .values({
      id: ruleId,
      companyId: t.companyId,
      businessFunctionId: t.functionId,
      text: "Send the final text.",
      source: "proposed",
      status: "proposed",
      createdByKind: "agent",
      createdById: p.agentId,
      proposedOnTaskId: p.taskId,
    });
  const input = {
    sourceId,
    expectedRevision: 0,
    changes: [
      {
        entryId: newId(),
        scope: "ongoing" as const,
        stageIds: [],
        decidedBy: "boss" as const,
        decisionQuote: "Send the final text.",
        change: "Send the final text.",
        reason: "The Boss wants to see the final wording.",
        effect: { kind: "rule" as const, id: ruleId },
      },
    ],
  };
  return { p, input, ruleId, service: t.ctx.services.feedbackDecisions };
}

it("binds a direct response before routing completes, waits for an applied rule, and retains once", async () => {
  const { p, input, ruleId, service } = await example();
  const first = await service.record(p, input);
  expect(await service.record(p, input)).toEqual(first);
  expect(await service.deliverPending()).toBe(0);
  await t.ctx.services.rules.accept(t.companyId, ruleId, t.by());
  expect(await service.deliverPending(new Date(Date.now() + 120000))).toBe(1);
  const docs = [...t.ctx.hindsight.documents.values()].flatMap((group) => [...group.values()]);
  expect(docs).toHaveLength(1);
  expect(docs[0]).toMatchObject({
    documentId: "feedback_decision:" + first.decisionId,
    tags: expect.arrayContaining(["kind:feedback_decision", "business_function:" + t.functionId]),
  });
});

it("rejects invented feedback quotes, unknown stages, and other agents", async () => {
  const { p, input, service } = await example();
  const entry = input.changes[0]!;
  await expect(service.record(p, { ...input, changes: [{ ...entry, decisionQuote: "Invented" }] })).rejects.toThrow();
  await expect(service.record(p, { ...input, changes: [{ ...entry, stageIds: [newId()] }] })).rejects.toThrow();
  await expect(service.record({ ...p, agentId: t.editor.id }, input)).rejects.toThrow();
});

it("keeps each instruction's authority and reads its original even when a long reflection is shortened", async () => {
  const { p, input, service } = await example();
  const { documentRevisions, documents, feedbackDecisions } = await import("@hindsight-os/db");
  const docId = newId(),
    id = newId();
  await t.ctx.db
    .insert(documents)
    .values({ companyId: t.companyId, id: docId, ownerKind: "task", ownerId: p.taskId, key: "standards", title: "Review standards" });
  const body = "Send the final text. Explain team-originated edits separately.";
  await t.ctx.db
    .insert(documentRevisions)
    .values({
      companyId: t.companyId,
      id,
      documentId: docId,
      revisionNumber: 1,
      body,
      authorId: p.agentId,
      authorKind: "agent",
      taskId: p.taskId,
    });
  const stageIds = (await service.context(p)).stageIds.slice(0, 2);
  const one = { ...input.changes[0]!, stageIds, effect: { kind: "revision" as const, id } };
  const two = {
    ...one,
    entryId: newId(),
    decidedBy: "lead" as const,
    decisionQuote: "I chose a separate reason line.",
    change: "Explain team-originated edits separately.",
  };
  const capture = { ...input, changes: [one, two] };
  const receipt = await service.record(p, capture);
  t.ctx.hindsight.setUnreachable("offline");
  expect(await service.deliverPending()).toBe(0);
  t.ctx.hindsight.setUnreachable(null);
  const [pending] = await t.ctx.db.select().from(feedbackDecisions).where(eq(feedbackDecisions.id, receipt.decisionId));
  expect(await Promise.all([service.deliverPending(pending!.nextDelivery!), service.deliverPending(pending!.nextDelivery!)])).toContain(1);
  const saved = await service.source(p, receipt.decisionId, receipt.revision);
  expect(saved.entries.map((e) => e.decidingId)).toEqual([t.ctx.operator.id, p.agentId]);
  expect(await service.evidence(p, receipt.decisionId, receipt.revision, two.entryId)).toMatchObject({ text: body });
  const doc = [...t.ctx.hindsight.documents.values()].flatMap((g) => [...g.values()])[0]!;
  expect(doc.tags.filter((tag) => tag.startsWith("stage:")).sort()).toEqual(stageIds.map((s) => "stage:" + s).sort());
  const spy = vi
    .spyOn(t.ctx.hindsight, "reflect")
    .mockResolvedValue({ text: "x".repeat(10000), sources: [{ documentId: doc.documentId, text: "long" }] });
  try {
    const reflected = await service.reflect(p, { question: "Who chose the reason line?", stageIds });
    expect(reflected.answer).toHaveLength(4000);
    expect(reflected.references[0]?.entries.map((e) => e.entryId)).toEqual([one.entryId, two.entryId]);
  } finally {
    spy.mockRestore();
  }
});

it("keeps local edits out of the bank and suppresses private feedback from delivery", async () => {
  const { p, input, service, ruleId } = await example();
  const { tasks } = await import("@hindsight-os/db");
  await t.ctx.services.rules.accept(t.companyId, ruleId, t.by());
  const local = { ...input, changes: input.changes.map((c) => ({ ...c, scope: "local" as const })) };
  expect((await service.record(p, local)).revision).toBe(0);
  await service.record(p, input);
  await t.ctx.db.update(tasks).set({ conversationUserId: t.ctx.operator.id }).where(eq(tasks.id, p.taskId));
  expect(await service.deliverPending()).toBe(0);
  expect(t.ctx.hindsight.calls.filter((c) => c.operation === "retainDocument")).toEqual([]);
});
