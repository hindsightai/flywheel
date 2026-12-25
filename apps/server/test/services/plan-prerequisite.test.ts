import { and, eq, sql } from "drizzle-orm";
import { agents, agentApiKeys, agentWakeupRequests, taskInteractions, functionPathSteps, newId, runs, tasks } from "@hindsightai/db";
import { type ConversationList, MeasureDefine, WATCH_COMPETITORS } from "@hindsightai/shared";
import { generateAgentKey } from "../../src/auth/agent-keys";
import { boundAgent, createBusinessFunction, createCompany, createTask, createTeam, finishRun, hireAgent, startRun } from "../support/fixtures";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";
import { settleSetup } from "../support/setup-requests";

let ctx: TestContext;
let companyId: string;
// Legacy fixture for plan documents, roles and acceptance.
beforeAll(async () => { ctx = await createLegacyWorkflowContext(); });
beforeEach(async () => { await ctx.reset(); companyId = (await createCompany(ctx)).id; });
afterAll(() => ctx.close());
const boss = () => ({ kind: "user" as const, id: ctx.operator.id });

async function prepare(catalog: boolean, revise = false) {
  let functionId: string;
  if (catalog) {
    const made = await ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, {
      name: "Battlecards", variables: {}, harness: { kind: "fake", model: null },
    }, boss());
    functionId = made.businessFunctionId;
    await settleSetup(ctx, companyId, functionId);
  } else {
    const lead = await hireAgent(ctx, companyId, { role: "pm", name: "Claims lead" });
    const team = await createTeam(ctx, companyId, { name: "Claims", slug: "claims", leadAgentId: lead.id, agentIds: [lead.id] });
    functionId = (await createBusinessFunction(ctx, companyId, {
      name: "Member claims", slug: "member-claims", teamId: team.id,
      kickoffPath: [{ key: "write-claims-plan", kind: "plan", goal: "Write the plan", enough: "Agreed", after: [] }],
    })).id;
  }
  const [step] = await ctx.db.select().from(functionPathSteps).where(eq(functionPathSteps.businessFunctionId, functionId));
  const taskId = step!.taskId!;
  const [plan] = await ctx.db.select().from(tasks).where(eq(tasks.id, taskId));
  const leadId = plan!.assigneeId!;
  // The original assignment has run and stopped while the proposal was being revised on another task.
  await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, taskId));
  const planRun = await startRun(ctx, companyId, leadId, taskId);
  await finishRun(ctx, planRun.id, { outcome: "advanced" });
  await ctx.db.update(tasks).set({ status: "in_progress" }).where(eq(tasks.id, taskId));
  const feedback = await createTask(ctx, companyId, { title: "Revise the goal", businessFunctionId: functionId, assignee: { kind: "agent", id: leadId } });
  const feedbackRun = await startRun(ctx, companyId, leadId, feedback.id);
  const key = generateAgentKey();
  await ctx.db.insert(agentApiKeys).values({ id: newId(), companyId, agentId: leadId, name: "run", purpose: "run", keyPrefix: key.prefix, keyHash: key.hash, claims: ["*"] });
  const measure = await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "cases-resolved", name: "Cases resolved", source: "agent", from: "Case register" }));
  const proposal = await ctx.request("POST", "/api/v1/agents/me/north-star/changes", {
    businessFunctionId: functionId, statement: "Resolve more cases", body: null, measureKeys: [measure.key], reason: "The boss asked for broader coverage.",
  }, boundAgent(key.token, feedbackRun.id));
  expect(proposal.status, await proposal.clone().text()).toBe(202);
  await finishRun(ctx, feedbackRun.id);
  const { request } = await proposal.json();
  let actionableId = request.id;
  const mailbox = `/api/v1/companies/${companyId}/mailbox/conversations`;
  const list = async (): Promise<ConversationList> => (await ctx.request("GET", mailbox)).json();
  const threadId = (await list()).aliases![`question:${request.id}`];
  const url = mailbox + "/" + threadId;
  const detail = async () => (await ctx.request("GET", url)).json();
  async function expectOneGoalThread() {
    const visible = await list();
    const proposals = await ctx.db.select({ id: taskInteractions.id }).from(taskInteractions).where(and(
      eq(taskInteractions.companyId, companyId),
      sql`${taskInteractions.payload}->'effect'->>'kind' = 'change_north_star'`,
      sql`${taskInteractions.payload}->'effect'->>'businessFunctionId' = ${functionId}`,
    ));
    const threadIds = new Set(proposals.map(row => visible.aliases?.[`question:${row.id}`]));
    expect([...threadIds]).toEqual([threadId]);
    expect(visible.items.filter(row => threadIds.has(row.id)).map(row => row.id)).toEqual([threadId]);
  }
  if (revise) {
    const attemptId = (await detail()).currentAttemptId;
    const correction = { expectedAttemptId: attemptId, deliveryKey: newId(), body: "Include returning members." };
    const reply = () => ctx.request("POST", url + "/reply", correction);
    const [first, replay] = await Promise.all([reply(), reply()]);
    expect(first.status, await first.clone().text()).toBe(200);
    expect(await replay.json()).toEqual(await first.json());
    await ctx.services.feedbackRouter.idle();
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    try {
      const [owner] = await ctx.db.select({ runId: runs.id }).from(runs)
        .innerJoin(agentWakeupRequests, eq(agentWakeupRequests.id, runs.wakeId))
        .where(and(eq(runs.companyId, companyId), eq(runs.invocationSource, "question_answered"), eq(runs.status, "running"), sql`${agentWakeupRequests.payload} @> ${JSON.stringify({ requestThreadReplies: [{ threadId }] })}::jsonb`));
      const revised = await ctx.request("POST", "/api/v1/agents/me/north-star/changes", {
        businessFunctionId: functionId, statement: "Resolve more cases for returning members", body: null, measureKeys: [measure.key], reason: correction.body,
      }, boundAgent(key.token, owner!.runId));
      expect(revised.status, await revised.clone().text()).toBe(202);
      const current = await detail();
      expect(current.currentAttemptId).not.toBe(attemptId);
      expect(current.messages.at(-1).body).toContain("returning members");
      expect(current.needsAction).toBe(true);
      actionableId = (await revised.json()).request.id;
      await expectOneGoalThread();
    } finally {
      await ctx.fakeAdapter.releaseAll();
      await ctx.runtime.drain();
      ctx.fakeAdapter.behave({});
    }
  }
  const beforeApproval = new Set((await ctx.db.select({ id: runs.id }).from(runs)).map(row => row.id));
  async function approve() {
    const attemptId = (await detail()).currentAttemptId;
    const decision = { action: "approve", attemptId, deliveryKey: newId() };
    const approved = await ctx.request("POST", url + "/act", decision);
    expect(approved.status, await approved.clone().text()).toBe(200);
    expect((await detail()).needsAction).toBe(false);
    await expectOneGoalThread();
    const source = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, actionableId));
    expect(source[0]?.status).toBe("accepted");
  }
  return {
    taskId, leadId,
    closeFeedback: () => ctx.services.tasks.patch(companyId, feedback.id, { status: "done", resolution: "Proposal delivered." }, boss()),
    approve,
    planWakes: () => ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, taskId)),
    newRuns: () => ctx.db.select().from(runs).where(and(eq(runs.companyId, companyId), eq(runs.scope, "task"))).then(rows => rows.filter(r => !beforeApproval.has(r.id) && r.wakeId)),
  };
}

