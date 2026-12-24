import { repairFeedbackDelivery } from "../../src/services/feedback-decision-delivery";
import { businessFunctions, newId, taskComments, rules } from "@hindsightai/db";
import { RoutineCreate } from "@hindsightai/shared";
import { startRun } from "../support/fixtures";
import { eq } from "drizzle-orm";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();
async function example(quote = "Send the final text.") {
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
    body: quote,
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
        decisionQuote: quote,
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
  const { documentRevisions, documents, feedbackDecisions } = await import("@hindsightai/db");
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
  const { tasks } = await import("@hindsightai/db");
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
  const { documents, documentRevisions, tasks } = await import("@hindsightai/db");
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
  const { documents, documentRevisions } = await import("@hindsightai/db");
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
  const { documentRevisions, documents } = await import("@hindsightai/db");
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
  expect(await service.deliverPending()).toBe(1);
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
  expect(await service.deliverPending()).toBe(2);
  const prior = [...t.ctx.hindsight.documents.values()].flatMap(bank => [...bank.values()])
    .find(doc => doc.documentId === "feedback_decision:" + old.decisionId);
  expect(prior?.content).toContain(input.changes[0]!.change);
  expect(JSON.stringify(prior)).not.toContain(leadEntry.entryId);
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
    const { documentRevisions, documents } = await import("@hindsightai/db");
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

it("retains the four-reading decision and its plan edit after a fifth reading is scheduled", async () => {
  const { p, input, service } = await example("Give us fresher readings during the day.");
  const { documents, documentRevisions, routineRevisions, feedbackDecisionRevisions } = await import("@hindsightai/db");
  const run = await startRun(t.ctx, p.companyId, p.agentId, p.taskId);
  const actor = { kind: "agent" as const, id: p.agentId, runId: run.id };
  const schedule = (hours: string) => ({ kind: "cron" as const, expression: `0 ${hours} * * *`, timeZone: "America/Denver" });
  const { routine } = await t.ctx.services.routines.create(
    p.companyId,
    RoutineCreate.parse({
      name: "Collect readings",
      taskTitle: "Read the channel counters",
      businessFunctionId: t.functionId,
      instructions: "Collect readings.",
      trigger: { kind: "schedule", schedule: schedule("8") },
    }),
    t.by(),
  );
  const instructions = 'The boss asked for "fresher readings".\nRecord the time of each reading.';
  const update = { instructions, schedule: schedule("8,12,16,20"), summary: "Four checks help us catch gaps sooner." };
  await t.ctx.services.routines.patch(p.companyId, routine.id, update, actor);
  const laterTask = (await t.anArticle("Cover the overnight shift")).openedTask!;
  const laterNoteId = newId();
  await t.ctx.db.insert(taskComments).values({
    id: laterNoteId,
    companyId: p.companyId,
    taskId: laterTask.id,
    authorKind: "user",
    authorId: t.ctx.operator.id,
    body: "Also cover the overnight shift.",
  });
  const laterRun = await startRun(t.ctx, p.companyId, p.agentId, laterTask.id);
  const fifth = await t.ctx.services.routines.patch(
    p.companyId,
    routine.id,
    { schedule: schedule("1,8,12,16,20"), summary: "Cover the overnight window." },
    { ...actor, runId: laterRun.id },
  );
  expect(fifth.triggers[0]?.schedule).toEqual(schedule("1,8,12,16,20"));
  const versions = await t.ctx.db.select().from(routineRevisions).where(eq(routineRevisions.routineId, routine.id));
  const version = versions.find((v) => v.summary === update.summary)!;
  const clockEffect = { kind: "routine_revision" as const, id: version.id };
  const readClock = () => service.context(p, { sourceId: input.sourceId, effect: clockEffect });
  const clockPage = await readClock();
  expect((await readClock()).citations).toEqual(clockPage.citations);
  const clock = clockPage.citations.find((c) => c.after?.includes("8,12,16,20"))!;
  expect(clock).toMatchObject({
    before: expect.stringContaining("0 8 * * *"),
    after: expect.stringContaining("0 8,12,16,20 * * *"),
    operation: "replace",
  });
  expect(clock.after).toContain("America/Denver");
  expect(clockPage.citations.some((c) => c.after?.includes('"fresher readings"'))).toBe(true);
  const fifthVersion = versions.find((v) => v.revisionNumber === fifth.revisionCount)!;
  const fifthEffect = { ...clockEffect, id: fifthVersion.id };
  await expect(service.context(p, { sourceId: input.sourceId, effect: fifthEffect })).rejects.toThrow();
  const fifthPage = await service.context(
    { ...p, taskId: laterTask.id, runId: laterRun.id },
    {
      sourceId: "comment:" + laterNoteId,
      effect: fifthEffect,
    },
  );
  expect(fifthPage.citations).toHaveLength(1);
  expect(fifthPage.citations[0]!.after).toContain("0 1,8,12,16,20 * * *");

  const docId = newId(),
    id = newId();
  await t.ctx.db.insert(documents).values({
    companyId: p.companyId,
    id: docId,
    ownerKind: "task",
    ownerId: p.taskId,
    key: "reading-plan",
    title: "Reading plan",
  });
  const base = { companyId: p.companyId, documentId: docId, taskId: p.taskId, authorKind: actor.kind, authorId: p.agentId };
  await t.ctx.db.insert(documentRevisions).values([
    { ...base, id: newId(), revisionNumber: 1, body: "Reading plan\nCompare weekly totals." },
    { ...base, id, revisionNumber: 2, body: "Reading plan\nCompare readings within the day." },
  ]);
  const planEffect = { kind: "revision" as const, id };
  const planPage = await service.context(p, { sourceId: input.sourceId, effect: planEffect });
  const plan = planPage.citations.find((c) => c.after?.includes("within the day"))!;
  const lead = {
    ...input.changes[0]!,
    decidedBy: "lead" as const,
    decisionQuote: "I chose four daily checks.",
    change: "I scheduled four checks each day.",
    reason: "Spot missing readings the same day.",
    effect: { ...clockEffect, citationId: clock.id },
  };
  const boss = {
    ...input.changes[0]!,
    entryId: newId(),
    change: "The plan now calls for same-day comparisons.",
    reason: "The boss asked for fresher readings.",
    effect: { ...planEffect, citationId: plan.id },
  };
  const capture = { ...input, changes: [lead, boss] };
  for (const badEffect of [
    { ...planEffect, citationId: clock.id },
    { ...planEffect, id: newId(), citationId: plan.id },
  ]) {
    await expect(service.record(p, { ...input, changes: [lead, { ...boss, effect: badEffect }] })).rejects.toThrow();
  }
  await expect(service.record(p, { ...input, changes: [lead, { ...boss, operation: "remove" }] })).rejects.toThrow(/change 2/i);
  await expect(service.record(p, { ...input, changes: [lead, { ...boss, effect: planEffect, change: "Reading plan" }] })).rejects.toThrow(
    /change 2/i,
  );
  expect(await t.ctx.db.select().from(feedbackDecisionRevisions)).toHaveLength(0);
  const receipt = await service.record(p, capture);
  expect(await service.record(p, capture)).toEqual(receipt);
  const report = await service.source(p, receipt.decisionId, receipt.revision);
  expect(report.quote).toBe(input.changes[0]!.decisionQuote);
  expect(report.entries).toMatchObject([
    { change: lead.change, decidingId: p.agentId, appliedBy: p.agentId, status: "applied", verifiedCitation: clock },
    { change: boss.change, decidingId: t.ctx.operator.id, appliedBy: p.agentId, status: "applied", verifiedCitation: plan },
  ]);
  expect(await service.deliverPending()).toBe(1);
  expect(await service.deliverPending()).toBe(0);
  const retained = [...t.ctx.hindsight.documents.values()].flatMap((bank) => [...bank.values()]);
  expect(retained).toHaveLength(1);
  for (const wording of [lead.change, lead.reason, boss.change, boss.reason, input.sourceId])
    expect(retained[0]!.content).toContain(wording);
});

it("lets legacy callers quote decoded routine instructions on a revision without a clock receipt", async () => {
  const { p, input, service } = await example();
  const { routineRevisions } = await import("@hindsightai/db");
  const run = await startRun(t.ctx, p.companyId, p.agentId, p.taskId);
  const { routine } = await t.ctx.services.routines.create(
    p.companyId,
    RoutineCreate.parse({
      name: "Review draft",
      taskTitle: "Edit the draft",
      businessFunctionId: t.functionId,
      trigger: { kind: "schedule", schedule: { kind: "interval", everyMinutes: 30 } },
    }),
    t.by(),
  );
  const instructions = 'Quote the "approved draft".\nAttach the final link.';
  const summary = "Update the review procedure.";
  await t.ctx.services.routines.patch(p.companyId, routine.id, { instructions, summary }, { kind: "agent", id: p.agentId, runId: run.id });
  const revisions = await t.ctx.db.select().from(routineRevisions).where(eq(routineRevisions.routineId, routine.id));
  const edit = revisions.find((r) => r.summary === summary)!;
  expect(edit.definition).not.toHaveProperty("scheduleChange");
  const effect = { kind: "routine_revision" as const, id: edit.id };
  const page = await service.context(p, { sourceId: input.sourceId, effect });
  expect(page.citations.length).toBeGreaterThan(0);
  expect(page.citations.every((c) => c.path.includes("instructions"))).toBe(true);
  const change = { ...input.changes[0]!, effect };
  await expect(service.record(p, { ...input, changes: [{ ...change, change: summary }] })).rejects.toThrow();
  const legacyJsonPassage = JSON.stringify(instructions).slice(1, -1);
  await expect(
    service.record(p, {
      ...input,
      changes: [
        { ...change, change: instructions },
        { ...change, entryId: newId(), change: legacyJsonPassage },
      ],
    }),
  ).resolves.toMatchObject({ revision: 1 });
});

it.each(["accept", "reject"] as const)("settles a proposed file removal when the boss chooses %s", async (choice) => {
  const { p, input, service } = await example();
  const { AgentSkillWrite } = await import("@hindsightai/shared");
  const [fn] = await t.ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, t.functionId));
  const slug = "reviewing-the-checklist";
  const main = { path: "SKILL.md", body: `---\nname: ${slug}\ndescription: Review the checklist.\n---\n\nCheck the scope.\n` };
  const obsolete = { path: "old-check.md", body: "Look up the weekly report." };
  const stillUsed = { path: "weekly.md", body: obsolete.body };
  await t.ctx.services.skills.create(p.companyId, { files: [main, obsolete, stillUsed] }, t.by(), { teamId: fn!.teamId });
  await t.ctx.services.rules.create(
    p.companyId,
    {
      businessFunctionId: t.functionId,
      text: "Ask before changing a skill.",
      act: "change_skill",
    },
    t.by(),
  );
  const { held, result } = await t.ctx.services.skills.writeByAgent(
    p.companyId,
    {
      agentId: p.agentId,
      taskId: p.taskId,
      runId: null,
    },
    AgentSkillWrite.parse({ slug, files: [main, stillUsed], reason: "Remove the duplicate checklist." }),
  );
  expect(held).toBe(true);
  const effect = { kind: "held_skill" as const, id: result.request!.id };
  // A revision of a waiting proposal keeps the original interaction ID and creation date.
  const { taskInteractions } = await import("@hindsightai/db");
  const originalDate = new Date(0);
  const [original] = await t.ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, effect.id));
  const originalPayload = original!.payload as Record<string, unknown>;
  await t.ctx.db.update(taskInteractions).set({
    createdAt: originalDate,
    payload: { ...originalPayload, effect: { ...(originalPayload.effect as Record<string, unknown>), proposedAt: originalDate.toISOString(), files: [main, obsolete, stillUsed] } },
  }).where(eq(taskInteractions.id, effect.id));
  await expect(service.context(p, { sourceId: input.sourceId, effect })).rejects.toThrow("unavailable");
  const refreshed = await t.ctx.services.skills.writeByAgent(p.companyId, { agentId: p.agentId, taskId: p.taskId, runId: null },
    AgentSkillWrite.parse({ slug, files: [main, stillUsed], reason: "Remove the duplicate checklist after the review." }));
  expect(refreshed.result.request?.id).toBe(effect.id);
  const page = await service.context(p, { sourceId: input.sourceId, effect });
  expect(page.citations).toHaveLength(1);
  const [edit] = page.citations;
  expect(edit).toMatchObject({ path: obsolete.path, before: obsolete.body, after: null, operation: "remove" });
  const change = {
    ...input.changes[0]!,
    effect,
    decidedBy: "lead" as const,
    decisionQuote: "I chose to drop the duplicate.",
    operation: "remove" as const,
    change: "I removed an obsolete copy of the checklist.",
  };
  await expect(service.record(p, { ...input, changes: [{ ...change, change: "This wording never existed." }] })).rejects.toThrow();
  const capture = { ...input, changes: [{ ...change, effect: { ...effect, citationId: edit!.id } }] };
  const receipt = await service.record(p, capture);
  expect((await service.source(p, receipt.decisionId, 1)).entries[0]).toMatchObject({ status: "pending", verifiedCitation: edit });
  expect(await service.deliverPending()).toBe(0);
  if (choice === "accept") {
    await t.ctx.services.interactions.accept(p.companyId, effect.id, {}, t.by());
  } else {
    await t.ctx.services.interactions.reject(p.companyId, effect.id, { reason: "Keep both copies." }, t.by());
  }
  expect(await service.deliverPending(new Date(Date.now() + 120_000))).toBe(choice === "accept" ? 1 : 0);
  const settled = (await service.source(p, receipt.decisionId, 2)).entries[0]!;
  expect(settled.status).toBe(choice === "accept" ? "applied" : "refused");
  expect(settled.change).toBe(change.change);
  expect(settled.verifiedCitation).toMatchObject({ path: obsolete.path, before: obsolete.body, after: null });
  expect(await service.record(p, capture)).toEqual(receipt);
});

