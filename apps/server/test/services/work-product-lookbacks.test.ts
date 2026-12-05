import {
  agents,
  businessFunctions,
  newId,
  tasks,
  workProductLookbacks,
  pipelineStages,
  requestThreads,
  requestThreadMessages,
  requestThreadAttempts,
  teams,
  taskComments,
  skills,
  skillVersions,
} from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import { dispatchPendingLookbacks, lookbackEvidence } from "../../src/services/work-product-lookbacks";
import { createCompany, createTeam, createBusinessFunction, hireAgent } from "../support/fixtures";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();
const receipts = () => t.ctx.db.select().from(workProductLookbacks);
const enable = () =>
  t.ctx.db.update(businessFunctions).set({ lookbacksEnabled: true, leadAgentId: t.writer.id }).where(eq(businessFunctions.id, t.functionId));
const stop = (workProductId: string, by = t.by() as { kind: "user" | "agent"; id: string }) =>
  t.ctx.db.transaction((tx) =>
    t.ctx.services.stageMoves.stopWithin(tx, { companyId: t.companyId, workProductId, reason: "Abandoned at draft v9", by, taskId: null }),
  );

it("opens one receipt at payment reconciliation, including on concurrent close", async () => {
  await enable();
  const stages = await t.stagesFor(
    t.ticketTypeId,
    "collections",
    [{ key: "opened" }, { key: "invoiced" }, { key: "reconciled", isTerminal: true }],
    [
      ["opened", "invoiced"],
      ["invoiced", "reconciled"],
    ],
  );
  const work = await t.ctx.services.workProducts.create(
    t.companyId,
    { functionId: t.functionId, typeId: t.ticketTypeId, title: "Customer order", fields: {} },
    t.by(),
  );
  await t.moveTo(work.id, "invoiced");
  expect(await receipts()).toEqual([]);
  await t.ctx.db.delete(pipelineStages).where(eq(pipelineStages.id, stages.get("opened")!));
  const results = await Promise.allSettled([t.moveTo(work.id, "reconciled"), t.moveTo(work.id, "reconciled")]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(await receipts()).toMatchObject([
    {
      workProductId: work.id,
      terminalOutcome: "closed",
      leadTaskId: null,
      stages: expect.arrayContaining([expect.objectContaining({ id: stages.get("opened") })]),
    },
  ]);
});

it("captures delivery and leaves disabled products out", async () => {
  await t.stagesFor(t.articleTypeId, "publication", [{ key: "draft" }, { key: "published", isTerminal: true }], [["draft", "published"]]);
  const disabled = await t.anArticle("Disabled", null);
  await t.moveTo(disabled.workProduct.id, "published");
  expect(await receipts()).toEqual([]);
  await enable();
  const enabled = await t.anArticle("Enabled", null);
  await t.moveTo(enabled.workProduct.id, "published");
  expect(await receipts()).toMatchObject([{ terminalOutcome: "sent_out", workProductId: enabled.workProduct.id }]);
});

it.each(["user", "agent"] as const)("captures a %s stop once after commit", async (kind) => {
  await enable();
  const stages = await t.articleStages();
  const { workProduct, openedTask } = await t.anArticle();
  await t.aWrittenTask(workProduct.id, stages.get("review")!, t.editor.id);
  const input = { companyId: t.companyId, workProductId: workProduct.id, reason: "Stop", by: t.by(), taskId: null };
  await expect(
    t.ctx.db.transaction(async (tx) => {
      await t.ctx.services.stageMoves.stopWithin(tx, input);
      throw new Error("rollback");
    }),
  ).rejects.toThrow("rollback");
  expect(await receipts()).toEqual([]);
  await stop(workProduct.id, kind === "user" ? t.by() : { kind, id: t.writer.id });
  expect(await t.tasksOf(workProduct.id)).toEqual(expect.arrayContaining([expect.objectContaining({ id: openedTask!.id, status: "cancelled" })]));
  expect(await receipts()).toMatchObject([{ terminalOutcome: "stopped", workProductId: workProduct.id }]);
});

it("retries dispatch after pause, opens one separate task under contention, and includes both inbox threads", async () => {
  await enable();
  await t.articleStages();
  const { workProduct, openedTask } = await t.anArticle();
  for (const status of ["accepted", "cancelled"] as const) {
    const threadId = newId(),
      messageId = newId();
    await t.ctx.db
      .insert(requestThreads)
      .values({ id: threadId, companyId: t.companyId, subject: "Review script", sourceTaskId: openedTask!.id, readCapability: "company:read" });
    await t.ctx.db.insert(requestThreadMessages).values({
      id: messageId,
      companyId: t.companyId,
      threadId,
      sender: { kind: "agent", id: t.writer.id, role: "Writer", team: null },
      body: "Review",
      deliveryKey: newId(),
    });
    await t.ctx.db.insert(requestThreadAttempts).values({
      id: newId(),
      threadId,
      messageId,
      status,
      actions: [],
      outcome: status === "cancelled" ? "Boss already accepted the other card" : "Approved",
    });
  }
  const noteId = newId();
  await t.ctx.db.insert(taskComments).values({
    id: noteId,
    companyId: t.companyId,
    taskId: openedTask!.id,
    authorKind: "user",
    authorId: t.ctx.operator.id,
    body: "Compare the viewer’s premise.",
  });
  const [followup] = await t.ctx.db
    .insert(tasks)
    .values({
      id: newId(),
      companyId: t.companyId,
      businessFunctionId: t.functionId,
      identifier: "FIX-1",
      title: "Revise the topic check",
      status: "in_progress",
      assigneeKind: "agent",
      assigneeId: t.writer.id,
      noteSourceId: "comment:" + noteId,
    })
    .returning();
  const skillId = newId(),
    versionId = newId();
  await t.ctx.db.insert(skills).values({ id: skillId, companyId: t.companyId, name: "Topic test", slug: "topic-test" });
  const beforeVersion = newId();
  await t.ctx.db.insert(skillVersions).values([
    { id: beforeVersion, companyId: t.companyId, skillId, versionNumber: 1 },
    { id: versionId, companyId: t.companyId, skillId, versionNumber: 2, taskId: followup!.id },
  ]);
  await stop(workProduct.id);
  const dispatch = () => dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills);
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: null }).where(eq(businessFunctions.id, t.functionId));
  await t.ctx.db.update(teams).set({ leadAgentId: null }).where(eq(teams.companyId, t.companyId));
  expect(await dispatch()).toBe(0);
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id }).where(eq(businessFunctions.id, t.functionId));
  await t.ctx.db.update(agents).set({ status: "paused" }).where(eq(agents.id, t.writer.id));
  expect(await dispatch()).toBe(0);
  await t.ctx.db.update(agents).set({ status: "active" }).where(eq(agents.id, t.writer.id));
  expect((await Promise.all([dispatch(), dispatch()])).sort()).toEqual([0, 1]);
  const [receipt] = await receipts();
  const [leadTask] = await t.ctx.db.select().from(tasks).where(eq(tasks.id, receipt!.leadTaskId!));
  expect(leadTask?.workProductId).toBeNull();
  expect(leadTask?.description).toContain("Boss already accepted the other card");
  expect(leadTask?.description).toContain("Approved");
  expect(leadTask?.description).toContain("Revise the topic check");
  expect(leadTask?.description).toContain("in_progress, owner " + t.writer.id);
  expect(leadTask?.description).toContain(`skills/${skillId}/versions/1/files`);
  expect(leadTask?.description).toContain("skill_version:" + versionId);
  expect(leadTask?.description).toContain("skill_version:" + beforeVersion);
  const changedVersion = newId();
  await t.ctx.db.insert(skillVersions).values({ id: changedVersion, companyId: t.companyId, skillId, versionNumber: 3, taskId: leadTask!.id });
  const [child] = await t.ctx.db
    .insert(tasks)
    .values({
      id: newId(),
      companyId: t.companyId,
      businessFunctionId: t.functionId,
      parentTaskId: leadTask!.id,
      identifier: "FIX-2",
      title: "Prevent the duplicate review",
    })
    .returning();
  const [unrelated] = await t.ctx.db
    .insert(tasks)
    .values({ id: newId(), companyId: t.companyId, businessFunctionId: t.functionId, identifier: "FIX-3", title: "Different case" })
    .returning();
  const evidence = await lookbackEvidence(t.ctx.db, receipt!);
  expect(evidence.sourceRefs).toContain("task:" + child!.id);
  expect(evidence.sourceRefs).not.toContain("task:" + unrelated!.id);
  expect(evidence.sourceLinks["skill_version:" + changedVersion]).toBe(`/api/v1/companies/${t.companyId}/skills/${skillId}/versions/3/files`);
});