it.each([true, false])("resumes the dependent plan once when the feedback task closes during approval (catalog=%s)", async catalog => {
  const setup = await prepare(catalog, true);
  await Promise.all([setup.closeFeedback(), setup.approve()]);
  expect(await setup.planWakes()).toHaveLength(1);
  await Promise.all([ctx.runtime.supervisor.sweep(), ctx.runtime.supervisor.sweep()]);
  await ctx.runtime.tick();
  await ctx.runtime.drain();
  expect((await setup.newRuns()).map(row => row.taskId)).toEqual([setup.taskId]);
  const receipts = await setup.planWakes();
  await ctx.runtime.supervisor.sweep();
  expect(await setup.planWakes()).toEqual(receipts);
});

it("recovers the missing delivery once after a human hold is cleared", async () => {
  const setup = await prepare(false);
  await setup.closeFeedback();
  await setup.approve();
  // Simulate data left by an interrupted or older handoff.
  await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, setup.taskId));
  await ctx.db.update(tasks).set({ blockedReasonCode: "question_pending" }).where(eq(tasks.id, setup.taskId));
  await ctx.runtime.supervisor.sweep();
  expect(await setup.planWakes()).toHaveLength(0);
  await ctx.db.update(tasks).set({ blockedReasonCode: null }).where(eq(tasks.id, setup.taskId));
  await Promise.all([ctx.runtime.supervisor.sweep(), ctx.runtime.supervisor.sweep()]);
  await ctx.runtime.tick();
  await ctx.runtime.drain();
  expect((await setup.newRuns()).map(row => row.taskId)).toEqual([setup.taskId]);
});

