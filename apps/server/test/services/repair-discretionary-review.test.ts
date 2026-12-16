import { eq } from "drizzle-orm";
import { agentWakeupRequests, deliverableTypes, newId, requestReviewObligations, requestThreadAttempts, requestThreadMessages, requestThreads, requestThreadSources, runs, taskInteractions, tasks, workProducts } from "@hindsight-os/db";
import { createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun, writeTestDeliverable } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { repairDiscretionaryReview } from "../../src/services/repair-discretionary-review";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext({}, { databaseSuffix: "repair_discretionary_review" }); });
afterAll(() => ctx.close());

it("refuses an unrecognized pair of decisions even when apply was requested", async () => {
  const company = await createCompany(ctx);
  await expect(repairDiscretionaryReview(ctx.db, { companyId: company.id, obsoleteAttempt: newId(),
    retainedAttempt: newId(), ownerMessage: newId() }, true)).rejects.toThrow(/attempt/i);
});

it("repairs a historical purchasing note once and preserves the separate order review", async () => {
  const { id: companyId } = await createCompany(ctx, { slug: "purchasing", name: "Purchasing" });
  const team = await createTeam(ctx, companyId);
  const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Procurement", slug: "procurement" });
  const agent = await hireAgent(ctx, companyId, { teamId: team.id, name: "Buyer", role: "general" });
  const task = await createTask(ctx, companyId, { title: "Choose suppliers" });
  const retainedTask = await createTask(ctx, companyId, { title: "Review order" });
  const typeId = newId(), product = newId();
  await ctx.db.insert(deliverableTypes).values({ id: typeId, companyId, businessFunctionId: fn.id, key: "order", label: "Order", fields: [] });
  await ctx.db.insert(workProducts).values({ id: product, typeId, companyId, businessFunctionId: fn.id, title: "Order", source: "person" });
  const threadId = newId(), keepThread = newId(), obsoleteAttempt = newId(), retainedAttempt = newId(), ownerMessage = newId();
  const previousAttempt = newId(), previousSource = newId(), obsoleteSource = newId(), retainedSource = newId();
  const priorOpening = newId(), noteOpening = newId(), keepOpening = newId();
  const sender = { kind: "agent" as const, id: agent.id, role: "Buyer", team: "Purchasing" };
  const reviewedDocument = { documentId: newId(), revisionId: newId(), revisionNumber: 1, title: "Explanation" };
  const subject = { kind: "document", documentType: "sourcing brief", title: "Scope", body: "Choose suppliers", previousBody: null };
  const decision = { decisionScope: "direction", decisionKey: "supplier-choice", subject, title: "Scope" };
  const material = await writeTestDeliverable(ctx, companyId, product);
  const review = { workProductId: product, revisionId: material.currentRevision.id, revisionNumber: 1, mediaArtifactId: null, assetId: null, previewUrl: null, effectKind: "complete_task" as const };
  const run = await startRun(ctx, companyId, agent.id, null);
  await ctx.db.transaction(async tx => {
    const wakeId = newId();
    await tx.insert(agentWakeupRequests).values({ id: wakeId, companyId, agentId: agent.id, reason: "question_answered", idempotencyKey: newId(),
      payload: { requestThreadReplies: [{ threadId, attemptId: previousAttempt, messageId: ownerMessage }] } });
    await tx.update(runs).set({ wakeId }).where(eq(runs.id, run.id));
    await tx.update(tasks).set({ status: "done", businessFunctionId: fn.id }).where(eq(tasks.id, task.id));
    await tx.update(tasks).set({ businessFunctionId: fn.id, workProductId: product }).where(eq(tasks.id, retainedTask.id));
    for (const [id, sourceTaskId] of [[threadId, task.id], [keepThread, retainedTask.id]] as const)
      await tx.insert(requestThreads).values({ id, companyId, teamId: team.id, ownerAgentId: agent.id, sourceTaskId, subject: "Purchasing", readCapability: "company:read" });
    for (const [id, thread, interaction] of [[priorOpening, threadId, previousSource], [noteOpening, threadId, obsoleteSource], [keepOpening, keepThread, retainedSource]] as const) {
      await tx.insert(requestThreadMessages).values({ id, companyId, threadId: thread, sender, body: "Request", deliveryKey: newId() });
      await tx.insert(requestThreadSources).values({ companyId, threadId: thread, sourceKind: "interaction", sourceId: interaction });
    }
    await tx.insert(requestThreadMessages).values({ id: ownerMessage, companyId, threadId, body: "Proceed with the order review.", deliveryKey: newId(),
      sender: { kind: "user", id: ctx.operator.id, role: "owner", team: null } });
    await tx.insert(taskInteractions).values([
      { id: previousSource, companyId, taskId: task.id, kind: "approve", status: "answered", title: "Scope", requestedByAgentId: agent.id, payload: decision },
      { id: obsoleteSource, companyId, taskId: task.id, kind: "approve", title: "Explanation", requestedByAgentId: agent.id, sourceRunId: run.id,
        payload: { ...decision, subject: { ...subject, documentType: "note", documentId: reviewedDocument.documentId }, reviewedDocument } },
      { id: retainedSource, companyId, taskId: retainedTask.id, kind: "approve", title: "Order", payload: { revisionId: review.revisionId } },
    ]);
    await tx.insert(requestThreadAttempts).values([
      { id: previousAttempt, threadId, messageId: priorOpening, sourceKind: "interaction", sourceId: previousSource, actions: [], status: "answered" },
      { id: obsoleteAttempt, threadId, messageId: noteOpening, sourceKind: "interaction", sourceId: obsoleteSource, actions: [], reviewedDocument },
      { id: retainedAttempt, threadId: keepThread, messageId: keepOpening, sourceKind: "interaction", sourceId: retainedSource, actions: [], review },
    ]);
    await tx.insert(requestReviewObligations).values({ companyId, threadId: keepThread, workProductId: product,
      interactionId: retainedSource, revisionId: review.revisionId, effectKind: review.effectKind, activeGate: "order-review", status: "ready" });
  });
  const scope = { companyId, obsoleteAttempt, retainedAttempt, ownerMessage };
  await expect(repairDiscretionaryReview(ctx.db, { ...scope, ownerMessage: newId() }, true)).rejects.toThrow(/owner/);
  await ctx.db.update(workProducts).set({ closedAt: new Date() }).where(eq(workProducts.id, product));
  await expect(repairDiscretionaryReview(ctx.db, scope, true)).rejects.toThrow(/retained review/i);
  await ctx.db.update(workProducts).set({ closedAt: null }).where(eq(workProducts.id, product));
  expect(await repairDiscretionaryReview(ctx.db, scope, false)).toBe("would_withdraw");
  expect(await repairDiscretionaryReview(ctx.db, scope, true)).toBe("withdrawn");
  expect(await repairDiscretionaryReview(ctx.db, scope, true)).toBe("already_withdrawn");
  expect((await ctx.db.query.requestThreadAttempts.findFirst({ where: eq(requestThreadAttempts.id, retainedAttempt) }))?.status).toBe("open");
});