it.each(["applied", "refused", "unapplied"] as const)("settles a pre-upgrade pending removal as %s", async (outcome) => {
  const { p, input, service, ruleId } = await example();
  const { feedbackDecisions, feedbackDecisionRevisions } = await import("@hindsightai/db");
  const [fn] = await t.ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, t.functionId));
  const source = (await service.context(p)).sources.find((s) => s.sourceId === input.sourceId)!;
  const slug = "writing-the-final-report";
  const main = { path: "SKILL.md", body: `---\nname: ${slug}\ndescription: Draft the final report.\n---\n\nCheck the conclusion.\n` };
  const retired = { path: "obsolete.md", body: "Wait until Friday to read the counters." };
  const skill = await t.ctx.services.skills.create(p.companyId, { files: [main, retired] }, t.by(), { teamId: fn!.teamId });
  const ask = await t.ctx.db.transaction((tx) =>
    t.ctx.services.interactions.requestApprovalWithin(
      tx,
      p.companyId,
      p.taskId,
      {
        title: "Retire the weekly instruction?",
        effect: {
          kind: "write_skill",
          slug,
          teamId: fn!.teamId,
          agentId: p.agentId,
          taskId: p.taskId,
          files: [main],
          agentIds: null,
          reason: "Use the daily reading.",
        },
      },
      { kind: "agent", id: p.agentId },
    ),
  );
  const legacy = {
    ...input.changes[0]!,
    operation: "remove" as const,
    change: retired.body,
    effect: { kind: "held_skill" as const, id: ask.id },
  };
  const original = { ...input, changes: [legacy] };
  await expect(service.record(p, original)).rejects.toThrow();
  // Persist exactly the fields a server without proposal baselines would already have saved.
  const decisionId = newId();
  await t.ctx.db.insert(feedbackDecisions).values({
    id: decisionId,
    companyId: p.companyId,
    teamId: fn!.teamId,
    functionId: t.functionId,
    taskId: p.taskId,
    sourceId: input.sourceId,
    revision: 1,
    nextDelivery: new Date(),
  });
  await t.ctx.db.insert(feedbackDecisionRevisions).values({
    decisionId,
    number: 1,
    content: {
      sourceId: input.sourceId,
      taskId: p.taskId,
      workProductId: null,
      reviewedRevision: null,
      at: source.at.toISOString(),
      quote: source.excerpt,
      speaker: "Boss",
      personId: t.ctx.operator.id,
      entries: [{ ...legacy, status: "pending", evidence: "interaction:" + ask.id, decidingId: t.ctx.operator.id, appliedBy: null }],
    },
  });
  expect(await service.deliverPending()).toBe(0);
  expect((await service.context(p)).sources.find((s) => s.sourceId === source.sourceId)?.revision).toBe(1);
  expect(await service.record(p, original)).toEqual({ decisionId, revision: 1 });
  await t.ctx.services.rules.accept(p.companyId, ruleId, t.by());
  const sibling = { ...input.changes[0]!, entryId: newId() };
  const update = { ...input, expectedRevision: 1, changes: [legacy, sibling] };
  expect(await service.record(p, update)).toEqual({ decisionId, revision: 2 });
  expect((await service.source(p, decisionId, 2)).entries.map((e) => e.status)).toEqual(["pending", "applied"]);
  let appliedVersion: unknown;
  if (outcome === "refused") {
    await t.ctx.services.interactions.reject(p.companyId, ask.id, { reason: "Keep the weekly check." }, t.by());
  } else {
    if (outcome === "unapplied") {
      await t.ctx.services.skills.write(p.companyId, skill.id, { files: [main], summary: "The boss removed the file first." }, t.by());
    }
    const accepted = await t.ctx.services.interactions.accept(p.companyId, ask.id, {}, t.by());
    appliedVersion = accepted.result!.skillVersionId;
  }
  expect(await service.deliverPending(new Date(Date.now() + 120_000))).toBe(1);
  const settled = (await service.source(p, decisionId, 3)).entries[0]!;
  expect(settled.status).toBe(outcome);
  if (outcome === "applied") {
    expect(settled.appliedBy).toBe(p.agentId);
    expect(settled.evidence).toBe("skill_version:" + appliedVersion);
  }
  expect(await service.record(p, original)).toEqual({ decisionId, revision: 1 });
  expect(await service.record(p, update)).toEqual({ decisionId, revision: 2 });
});