it("closing a batch screening task and cancelling a product task create no receipt", async () => {
  await enable();
  await t.articleStages();
  const { openedTask } = await t.anArticle();
  await t.ctx.db.transaction((tx) => t.ctx.services.tasks.cancelWithin(tx, t.companyId, openedTask!.id, t.by()));
  const [screen] = await t.ctx.db
    .insert(tasks)
    .values({
      id: newId(),
      companyId: t.companyId,
      businessFunctionId: t.functionId,
      identifier: "PITCH-1",
      title: "Screen six rough pitches",
      status: "todo",
      assigneeKind: "agent",
      assigneeId: t.writer.id,
    })
    .returning();
  await t.ctx.services.tasks.patch(t.companyId, screen!.id, { status: "done", resolution: "Screened and rejected all six pitches." }, t.by());
  expect(await receipts()).toEqual([]);
});

it("defers a failed dispatch and continues with the next organization's receipt", async () => {
  await enable();
  await t.articleStages();
  await stop((await t.anArticle("Fails")).workProduct.id);
  const other = (await createCompany(t.ctx, { name: "Other company", slug: "other-company" })).id;
  const lead = await hireAgent(t.ctx, other, { name: "Lead", title: "Lead", harness: { kind: "fake", config: {} } });
  const team = await createTeam(t.ctx, other, { name: "Billing", slug: "billing", leadAgentId: lead.id, agentIds: [lead.id] });
  const fn = await createBusinessFunction(t.ctx, other, {
    teamId: team.id,
    name: "Billing",
    slug: "billing",
    lookbacksEnabled: true,
    deliverableTypes: [{ key: "case", label: "Case", isDeliverable: false }],
  });
  const product = await t.ctx.services.workProducts.create(
    other,
    { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Paid invoice", fields: {} },
    t.by(),
  );
  await t.ctx.db.transaction((tx) =>
    t.ctx.services.stageMoves.stopWithin(tx, { companyId: other, workProductId: product.id, reason: "Withdrawn", by: t.by(), taskId: null }),
  );
  const openTriggered: typeof t.ctx.services.tasks.openTriggered = (tx, input) => {
    if (input.companyId === t.companyId) throw new Error("Install denied");
    return t.ctx.services.tasks.openTriggered(tx, input);
  };
  expect(await dispatchPendingLookbacks(t.ctx.db, { ...t.ctx.services.tasks, openTriggered }, t.ctx.services.skills)).toBe(1);
  const all = await receipts();
  expect(all.find((r) => r.companyId === other)?.leadTaskId).toBeTruthy();
  expect(all.find((r) => r.companyId === t.companyId)).toMatchObject({ leadTaskId: null, lastDispatchError: "Install denied" });
  await t.ctx.db
    .update(workProductLookbacks)
    .set({ nextDispatchAt: new Date(0) })
    .where(eq(workProductLookbacks.companyId, t.companyId));
  expect(await dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills)).toBe(1);
}, 30000);

