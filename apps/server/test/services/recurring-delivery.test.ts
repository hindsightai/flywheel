import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { deliverableTypes, newId, pipelineStages, routineTriggers, tasks, workProductLookbacks, workProducts } from "@hindsightai/db";
import { manualPublicationEvidence, MeasureDefine, ReadingRecord, SolutionInstantiated } from "@hindsightai/shared";
import { createTestContext } from "../support/harness";
import { aWorkProduct, boundAgent, createCompany, finishRun, startRun } from "../support/fixtures";
import { dispatchPendingLookbacks } from "../../src/services/work-product-lookbacks";
import { deliverableTypesOfTeam, functionOfTask, workProductOfTask } from "../../src/repos/function-of-task";
import { wouldSendOut } from "../../src/services/stage-graph";
import { installEvidencePolicy } from "../../src/services/work-evidence";
import { executionForTask } from "../../src/services/assignment-delivery";
import { readDashboardLifecycle } from "../../src/services/function-dashboard";

it.each([
  ["start-from-nothing", "Stock reconciliation", "Include returns.", "The warehouse found two omissions."],
  ["write-and-send-the-newsletter", "Staff briefing", "Include due dates.", "Two readers missed a deadline."],
])("%s delivers, learns and produces a second result on schedule", async (entry, name, direction, finding) => {
  const lab = await createTestContext({}, { runtime: "manual" });
  try {
    const { id } = await createCompany(lab);
    const user = { kind: "user" as const, id: lab.operator.id };
    const install = await lab.request("POST", `/api/v1/companies/${id}/solutions/${entry}/instantiate`, {
      name, want: "Prepare an internal report each week.",
    });
    expect(install.status, await install.clone().text()).toBe(201);
    const made = SolutionInstantiated.parse(await install.json());
    expect(made.agentIds).toHaveLength(1);
    expect(made.taskIds).toHaveLength(1);
    const fn = made.businessFunctionId, agentId = made.agentIds[0]!, taskId = made.taskIds[0]!;
    const actor = { kind: "agent" as const, id: agentId };
    const key = await lab.services.keys.issueForAgent(id, agentId, "test", "standing");
    const api = async (run: string, path: string, body: object, method = "POST") => {
      const res = await lab.request(method, "/api/v1/agents/me/" + path, body, boundAgent(key.token, run));
      expect(res.ok, path + " " + await res.clone().text()).toBe(true);
      return res.json();
    };
    const delivery = (run: string, body: object) => api(run, "assignment-delivery", body);
    const complete = (task: string) => lab.db.transaction(tx => lab.services.tasks.doneWithin(tx, id, task, "Ready", actor));
    const owner = await startRun(lab, id, agentId, taskId);
    const first = await delivery(owner.id, {
      action: "save_work_product", operationId: newId(), baseRevisionId: null, key: "report", title: name,
      body: "First weekly report", note: "Initial version",
      initialSpec: { version: 1, responsibility: {kind:"bounded" as const}, recipient: "Operations", intendedUse: "Weekly meeting", outcome: "Inform the team",
        outputs: [{ key: "report", title: name, purpose: "Weekly update", completionCriteria: ["Readable"] }] },
    });
    expect((await readDashboardLifecycle(lab.db, id, fn)).delivery?.outputs[0]?.workProductId).toBe(first.workProductId);
    await delivery(owner.id, { action: "request_delivery_review" });
    await finishRun(lab, owner.id);
    const reviewer = await startRun(lab, id, agentId, taskId);
    await delivery(reviewer.id, { action: "read_delivery", key: "report" });
    await delivery(reviewer.id, { action: "record_delivery_review", reviewedKind:"bounded", decision: "accept", requirements: ["outputs"], assessment: "Checked report." });
    await complete(taskId);
    await finishRun(lab, reviewer.id);

    // The first result has a measured outcome and a traceable lookback.
    const measure = await lab.services.facts.define(id, fn, MeasureDefine.parse({
      key: "omissions", name: "Omissions", source: "agent", from: "Operations review",
    }));
    await lab.services.facts.recordReading(id, ReadingRecord.parse({
      measureKey: measure.key, value: 2, workProductId: first.workProductId, readAt: new Date().toISOString(),
    }), actor);
    expect(await lab.services.facts.listFacts(id, measure.id)).toMatchObject([{ workProductId: first.workProductId, value: 2 }]);

    await dispatchPendingLookbacks(lab.db, lab.services.tasks, lab.services.skills);
    const [receipt] = await lab.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.workProductId, first.workProductId));
    expect(await executionForTask(lab.db, id, receipt!.leadTaskId!)).toEqual({ kind: "lookback", skillMode: "lookback", workProductId: first.workProductId, generation: receipt!.generation });
    const review = await startRun(lab, id, agentId, receipt!.leadTaskId!);
    await api(review.id, "lookback/complete", { disposition: "finding", findings: [
      { report: finding, sourceRefs: ["task:" + taskId], stageIds: [] },
    ] });
    await finishRun(lab, review.id);
    await lab.services.workMemoryDelivery.deliverPending();

    // The lead adopts an Inbox reply as a durable change to the team method.
    const message = await lab.services.mail.reply(id, user.id, made.introductionTaskId!, { body: direction, deliveryKey: newId() });
    await lab.services.feedbackRouter.idle();
    expect(await executionForTask(lab.db, id, made.introductionTaskId!)).toEqual({ kind: "standard", skillMode: "standard" });
    const turn = await startRun(lab, id, agentId, made.introductionTaskId!);
    const doc = await api(turn.id, "documents", { ownerKind: "pipeline", ownerId: made.pipelineId, key: "method", baseRevisionId: null,
      title: "Report method", body: direction, summary: "Adopt feedback" });
    await api(turn.id, "feedback-decisions", {
      sourceId: "comment:" + message.id, expectedRevision: 0, changes: [{
        entryId: newId(), scope: "ongoing", stageIds: [], decidedBy: "boss", decisionQuote: direction, change: direction,
        reason: "Requested for future reports", effect: { kind: "revision", id: doc.currentRevision.id },
      }],
    });
    expect(await lab.services.feedbackDecisions.deliverPending()).toBe(1);
    await finishRun(lab, turn.id);

    // Advancing the scheduler twice across one boundary must produce exactly one new task.
    const response = await lab.request("POST", "/api/v1/companies/" + id + "/routines", {
      name, taskTitle: "Weekly update", instructions: "Prepare the next report.", businessFunctionId: fn, agentId,
      trigger: { kind: "schedule", schedule: { kind: "interval", everyMinutes: 7 * 24 * 60 } },
    });
    expect(response.ok, await response.clone().text()).toBe(true);
    const routine = await response.json();
    const [trigger] = await lab.db.select().from(routineTriggers).where(eq(routineTriggers.routineId, routine.id));
    const due = new Date(trigger!.nextDueAt!.getTime() + 1);
    await lab.services.routines.sweep(due);
    await lab.services.routines.sweep(due);
    const runs = await lab.services.routines.runs(id, { routineId: routine.id });
    expect(runs).toMatchObject([{ outcome: "materialised", trigger: "schedule" }]);
    const scheduledId = runs[0]!.taskId!;
    expect((await functionOfTask(lab.db, id, scheduledId))?.deliverables).toContainEqual(expect.objectContaining({ label: "Result", sendsOut: false }));
    lab.fakeAdapter.behave({ sleepMs: 60000, noComment: true });
    await lab.runtime.tick();
    const scheduledCall = () => lab.fakeAdapter.calls.find(call => call.env.FLYWHEEL_TASK_ID === scheduledId);
    await expect.poll(scheduledCall, { timeout: 5000 }).toBeDefined();
    const next = scheduledCall()!;
    expect(next.env.FLYWHEEL_DELIVERY_RUN).toBeUndefined();
    expect(next.systemPrompt).not.toMatch(/First call read_delivery|Identify all requirements independently/);
    expect(next.prompt).toContain(direction);
    expect(next.prompt).not.toMatch(/Type: "Result".*It goes out/);
    const types = await deliverableTypesOfTeam(lab.db, id, agentId);
    expect(types.find(type => type.completedBy === "internal_assignment")?.sendsOut).toBe(false);
    const earlier = await api(next.runId, "similar-work", { description: "Weekly report" });
    expect(earlier.matches).toMatchObject([{ workProductId: first.workProductId }]);
    const evidence = await lab.request("GET", "/api/v1/agents/me/similar-work/" + first.workProductId, undefined, boundAgent(key.token, next.runId));
    expect(evidence.ok).toBe(true);
    const history = (await evidence.json()).content;
    expect(history).toContain(finding);

    // Optional offline replay input. Never export a run environment, API key or real user data.
    const capture = process.env.FLYWHEEL_RECURRING_EVAL_DIR;
    if (capture) {
      const fixture = JSON.stringify({ system: next.systemPrompt, prompt: next.prompt, history });
      expect(fixture).not.toContain(key.token);
      expect(fixture).not.toContain(next.env.FLYWHEEL_API_KEY!);
      await writeFile(join(capture, entry + ".json"), fixture, { mode: 0o600 });
    }

    // Script the agent's output. The test covers persistence and delivery, not model judgment.
    const firstResult = await lab.services.workProducts.get(id, first.workProductId);
    const second = await api(next.runId, "work-products", { functionId: fn, typeId: firstResult.type.id,
      title: "Second report", fields: {}, task: { title: "Write next report", description: "Use last week's feedback." } });
    await complete(scheduledId);
    await lab.fakeAdapter.releaseAll();
    await lab.runtime.drain();
    const [draft] = await lab.db.select().from(tasks).where(and(eq(tasks.workProductId, second.id), eq(tasks.assigneeId, agentId)));
    const writer = await startRun(lab, id, agentId, draft!.id);
    await expect(complete(draft!.id)).rejects.toThrow(/save the result/i);
    const saved = await api(writer.id, "deliverable", { workProductId: second.id, title: "Second report", body: "Updated weekly report\n" + direction,
      note: "Updated", baseRevisionId: null, operationId: newId() }, "PUT");
    await complete(draft!.id);
    await finishRun(lab, writer.id);
    const stored = await lab.services.workProducts.get(id, second.id);
    expect(stored.deliverable?.body).toContain(direction);
    expect(stored.deliverable?.revisions[0]?.id).toBe(saved.currentRevisionId);
    const library = await lab.services.workProducts.list(id, { library: true, limit: 10 });
    expect(library.items.map(item => item.id).sort()).toEqual([first.workProductId, second.id].sort());
    const products = await lab.db.select().from(workProducts).where(eq(workProducts.companyId, id));
    expect(products).toHaveLength(2);
    for (const product of products) {
      expect(product.sentOutAt).toBeNull();
      expect(product.deliveryAuthorization).toBeNull();
      expect(product.approvedRevisionId).toBe(product.id === second.id ? saved.currentRevisionId : first.revisionId);
    }
    await dispatchPendingLookbacks(lab.db, lab.services.tasks, lab.services.skills);
    const receipts = await lab.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.companyId, id));
    expect(receipts.map(row => row.workProductId).sort()).toEqual([first.workProductId, second.id].sort());
  } finally { await lab.close(); }
}, 60_000);