it("leaves closed dependent work closed when approval races completion", async () => {
  const setup = await prepare(false);
  await setup.closeFeedback();
  await Promise.all([setup.approve(), ctx.services.tasks.patch(companyId, setup.taskId, { status: "done", resolution: "Already complete." }, boss())]);
  await ctx.runtime.supervisor.sweep();
  await ctx.runtime.tick();
  expect(await setup.newRuns()).toHaveLength(0);
  const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, setup.taskId));
  expect(task!.status).toBe("done");
});

it("honors a human hold that arrives between enqueue and admission", async () => {
  const setup = await prepare(false);
  await setup.closeFeedback();
  await setup.approve();
  await ctx.db.update(tasks).set({ blockedReasonCode: "approval_pending" }).where(eq(tasks.id, setup.taskId));
  await ctx.runtime.tick();
  expect(await setup.newRuns()).toHaveLength(0);
  await ctx.db.update(tasks).set({ blockedReasonCode: null }).where(eq(tasks.id, setup.taskId));
  await ctx.runtime.supervisor.sweep();
  await ctx.runtime.tick();
  await ctx.runtime.drain();
  expect((await setup.newRuns()).map(row => row.taskId)).toEqual([setup.taskId]);
});

it("promotes the deferred handoff after a crash between run completion and wake promotion", async () => {
  const setup = await prepare(false);
  const active = await startRun(ctx, companyId, setup.leadId, setup.taskId);
  await setup.closeFeedback();
  await setup.approve();
  expect(await setup.planWakes()).toMatchObject([{ status: "deferred" }]);
  await finishRun(ctx, active.id);
  await Promise.all([ctx.runtime.supervisor.sweep(), ctx.runtime.supervisor.sweep()]);
  await ctx.runtime.tick();
  await ctx.runtime.drain();
  expect((await setup.newRuns()).map(row => row.taskId)).toEqual([setup.taskId]);
});

it("keeps a coalesced comment and plan continuation together through a later human hold", async () => {
  const setup = await prepare(false);
  await setup.closeFeedback();
  await setup.approve();
  await ctx.runtime.wakes.enqueue(null, { companyId, agentId: setup.leadId, taskId: setup.taskId, reason: "commented", detail: "additional context", requestedBy: boss() });
  await ctx.db.update(tasks).set({ blockedReasonCode: "confirmation_pending" }).where(eq(tasks.id, setup.taskId));
  await ctx.runtime.tick();
  expect(await setup.newRuns()).toHaveLength(0);
  await ctx.db.update(tasks).set({ blockedReasonCode: null }).where(eq(tasks.id, setup.taskId));
  await ctx.runtime.tick(new Date(Date.now() + 60_000));
  await ctx.runtime.drain();
  expect((await setup.newRuns()).map(row => row.taskId)).toEqual([setup.taskId]);
});

it("admits the continuation when the scheduler's parked slot becomes available", async () => {
  const setup = await prepare(false);
  await setup.closeFeedback();
  await setup.approve();
  await ctx.db.update(agents).set({ heartbeat: sql`jsonb_set(${agents.heartbeat}, '{maxConcurrentRuns}', '1')` }).where(eq(agents.id, setup.leadId));
  const busy = await startRun(ctx, companyId, setup.leadId, null);
  await ctx.runtime.tick();
  expect(await setup.planWakes()).toMatchObject([{ status: "pending", refusedCode: "slot_full" }]);
  await finishRun(ctx, busy.id);
  // The Inbox acknowledgement can take the first slot. Drain it before the next admission pass.
  await ctx.runtime.tick();
  await ctx.runtime.drain();
  if (!(await setup.newRuns()).length) {
    await ctx.runtime.tick();
    await ctx.runtime.drain();
  }
  expect((await setup.newRuns()).map(row => row.taskId)).toEqual([setup.taskId]);
});

it("continues a legacy plan whose setup predates recorded path steps", async () => {
  const setup = await prepare(false);
  await ctx.db.delete(functionPathSteps).where(eq(functionPathSteps.taskId, setup.taskId));
  const [plan] = await ctx.db.select().from(tasks).where(eq(tasks.id, setup.taskId));
  const common = { companyId, businessFunctionId: plan!.businessFunctionId, title: plan!.title, assigneeKind: "agent" as const, assigneeId: setup.leadId };
  const unrelated = newId();
  await ctx.db.insert(tasks).values([
    { ...common, id: unrelated, identifier: "USER-PLAN", createdByKind: "user", createdById: ctx.operator.id },
    { ...common, id: newId(), identifier: "SUB-PLAN", createdByKind: "system", createdById: plan!.createdById, parentTaskId: unrelated },
  ]);
  await setup.closeFeedback();
  await setup.approve();
  await ctx.runtime.tick();
  await ctx.runtime.drain();
  expect((await setup.newRuns()).map(row => row.taskId)).toEqual([setup.taskId]);
});
