import {
  agents,
  businessFunctions,
  newId,
  runEvents,
  deliverableTypes,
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
} from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { dispatchPendingLookbacks, lookbackEvidence } from "../../src/services/work-product-lookbacks";
import { createCompany, createTeam, createBusinessFunction, hireAgent, boundAgent, startRun } from "../support/fixtures";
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
      terminalOutcome: "completed",
      leadTaskId: null,
      stages: expect.arrayContaining([expect.objectContaining({ id: stages.get("opened") })]),
    },
  ]);
});

it("captures delivery and leaves disabled products out", async () => {
  await t.stagesFor(t.articleTypeId, "publication", [{ key: "draft" }, { key: "published", isTerminal: true }], [["draft", "published"]]);
  await t.ctx.db.update(businessFunctions).set({ lookbacksEnabled: false }).where(eq(businessFunctions.id, t.functionId));
  const disabled = await t.anArticle("Disabled", null);
  await t.moveTo(disabled.workProduct.id, "published");
  expect(await receipts()).toEqual([]);
  await enable();
  const enabled = await t.anArticle("Enabled", null);
  await t.moveTo(enabled.workProduct.id, "published");
  expect(await receipts()).toMatchObject([{ terminalOutcome: "handed_over", workProductId: enabled.workProduct.id }]);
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

it("recovers the delegated review, its failed write, the workaround and the assignment that copied it", async () => {
  await enable();
  const stages = await t.articleStages();
  const { openedTask, workProduct } = await t.anArticle("Honey");
  const task = { assigneeKind: "agent" as const, assigneeId: t.editor.id, companyId: t.companyId, businessFunctionId: t.functionId };
  const [review, unrelated, privateTask] = await t.ctx.db.insert(tasks).values([
    { ...task, id: newId(), identifier: "REV-1", title: "Independent review", parentTaskId: openedTask!.id,
      description: "Check the script independently and return the verdict to the editor." },
    { ...task, id: newId(), identifier: "REV-2", title: "Other assignment" },
    { ...task, id: newId(), identifier: "REV-3", title: "Private correspondence", parentTaskId: openedTask!.id,
      conversationAgentId: t.editor.id, conversationUserId: t.ctx.operator.id },
  ]).returning();
  async function writeAttempts(taskId: string) {
    const run = await startRun(t.ctx, t.companyId, t.editor.id, taskId);
    const event = { companyId: t.companyId, runId: run.id };
    const failureId = newId();
    await t.ctx.db.insert(runEvents).values([
      { ...event, id: newId(), seq: 30, kind: "tool_use", data: { server: "flywheel", tool: "flywheel_write_deliverable", id: "draft" } },
      { ...event, id: failureId, seq: 31, kind: "tool_result", data: { id: "draft", isError: true, content: "Sensitive raw output" } },
      { ...event, id: newId(), seq: 32, kind: "tool_use", data: { tool: "mcp__flywheel__flywheel_upsert_document", id: "guide",
        input: { ownerKind: "pipeline", body: "Sensitive arguments" } } },
      { ...event, id: newId(), seq: 33, kind: "tool_result", data: { id: "guide", isError: false } },
    ]);
    return { id: run.id, failureId };
  }
  const reviewRun = await writeAttempts(review!.id);
  const unrelatedRun = await writeAttempts(unrelated!.id);
  const privateRun = await writeAttempts(privateTask!.id);
  const genericFailure = newId();
  const otherToolFailure = newId();
  const event = { companyId: t.companyId, runId: reviewRun.id };
  const outcomes = Array.from({ length: 22 }, (_, n) => {
    const id = "read-" + n;
    return [
      { ...event, id: newId(), seq: 40 + n * 2, kind: "tool_use" as const, data: { server: "flywheel", tool: "flywheel_get_document", id } },
      { ...event, id: newId(), seq: 41 + n * 2, kind: "tool_result" as const, data: { id, isError: false } },
    ];
  }).flat();
  await t.ctx.db.insert(runEvents).values([
    { ...event, id: newId(), seq: 34, kind: "tool_use", data: { server: "flywheel", tool: "flywheel_hand_over", id: "handoff" } },
    { ...event, id: genericFailure, seq: 35, kind: "tool_result", data: { id: "handoff", isError: true } },
    { ...event, id: newId(), seq: 36, kind: "tool_use", data: { server: "Sensitive external server", tool: "flywheel_hand_over", id: "external" } },
    { ...event, id: otherToolFailure, seq: 37, kind: "tool_result", data: { id: "external", isError: true } },
    ...outcomes,
    { ...event, id: newId(), seq: 90, kind: "tool_use", data: { server: "flywheel", tool: "flywheel_hand_over", id: "retry" } },
    { ...event, id: newId(), seq: 91, kind: "tool_result", data: { id: "retry", isError: false } },
  ]);
  const [type] = await t.ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.id, t.articleTypeId));
  const saved = await t.ctx.db.transaction(tx => t.ctx.services.documents.upsertWithin(tx, t.companyId, {
    ownerKind: "pipeline", ownerId: type!.pipelineId!, key: "review-notes", title: "Review notes", body: "Draft 4 needs a source for line 7.",
  }, { kind: "agent", id: t.editor.id, runId: reviewRun.id }, { taskId: review!.id }));
  const later = await t.aWrittenTask(workProduct.id, stages.get("review")!, t.writer.id);
  await t.ctx.db.update(tasks).set({ description: "Copy the prior review: append the next verdict to Review notes." }).where(eq(tasks.id, later.id));
  await stop(workProduct.id);
  await dispatchPendingLookbacks(t.ctx.db, t.ctx.services.tasks, t.ctx.services.skills);
  const [receipt] = await receipts();
  const leadRun = await startRun(t.ctx, t.companyId, t.writer.id, receipt!.leadTaskId!);
  const agent = t.writer as { id: string; apiKey: { token: string } };
  const read = (ref: string) => t.ctx.request("GET", "/api/v1/agents/me/lookback/source?sourceRef=" + ref, undefined, boundAgent(agent.apiKey.token, leadRun.id));
  const [assignment] = await t.ctx.db.select().from(tasks).where(eq(tasks.id, receipt!.leadTaskId!));
  expect(assignment?.description).toContain("failure:" + reviewRun.failureId);
  const index = (await (await read("work_product:" + workProduct.id)).json()).content.sourceRefs;
  for (const ref of ["task:" + review!.id, "failure:" + reviewRun.failureId, "revision:" + saved.row.currentRevisionId, "task:" + later.id]) {
    expect(index).toContain(ref);
  }
  async function failureHistory(id: string) {
    const response = await read("failure:" + id);
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    return body.content;
  }
  const history = await failureHistory(reviewRun.failureId);
  expect(history.attempts.slice(0, 2)).toMatchObject([
    { taskId: review!.id, seq: 31, tool: "write_deliverable", failed: true },
    { taskId: review!.id, seq: 33, tool: "upsert_document", failed: false, ownerKind: "pipeline" },
  ]);
  expect(JSON.stringify(history)).not.toContain("Sensitive");
  const handoff = await failureHistory(genericFailure);
  expect(handoff.truncated).toBe(true);
  expect(handoff.attempts).toHaveLength(23);
  expect(handoff.attempts[1]).toMatchObject({ seq: 35, tool: "hand_over", failed: true });
  expect(handoff.attempts.at(-1)).toMatchObject({ seq: 91, tool: "hand_over", failed: false });
  expect(index).not.toContain("failure:" + otherToolFailure);
  expect((await read("failure:" + otherToolFailure)).status).toBe(404);
  expect((await (await read("task:" + review!.id)).json()).content.description).toContain("independently");
  expect((await (await read("revision:" + saved.row.currentRevisionId)).json()).content.body).toContain("Draft 4");
  expect((await (await read("task:" + later.id)).json()).content.description).toContain("Copy the prior review");
  for (const ref of ["task:" + unrelated!.id, "failure:" + unrelatedRun.failureId, "task:" + privateTask!.id, "failure:" + privateRun.failureId]) {
    expect(index).not.toContain(ref);
    expect((await read(ref)).status).toBe(404);
  }
});