it.each([
  ["subject", "Include deadlines in the subject of future staff updates."],
  ["direct", "Reconcile returns before counting inventory."],
])("learns an applied instruction from a %s conversation without indexing a local sibling", async (kind, change) => {
  const { tasks, inboxSubjects } = await import("@hindsightai/db");
  const local = "Fix the typo on this one.";
  const { p, input, service, ruleId } = await example(change + " " + local);
  await t.ctx.db.update(tasks).set({
    conversationAgentId: p.agentId, conversationUserId: kind === "direct" ? t.ctx.operator.id : null,
    teamId: null, businessFunctionId: null,
  }).where(eq(tasks.id, p.taskId));
  if (kind === "subject") await t.ctx.db.insert(inboxSubjects).values({
    taskId: p.taskId, companyId: p.companyId, userId: t.ctx.operator.id, origin: newId(),
  });
  await t.ctx.db.update(rules).set({ text: change }).where(eq(rules.id, ruleId));
  await t.ctx.services.rules.accept(t.companyId, ruleId, t.by());
  const ongoing = { ...input.changes[0]!, change, decisionQuote: change };
  const sibling = { ...ongoing, entryId: newId(), scope: "local" as const, decisionQuote: local, reason: local };
  const saved = await service.record(p, { ...input, changes: [ongoing, sibling] });
  expect(await service.deliverPending()).toBe(1);
  const docs = [...t.ctx.hindsight.documents.values()].flatMap((bank) => [...bank.values()]);
  expect(docs).toHaveLength(1);
  expect(docs[0]!.content).toContain(change);
  expect(JSON.stringify(docs)).not.toContain(local);
  expect(JSON.stringify(docs)).not.toContain(sibling.entryId);
  expect((await service.source(p, saved.decisionId, 1)).entries).toHaveLength(2);
});