it("reassigns the existing review to the new lead, then retires it when its team changes", async () => {
  await enable();
  await t.articleStages();
  await stop((await t.anArticle()).workProduct.id);
  const dispatch = () => dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills);
  await dispatch();
  const [r] = await receipts();
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.editor.id }).where(eq(businessFunctions.id, t.functionId));
  await dispatch();
  expect(await t.ctx.services.tasks.getPlain(t.companyId, r!.leadTaskId!)).toMatchObject({ assignee: { id: t.editor.id } });
  const nextTeam = await createTeam(t.ctx, t.companyId, { name: "Other team", slug: "other-team" });
  await t.ctx.services.businessFunctions.patch(t.companyId, t.functionId, { teamId: nextTeam.id });
  expect(await receipts()).toMatchObject([{ leadTaskId: r!.leadTaskId, retiredReason: "team_transferred" }]);
  expect(await t.ctx.services.tasks.getPlain(t.companyId, r!.leadTaskId!)).toMatchObject({ status: "cancelled" });
});

it("records a cancelled review locally and leaves it closed", async () => {
  await enable();
  await t.articleStages();
  await stop((await t.anArticle()).workProduct.id);
  const dispatch = () => dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills);
  await dispatch();
  const [r] = await receipts();
  await t.ctx.services.tasks.patch(t.companyId, r!.leadTaskId!, { status: "cancelled" }, t.by());
  expect(await dispatch()).toBe(0);
  expect(await receipts()).toMatchObject([{ retiredReason: "task_cancelled", leadTaskId: r!.leadTaskId }]);
});

it("bounds the initial brief and omits recipient-private sources from the case index", async () => {
  await enable();
  await t.articleStages();
  const { workProduct, openedTask } = await t.anArticle();
  const [privateTask] = await t.ctx.db
    .insert(tasks)
    .values({
      id: newId(),
      companyId: t.companyId,
      workProductId: workProduct.id,
      businessFunctionId: t.functionId,
      identifier: "PRIVATE-1",
      title: "Private subject",
      conversationAgentId: t.editor.id,
      conversationUserId: t.ctx.operator.id,
    })
    .returning();
  const comments = Array.from({ length: 70 }, () => ({
    id: newId(),
    companyId: t.companyId,
    taskId: openedTask!.id,
    authorKind: "user" as const,
    authorId: t.ctx.operator.id,
    body: "x".repeat(2000),
  }));
  await t.ctx.db.insert(taskComments).values(comments);
  await stop(workProduct.id);
  const [r] = await receipts();
  const evidence = await lookbackEvidence(t.ctx.db, r!);
  const brief = JSON.stringify(evidence.facts);
  expect(brief.length).toBeLessThan(24000);
  expect(brief).toContain("more.");
  expect(brief).not.toContain("Private subject");
  expect(evidence.sourceRefs).not.toContain("task:" + privateTask!.id);
  expect(evidence.sourceRefs).toContain("comment:" + comments[69]!.id);
});