it("keeps a publication policy on the destination stage effective before the result enters it", async () => {
  const lab = await createTestContext();
  try {
    const { id: companyId } = await createCompany(lab);
    const { businessFunctionId } = await lab.services.solutions.instantiate(companyId, "start-from-nothing",
      { name: "Bulletins", want: "Write a bulletin.", variables: {} }, { kind: "user", id: lab.operator.id });
    const [type] = await lab.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, businessFunctionId));
    const [terminal] = await lab.db.select().from(pipelineStages).where(and(
      eq(pipelineStages.pipelineId, type!.pipelineId!), eq(pipelineStages.isTerminal, true)));
    const { task, workProduct } = await aWorkProduct(lab, companyId,
      { functionId: businessFunctionId, typeId: type!.id, title: "Bulletin", fields: {} });
    expect(workProduct.finalPolicyId).toBeNull();
    const context = () => workProductOfTask(lab.db, companyId, task!.id);
    expect(await wouldSendOut(lab.db, task!)).toBe(false);
    expect(await context()).toMatchObject({ sendsOut: false, done: { kind: "closes" } });
    await lab.db.transaction(tx => installEvidencePolicy(tx, { companyId, businessFunctionId, typeId: type!.id,
      stageId: terminal!.id, key: "publication", expectedVersion: 0, definition: manualPublicationEvidence,
      reason: "The owner publishes this version." }));
    expect(await wouldSendOut(lab.db, task!)).toBe(true);
    expect(await context()).toMatchObject({ sendsOut: true, done: { kind: "sends_out" } });
  } finally { await lab.close(); }
});