it("repairs a missed delivery once without replaying the change, then withdraws a fully replaced decision", async () => {
  const { feedbackDecisions, documentRevisions, documents } = await import("@hindsightai/db");
  const { p, input, service, ruleId } = await example();
  await t.ctx.services.rules.accept(t.companyId, ruleId, t.by());
  const old = await service.record(p, input);
  const where = eq(feedbackDecisions.id, old.decisionId);
  const [binding] = await t.ctx.db.update(feedbackDecisions).set({ nextDelivery: null }).where(where).returning();
  const scope = { companyId: p.companyId, teamId: binding!.teamId, functionId: t.functionId };
  expect(await repairFeedbackDelivery(t.ctx.db, t.ctx.services.personNotes, { ...scope, teamId: newId() })).toEqual([]);
  expect(await repairFeedbackDelivery(t.ctx.db, t.ctx.services.personNotes, scope)).toEqual([old.decisionId]);
  expect(await service.deliverPending()).toBe(0);
  expect(await repairFeedbackDelivery(t.ctx.db, t.ctx.services.personNotes, scope, true)).toEqual([old.decisionId]);
  expect(await repairFeedbackDelivery(t.ctx.db, t.ctx.services.personNotes, scope, true)).toEqual([]);
  expect(await service.deliverPending()).toBe(1);
  const documentId = newId(), id = newId(), commentId = newId();
  const change = "Send only the link.";
  await t.ctx.db.insert(taskComments).values({ id: commentId, companyId: p.companyId, taskId: p.taskId, authorKind: "user", authorId: t.ctx.operator.id, body: change });
  await t.ctx.db.insert(documents).values({ id: documentId, companyId: p.companyId, ownerKind: "task", ownerId: p.taskId, key: "instructions", title: "Instructions" });
  await t.ctx.db.insert(documentRevisions).values({ id, documentId, companyId: p.companyId, taskId: p.taskId, revisionNumber: 1, body: change });
  await service.record(p, { sourceId: "comment:" + commentId, expectedRevision: 0, changes: [{
    ...input.changes[0]!, entryId: newId(), change, decisionQuote: change, effect: { kind: "revision", id },
    supersedes: { decisionId: old.decisionId, entryId: input.changes[0]!.entryId },
  }] });
  expect(await service.deliverPending()).toBe(1);
  const docs = [...t.ctx.hindsight.documents.values()].flatMap(bank => [...bank.values()]);
  expect(docs).toHaveLength(1);
  expect(docs[0]?.content).toContain(change);
  expect(await repairFeedbackDelivery(t.ctx.db, t.ctx.services.personNotes, scope)).toEqual([]);
  expect((await service.source(p, old.decisionId, 1)).entries[0]?.change).toBe(input.changes[0]!.change);
});

