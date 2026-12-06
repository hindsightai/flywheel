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
  await t.ctx.db.insert(taskComments).values({
    companyId: t.companyId,
    id,
    taskId: p.taskId,
    authorKind: "user",
    authorId: t.ctx.operator.id,
    body: "Send the final text.",
  });
  const sourceId = "comment:" + id;
  const ruleId = newId();
  await t.ctx.db.insert(rules).values({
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
  const context = await service.context(p);
  expect(context.sources).toContainEqual(expect.objectContaining({ sourceId: input.sourceId, revision: 0 }));
  expect(context.proposedRules).toContainEqual(expect.objectContaining({ id: ruleId }));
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
  await t.ctx.db.insert(documentRevisions).values({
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

it("does not turn a deliverable edit into an ongoing instruction", async () => {
  const { p, input, service } = await example();
  const { documents, documentRevisions, tasks } = await import("@hindsight-os/db");
  const [task] = await t.ctx.db.select().from(tasks).where(eq(tasks.id, p.taskId));
  const docId = newId(),
    id = newId();
  await t.ctx.db
    .insert(documents)
    .values({ id: docId, companyId: t.companyId, ownerKind: "work_product", ownerId: task!.workProductId!, key: "text", title: "Script" });
  await t.ctx.db
    .insert(documentRevisions)
    .values({ id, documentId: docId, companyId: t.companyId, revisionNumber: 1, body: input.changes[0]!.change, taskId: p.taskId });
  await expect(service.record(p, { ...input, changes: [{ ...input.changes[0]!, effect: { kind: "revision", id } }] })).rejects.toThrow();
});

it("rechecks the visibility of each cited revision before delivery", async () => {
  const { p, input, service } = await example();
  const { documents, documentRevisions } = await import("@hindsight-os/db");
  const docId = newId(),
    id = newId();
  await t.ctx.db
    .insert(documents)
    .values({ id: docId, companyId: t.companyId, ownerKind: "task", ownerId: p.taskId, key: "standards", title: "Standards" });
  await t.ctx.db
    .insert(documentRevisions)
    .values({ id, documentId: docId, companyId: t.companyId, revisionNumber: 1, body: input.changes[0]!.change, taskId: p.taskId });
  await service.record(p, { ...input, changes: [{ ...input.changes[0]!, effect: { kind: "revision", id } }] });
  await t.ctx.db.update(documents).set({ ownerKind: "company", ownerId: t.companyId }).where(eq(documents.id, docId));
  expect(await service.deliverPending()).toBe(0);
  expect(t.ctx.hindsight.calls.filter((c) => c.operation === "retainDocument")).toEqual([]);
});

it("accepts a held skill only after the approval applied its exact revision", async () => {
  const { p, input, service } = await example();
  const [fn] = await t.ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, t.functionId));
  const slug = "review-final-text";
  const body = "---\nname: " + slug + "\ndescription: Review the final text.\n---\n\nSend the final text.";
  const ask = await t.ctx.db.transaction((tx) =>
    t.ctx.services.interactions.requestApprovalWithin(
      tx,
      t.companyId,
      p.taskId,
      {
        title: "Apply the review instruction?",
        effect: {
          kind: "write_skill",
          slug,
          teamId: fn!.teamId,
          agentId: p.agentId,
          taskId: p.taskId,
          files: [{ path: "SKILL.md", body }],
          agentIds: null,
          reason: "Feedback on the approval.",
        },
      },
      { kind: "agent", id: p.agentId },
    ),
  );
  const capture = { ...input, changes: [{ ...input.changes[0]!, effect: { kind: "held_skill" as const, id: ask.id } }] };
  const receipt = await service.record(p, capture);
  expect(await service.deliverPending()).toBe(0);
  const accepted = await t.ctx.services.interactions.accept(t.companyId, ask.id, {}, t.by());
  expect(accepted.result).toMatchObject({ effectState: "done", skillVersionId: expect.any(String) });
  expect(await service.deliverPending(new Date(Date.now() + 120000))).toBe(1);
  expect(await service.record(p, capture)).toEqual(receipt);
  const applied = await service.source(p, receipt.decisionId, 2);
  expect(applied.entries[0]).toMatchObject({ status: "applied", evidence: "skill_version:" + accepted.result!.skillVersionId });
});

it("links a reversal to one change while preserving the sibling instruction and original decision", async () => {
  const { p, input, service, ruleId } = await example();
  const { documentRevisions, documents } = await import("@hindsight-os/db");
  const docId = newId(),
    firstId = newId(),
    secondId = newId();
  await t.ctx.db.insert(documents).values({
    id: docId,
    companyId: t.companyId,
    ownerKind: "task",
    ownerId: p.taskId,
    key: "review-notes",
    title: "Review instructions",
  });
  const base = { companyId: t.companyId, documentId: docId, taskId: p.taskId, authorKind: "agent" as const, authorId: p.agentId };
  const wording = "Explain the reason for team edits.";
  await t.ctx.db.insert(documentRevisions).values({ ...base, id: firstId, revisionNumber: 1, body: wording });
  await t.ctx.services.rules.accept(t.companyId, ruleId, t.by());
  const leadEntry = {
    ...input.changes[0]!,
    decidedBy: "lead" as const,
    entryId: newId(),
    change: wording,
    decisionQuote: wording,
    effect: { kind: "revision" as const, id: firstId },
  };
  const old = await service.record(p, { ...input, changes: [...input.changes, leadEntry] });
  const id = newId();
  const request = "Skip the reason next time.";
  await t.ctx.db
    .insert(taskComments)
    .values({ id, taskId: p.taskId, companyId: t.companyId, authorId: t.ctx.operator.id, authorKind: "user", body: request });
  await t.ctx.db.insert(documentRevisions).values({ ...base, id: secondId, revisionNumber: 2, body: "Send the final text." });
  const change = {
    ...input.changes[0]!,
    entryId: newId(),
    decisionQuote: request,
    change: wording,
    operation: "remove" as const,
    effect: { kind: "revision" as const, id: secondId },
    supersedes: { decisionId: old.decisionId, entryId: leadEntry.entryId },
  };
  const update = { sourceId: "comment:" + id, expectedRevision: 0, changes: [change] };
  const current = await service.record(p, update);
  expect((await service.source(p, current.decisionId, 1)).entries[0]).toMatchObject({ supersedes: change.supersedes, status: "applied" });
  expect((await service.source(p, old.decisionId, 1)).entries.map((e) => e.entryId)).toEqual([
    input.changes[0]!.entryId,
    leadEntry.entryId,
  ]);
});

it("delivers the newest revision after an acknowledgement is lost while the lead records another change", async () => {
  const { p, input, service, ruleId } = await example();
  await t.ctx.services.rules.accept(t.companyId, ruleId, t.by());
  const first = await service.record(p, input);
  let notifyArrival!: () => void;
  let release!: () => void;
  const arrived = new Promise<void>((resolve) => {
    notifyArrival = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const bank = t.ctx.hindsight;
  const retain = bank.retainDocument.bind(bank);
  const spy = vi.spyOn(bank, "retainDocument").mockImplementationOnce(async (...args) => {
    await retain(...args);
    notifyArrival();
    await released;
    throw new Error("The acknowledgement was lost.");
  });
  const sending = service.deliverPending();
  try {
    await arrived;
    const { documentRevisions, documents } = await import("@hindsight-os/db");
    const docId = newId(),
      id = newId(),
      change = "Include the final link.";
    await t.ctx.db
      .insert(documents)
      .values({ id: docId, companyId: t.companyId, ownerKind: "task", ownerId: p.taskId, key: "links", title: "Links" });
    await t.ctx.db
      .insert(documentRevisions)
      .values({ id, companyId: t.companyId, taskId: p.taskId, documentId: docId, revisionNumber: 1, body: change });
    const next = {
      ...input.changes[0]!,
      entryId: newId(),
      decidedBy: "lead" as const,
      change,
      decisionQuote: change,
      effect: { kind: "revision" as const, id },
    };
    const second = await service.record(p, { ...input, expectedRevision: first.revision, changes: [...input.changes, next] });
    expect(second.revision).toBe(2);
  } finally {
    release();
    await sending;
    spy.mockRestore();
  }
  expect(await service.deliverPending(new Date(Date.now() + 120000))).toBe(1);
  const docs = [...bank.documents.values()].flatMap((g) => [...g.values()]);
  expect(docs).toHaveLength(1);
  expect(docs[0]).toMatchObject({ documentId: "feedback_decision:" + first.decisionId, metadata: { local_revision: "2" } });
  expect(docs[0]!.content).toContain("Include the final link.");
});