it.each([
  ["Put due dates in staff email subjects.", "Put due dates only in the body of staff emails."],
  ["Count returned items before reconciling stock.", "Quarantine returns until after stock reconciliation."],
])(
  "carries a current method edit to an independent assignment before any lookback or delivery: %s", async (change, reversal) => {
    const { documentRevisions, documents, deliverableTypes, tasks } = await import("@hindsightai/db");
    const { p, input, service } = await example(change + " Background for the lead only.");
    const [type] = await t.ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.id, t.articleTypeId));
    const documentId = newId(), id = newId();
    await t.ctx.db.insert(documents).values({ id: documentId, companyId: p.companyId, ownerKind: "pipeline",
      ownerId: type!.pipelineId!, key: "method", title: "Working method" });
    await t.ctx.db.insert(documentRevisions).values({ id, documentId, companyId: p.companyId, revisionNumber: 1, taskId: p.taskId, body: change });
    await t.ctx.db.update(documents).set({ currentRevisionId: id }).where(eq(documents.id, documentId));
    const [original] = await t.ctx.db.select().from(tasks).where(eq(tasks.id, p.taskId));
    const first = await service.record(p, { ...input, changes: [{ ...input.changes[0]!, stageIds: [original!.workProductStageId!], change, decisionQuote: change, effect: { kind: "revision", id } }] });
    const { openedTask } = await t.anArticle("Another assignment");
    const [task] = await t.ctx.db.select().from(tasks).where(eq(tasks.id, openedTask!.id));
    const { methodChanges } = await import("../../src/services/feedback-decisions");
    const read = (agentId: string) => methodChanges(t.ctx.db, task!, agentId, t.functionId);
    expect(await read(t.writer.id)).toEqual([change]);
    expect(await read(t.editor.id)).toEqual([]);
    const noStage = { ...task!, workProductStageId: null, workProductId: null };
    expect(await methodChanges(t.ctx.db, noStage, t.writer.id, t.functionId)).toEqual(["Draft: " + change]);
    expect(await methodChanges(t.ctx.db, { ...task!, workProductStageId: newId() }, t.writer.id, t.functionId)).toEqual([]);
    await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.editor.id }).where(eq(businessFunctions.id, t.functionId));
    expect(await read(t.writer.id)).toEqual([change]);
    await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id }).where(eq(businessFunctions.id, t.functionId));
    const commentId = newId(), next = newId();
    await t.ctx.db.insert(taskComments).values({ id: commentId, taskId: p.taskId, companyId: p.companyId,
      authorId: t.ctx.operator.id, authorKind: "user", body: reversal });
    await t.ctx.db.insert(documentRevisions).values({ id: next, documentId, companyId: p.companyId, revisionNumber: 2, taskId: p.taskId, body: reversal });
    await t.ctx.db.update(documents).set({ currentRevisionId: next }).where(eq(documents.id, documentId));
    await service.record(p, { sourceId: "comment:" + commentId, expectedRevision: 0, changes: [{
      ...input.changes[0]!, entryId: newId(), change: reversal, decisionQuote: reversal,
      effect: { kind: "revision", id: next }, supersedes: { decisionId: first.decisionId, entryId: input.changes[0]!.entryId },
    }] });
    expect(await read(t.writer.id)).toEqual([reversal]);
    await t.ctx.db.update(documents).set({ currentRevisionId: null }).where(eq(documents.id, documentId));
    expect(await read(t.writer.id)).toEqual([]);
  });

it("gives the lookback a local decision citation even when the team bank is offline", async () => {
  const { p, input, service, ruleId } = await example();
  const { tasks, workProductLookbacks } = await import("@hindsightai/db");
  const { dispatchPendingLookbacks } = await import("../../src/services/work-product-lookbacks");
  await t.ctx.services.rules.accept(t.companyId, ruleId, t.by());
  const saved = await service.record(p, input);
  await t.ctx.db.update(businessFunctions).set({ lookbacksEnabled: true }).where(eq(businessFunctions.id, t.functionId));
  const [task] = await t.ctx.db.select().from(tasks).where(eq(tasks.id, p.taskId));
  t.ctx.hindsight.setUnreachable("offline");
  await t.ctx.db.transaction(tx => t.ctx.services.stageMoves.stopWithin(tx, {
    companyId: p.companyId, workProductId: task!.workProductId!, reason: "Stopped before sending", by: t.by(), taskId: null,
  }));
  await dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills);
  const [receipt] = await t.ctx.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.workProductId, task!.workProductId!));
  const [review] = await t.ctx.db.select().from(tasks).where(eq(tasks.id, receipt!.leadTaskId!));
  expect(review!.description).toContain("feedback_decision:" + saved.decisionId + ":1");
});
