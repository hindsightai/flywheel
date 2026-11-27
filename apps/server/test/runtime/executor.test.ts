import { and, eq } from "drizzle-orm";
import { agentApiKeys, agentWakeupRequests, agents, businessFunctions, deliverableTypes, documents, experiments, goals, hypotheses, memoryPages, newId, northStars, pipelineStages, routineRuns, routines, rules as ruleRows, runs as runRows, taskActivity, tasks, teams } from "@hindsight-os/db";
import { MeasureDefine, RoutineCreate, TaskCreate, findSolution, isNeedsYou } from "@hindsight-os/shared";
import { aGrantedCatalog, aWorkProduct, asAgent, boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTask, createTeam, finishRun, hireAgent, stagesForType, startRun, wakesFor } from "../support/fixtures";
import { openThePlan } from "../support/open-the-plan";
import { answerSetupRequest, setupRequestsOf } from "../support/setup-requests";
import { createTestContext, type TestContext } from "../support/harness";
import { MAX_CARRY_ONS, SESSION_MAX_CONTEXT_TOKENS } from "../../src/runtime/executor";
import { sectionNamed } from "./prompt/base";

// A test waits up to 5 s for a retain that runs after the commit. The test timeout must be longer than that wait.
vi.setConfig({ testTimeout: 15_000 });

let ctx: TestContext;
let companyId: string;
let agentId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } })).id;
});
afterAll(() => ctx.close());

const me = () => ({ kind: "agent" as const, id: agentId });
/**
 * Part 9, Task 9.4: an installed YouTube team, opened. The person answers setup with these words and accepts the
 * plan. The lead hires the roles. Then the Editor has one task of the function.
 */
async function anOpenedTeam(words: string) {
  const actor = { kind: "user" as const, id: ctx.operator.id };
  const made = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Example channel", variables: {}, harness: { kind: "fake", model: null } }, actor);
  await openThePlan(ctx, companyId, made, "run-a-youtube-channel", words);
  const [editor] = await ctx.db.select().from(agents).where(and(eq(agents.teamId, made.teamId), eq(agents.solutionRoleKey, "editor")));
  const begun = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Script the next video", businessFunctionId: made.businessFunctionId, assignee: { kind: "agent", id: editor!.id } }), actor);
  return { made, begun };
}

const run = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};
const latestRun = async (taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${taskId}`)).json()).items[0];
const task = async (id: string) => (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${id}`)).json();

describe("result contract", () => {
  /**
   * This used to assert `blockedReason` was null, and that assertion was the bug. A run that commented and stopped
   * left the task "In progress" with nothing on it, which is indistinguishable from "still working" to the person
   * looking at it. A real first company sat exactly like that: the CEO asked the operator what the company was for
   * and then nothing in the system had anything to say about it. The runtime's own sentence is still cleared — what
   * replaces it says the one thing that is true, which is that nothing else is scheduled.
   */
  it("a run that comments is `advanced`, and the agent is woken to carry on, three times in a row, before the task says it stopped", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    await run();
    expect(await latestRun(t.id)).toMatchObject({ status: "completed", outcome: "advanced", effects: { comments: 1, taskPatches: 0 } });
    // The agent asked the person nothing, so nothing waits on the person: the agent carries on.
    expect((await task(t.id)).blockedReason).toBeNull();
    for (let i = 0; i < MAX_CARRY_ONS; i++) {
      await run();
      expect(ctx.fakeAdapter.calls.at(-1)!.prompt).toContain("Your last run moved this task forward, then stopped with nothing scheduled.");
    }
    const runs = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${t.id}`)).json();
    expect(runs.items.map((r: { invocationSource: string }) => r.invocationSource)).toEqual(["continuation", "continuation", "continuation", "assigned"]);
    const reason = (await task(t.id)).blockedReason;
    expect(reason).toMatchObject({ code: "awaiting_reply", params: { agent: "Writer" } });
    expect(isNeedsYou(reason)).toBe(true);
    // Nothing more is queued: the fourth carry-on is the person's to start.
    await run();
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${t.id}`)).json()).items).toHaveLength(4);
  });

  it("a person's comment replaces the carry-on, so the run says the person commented", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    await run();
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${t.id}/comments`, { body: "Use the second voice." });
    await run();
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(call.env.HOS_WAKE_REASON).toBe("commented");
    expect(call.prompt).not.toContain("Your last run moved this task forward, then stopped with nothing scheduled.");
    expect(call.prompt).toMatch(new RegExp(`## Why you run\\nSomeone commented on your task\\.\\n- Asked by ${JSON.stringify(ctx.operator.displayName)} at \\d{4}-\\d{2}-\\d{2}T`));
    expect(call.prompt).toMatch(new RegExp(`## Your task\\n[^]*- Written by ${JSON.stringify(ctx.operator.displayName)} at \\d{4}-\\d{2}-\\d{2}T`));
  });

  /**
   * The other half, and the half that keeps the sentence honest: it is only said when nothing else is next. A task
   * the agent finished is not waiting on anybody, and saying so would be the same lie in the other direction.
   */
  it("says nothing on a task the run finished", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ markDone: true });
    await run();
    expect(await latestRun(t.id)).toMatchObject({ status: "completed", outcome: "completed" });
    const after = await task(t.id);
    expect(after.status).toBe("done");
    expect(after.blockedReason).toBeNull();
  });

  /** And a task whose next move already belongs to somebody else keeps that sentence; this one never overwrites it. */
  it("does not overwrite a sentence the task already carries", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    for (let i = 0; i <= MAX_CARRY_ONS; i++) await run();
    expect((await task(t.id)).blockedReason).toMatchObject({ code: "awaiting_reply" });
    // A second run on the same task: the release clears the runtime's own sentence first, so this is still a fresh
    // decision rather than a no-op, and it must land on exactly one open blocker rather than stacking them.
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${t.id}/comments`, { body: "Keep going." });
    for (let i = 0; i <= MAX_CARRY_ONS; i++) await run();
    const blockers = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${t.id}/blockers`)).json()) as { items: { cause: string; resolvedAt: string | null }[] };
    expect(blockers.items.filter((b) => b.resolvedAt === null).map((b) => b.cause)).toEqual(["awaiting_reply"]);
  });
  it("a run that marks the task done is `completed`", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ markDone: true });
    await run();
    expect((await latestRun(t.id)).outcome).toBe("completed");
    expect((await task(t.id)).status).toBe("done");
  });
  it("a run that marks a stage task done writes the task of the next stage first, and the work product moves", async () => {
    const next = (await hireAgent(ctx, companyId, { name: "Checker", title: "C", harness: { kind: "fake", config: {} } })) as { id: string };
    const teamId = (await createTeam(ctx, companyId, { name: "Notes", slug: "notes-team", agentIds: [agentId, next.id] })).id;
    const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Notes", slug: "notes", deliverableTypes: [{ key: "note", label: "Note", isDeliverable: true, fields: [] }] });
    const stages = await stagesForType(ctx, companyId, made.deliverableTypes[0]!.id, [{ key: "write", name: "Write", ownerAgentId: agentId }, { key: "check", name: "Check", ownerAgentId: next.id }, { key: "out", name: "Out" }]);
    const { workProduct, task: first } = await aWorkProduct(ctx, companyId, { functionId: made.id, typeId: made.deliverableTypes[0]!.id, title: "Note 1" });
    ctx.fakeAdapter.behave({ markDone: true });
    await run();
    expect((await task(first!.id)).status).toBe("done");
    const rows = await ctx.db.select().from(tasks).where(eq(tasks.workProductId, workProduct.id));
    const ofCheck = rows.filter((row) => row.workProductStageId === stages.get("check"));
    expect(ofCheck.map((row) => [row.status, row.createdByKind, row.createdById, row.assigneeId])).toEqual([["todo", "agent", agentId, next.id]]);
    expect((await ctx.services.workProducts.get(companyId, workProduct.id)).stage?.key).toBe("check");
  });
  it("a run with no effect is `no_progress`: the task says completed_without_progress, a continuation is enqueued twice, then stranded", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ noComment: true });
    await run();
    expect((await latestRun(t.id)).outcome).toBe("no_progress");
    expect((await task(t.id)).blockedReason.code).toBe("completed_without_progress");
    await run(); // continuation 1
    await run(); // continuation 2
    await run(); // nothing more to admit: stranded
    const runs = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${t.id}`)).json();
    expect(runs.items.map((r: { invocationSource: string }) => r.invocationSource)).toEqual(["continuation", "continuation", "assigned"]);
    expect((await task(t.id)).blockedReason.code).toBe("stranded");
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${t.id}/thread`)).json();
    expect(thread.items.filter((i: { type: string }) => i.type === "comment").at(-1).comment.body).toMatch(/could not make progress/);
  });
  it("a transient failure schedules a retry 30 s out with the reason on the task, and retry-now promotes it immediately", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ failWith: "provider_quota", failMessage: "rate limited" });
    await run();
    const first = await latestRun(t.id);
    expect(first).toMatchObject({ status: "scheduled_retry", failureCode: "provider_quota", attempt: 1 });
    expect((await task(t.id)).blockedReason).toMatchObject({ code: "provider_quota" });
    ctx.fakeAdapter.behave({});
    const now = await ctx.request("POST", `/api/v1/companies/${companyId}/runs/${first.id}/retry-now`);
    expect(now.status).toBe(202);
    await run();
    const second = await latestRun(t.id);
    expect(second).toMatchObject({ status: "completed", attempt: 2, retryOfRunId: first.id, invocationSource: "retry" });
    expect((await ctx.runtime.runs.get(companyId, first.id)).status).toBe("failed");
  });
  /**
   * The sentence on a rate-limited task says the run retries at a time, and the operator is expected to do nothing
   * about it. Nothing tested that the clock alone was enough: the only retry covered was the one an operator asks
   * for with the Retry now button, which proves the opposite of what the sentence claims.
   *
   * So: fail with a quota error, leave the operator out of it entirely, and move the clock past the time the
   * sentence named. A stall sentence is a promise, and this is the promise.
   */
  it("a scheduled retry starts on its own once its time has passed, with nobody touching it", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ failWith: "provider_quota", failMessage: "rate limited" });
    await run();
    const first = await latestRun(t.id);
    expect(first).toMatchObject({ status: "scheduled_retry", attempt: 1 });
    expect(first.retryAt).not.toBeNull();
    const reason = (await task(t.id)).blockedReason;
    expect(reason).toMatchObject({ code: "provider_quota", params: { retryAt: first.retryAt } });

    // Before its time, nothing happens: the wait is real and the run is not started early.
    await ctx.runtime.tick(new Date(Date.parse(first.retryAt) - 60_000));
    await ctx.runtime.drain();
    expect((await latestRun(t.id)).id).toBe(first.id);

    // Past its time, and with no request from anyone, the agent is woken and the work runs.
    ctx.fakeAdapter.behave({});
    await ctx.runtime.tick(new Date(Date.parse(first.retryAt) + 1_000));
    await ctx.runtime.drain();
    const second = await latestRun(t.id);
    expect(second.id).not.toBe(first.id);
    expect(second).toMatchObject({ status: "completed", attempt: 2, retryOfRunId: first.id, invocationSource: "retry" });
    // The old row closes rather than quietly becoming the new one, so the thread shows one row per attempt.
    expect((await ctx.runtime.runs.get(companyId, first.id)).status).toBe("failed");
  });

  it("after three failed attempts the task says retry_exhausted and nothing more is scheduled", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ failWith: "transient_upstream", failMessage: "502" });
    for (let i = 0; i < 3; i += 1) {
      await run();
      await ctx.runtime.tick(new Date(Date.now() + 60_000 * (i + 1)));
      await ctx.runtime.drain();
    }
    const runs = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${t.id}`)).json();
    expect(runs.items).toHaveLength(3);
    expect(runs.items.every((r: { status: string }) => r.status === "failed")).toBe(true);
    expect((await task(t.id)).blockedReason).toMatchObject({ code: "retry_exhausted", params: { attempts: 3 } });
  });
  /**
   * A restart is not the agent failing. `retry_exhausted` said "{agent} failed 2 times in a row… change its setup",
   * and on Harbourline Safety five tasks carried that sentence at once; the agent pages it sent the Boss to had
   * nothing on them to change. An orphan is retried once, and the second one says what really happened.
   */
  it("a run a restart stopped twice says restart_stopped, not that the agent failed", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ failWith: "orphaned", failMessage: "Interrupted by a server restart" });
    for (let i = 0; i < 2; i += 1) {
      await run();
      await ctx.runtime.tick(new Date(Date.now() + 60_000 * (i + 1)));
      await ctx.runtime.drain();
    }
    const reason = (await task(t.id)).blockedReason;
    expect(reason).toMatchObject({ code: "restart_stopped" });
    expect(reason.code).not.toBe("retry_exhausted");
  });

  it("an auth failure puts the agent in error with auth_required and no retry", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ failWith: "auth_required", failMessage: "Not logged in" });
    await run();
    expect((await latestRun(t.id)).status).toBe("failed");
    const a = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agentId}`)).json();
    expect(a.runtime).toMatchObject({ lastError: "Not logged in", blockedReason: { code: "auth_required", params: { command: "claude login" } } });
    expect((await task(t.id)).blockedReason.code).toBe("auth_required");
  });
  it("a setup the coding tool refuses blocks once with setup_invalid, schedules no retry, and puts no machine output in the params", async () => {
    // An agent that chose something of its own, so the agent page has a value on it to change.
    const configured = (await hireAgent(ctx, companyId, { name: "Editor", title: "E", harness: { kind: "fake", config: { model: "gpt-5.5" } } })).id;
    const t = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: configured }, status: "todo" });
    // What codex hands back for a model the account cannot use: the provider's envelope, already unwrapped by the adapter.
    ctx.fakeAdapter.behave({ failWith: "setup_invalid", failMessage: "The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account." });
    await run();
    const failed = await latestRun(t.id);
    expect(failed).toMatchObject({ status: "failed", failureCode: "setup_invalid", attempt: 1, retryAt: null });
    const reason = (await task(t.id)).blockedReason;
    expect(reason).toMatchObject({ code: "setup_invalid", params: { agent: "Editor", detail: "The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account" } });
    const a = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${configured}`)).json();
    expect(a.runtime.blockedReason.code).toBe("setup_invalid");
    expect(a.runtime.lastError).toBeNull(); // a setup problem is not an error to clear
    // Nothing more is queued: another tick must not start a second attempt.
    await run();
    expect((await latestRun(t.id)).id).toBe(failed.id);
  });

  /**
   * The same refusal for an agent that set nothing of its own. This is what a newly hired CEO looks like, and it is
   * the case that reached a real operator: the sentence sent them to an agent page whose fields were all empty, so
   * "change its setup" named nothing they could see. The code differs so the sentence can say where the value came
   * from; everything else about the stall is identical, including that it is theirs to clear.
   */
  it("the same refusal for an agent that set nothing of its own says so instead, and is still the operator's", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ failWith: "setup_invalid", failMessage: "The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account." });
    await run();
    expect(await latestRun(t.id)).toMatchObject({ status: "failed", failureCode: "setup_invalid", retryAt: null });
    const reason = (await task(t.id)).blockedReason;
    expect(reason).toMatchObject({ code: "setup_invalid_default", params: { agent: "Writer", detail: "The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account" } });
    expect(isNeedsYou(reason)).toBe(true);
    // The agent card says it too: a setup the tool refuses applies to every task this agent holds.
    const a = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agentId}`)).json();
    expect(a.runtime.blockedReason.code).toBe("setup_invalid_default");
  });
  it("a run that failed before it produced anything is parked for a retry, and the sentence carries the time of it", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    // Nothing on stdout and no events: the harness never got going, which is the only adapter failure planRetry retries.
    ctx.fakeAdapter.behave({ failWith: "adapter_failed", silent: true, failMessage: "spawn codex ENOENT" });
    await run();
    const parked = await latestRun(t.id);
    expect(parked).toMatchObject({ status: "scheduled_retry", failureCode: "adapter_failed", attempt: 1 });
    expect(parked.retryAt).not.toBeNull();
    const reason = (await task(t.id)).blockedReason;
    expect(reason).toMatchObject({ code: "adapter_failed", params: { agent: "Writer", detail: "spawn codex ENOENT", retryAt: parked.retryAt, attempt: 1, max: 3 } });
  });
  it("a run whose skills cannot be read does not start: it fails with a sentence that says so, and it is parked for a retry", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    const read = vi.spyOn(ctx.services.skills, "forAgent").mockRejectedValue(new Error("the connection to the database closed"));
    try {
      await run();
    } finally {
      read.mockRestore();
    }
    expect(ctx.fakeAdapter.calls).toHaveLength(0);
    const parked = await latestRun(t.id);
    const sentence = "The skills of Writer could not be read, so the run did not start: the connection to the database closed";
    expect(parked).toMatchObject({ status: "scheduled_retry", failureCode: "adapter_failed", failureMessage: sentence, attempt: 1, costCents: null });
    expect((await task(t.id)).blockedReason).toMatchObject({ code: "adapter_failed", params: { agent: "Writer", detail: sentence, retryAt: parked.retryAt, attempt: 1, max: 3 } });
  });
  it("a run that failed after it had started working is not retried: the task says run_incomplete and asks the operator", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    // The fake logs a line before it fails, so `producedOutput` is set and planRetry refuses to retry it.
    ctx.fakeAdapter.behave({ failWith: "adapter_failed", failMessage: "Claude Code process exited with code 1" });
    await run();
    const stopped = await latestRun(t.id);
    expect(stopped).toMatchObject({ status: "failed", failureCode: "adapter_failed", attempt: 1, retryAt: null });
    const reason = (await task(t.id)).blockedReason;
    expect(reason).toMatchObject({ code: "run_incomplete", params: { agent: "Writer", detail: "Claude Code process exited with code 1" } });
    expect(reason.params.retryAt).toBeUndefined(); // nothing is scheduled, so the sentence has no time to promise
    expect(isNeedsYou(reason)).toBe(true);
    // The agent is not blocked over one crashed run, and nothing else is queued: another tick must not start an attempt.
    const a = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agentId}`)).json();
    expect(a.runtime.blockedReason).toBeNull();
    await run();
    expect((await latestRun(t.id)).id).toBe(stopped.id);
  });
  it("a run that ran out of turns gets the same no-retry sentence, never a promise of one", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ failWith: "max_turns", failMessage: "Reached max turns (1)" });
    await run();
    expect(await latestRun(t.id)).toMatchObject({ status: "failed", failureCode: "max_turns", attempt: 1, retryAt: null });
    expect((await task(t.id)).blockedReason).toMatchObject({ code: "run_incomplete", params: { detail: "Reached max turns (1)" } });
  });
  it("a provider record with no readable message leaves `detail` unset rather than quoting the record", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ failWith: "setup_invalid", failMessage: '{"type":"error","status":400}' });
    await run();
    const reason = (await task(t.id)).blockedReason;
    expect(reason.code).toBe("setup_invalid_default"); // the fixture agent sets nothing of its own
    expect(reason.params.detail).toBeUndefined();
    expect(JSON.stringify(reason.params)).not.toContain("status");
  });
  it("cancel kills a running run, the task keeps its status, and a deferred wake is promoted after the run ends", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    const live = await latestRun(t.id);
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${t.id}/comments`, { body: "while running" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/runs/${live.id}/cancel`);
    await ctx.runtime.drain();
    expect(await latestRun(t.id)).toMatchObject({ status: "cancelled", failureCode: "cancelled" });
    expect((await task(t.id)).status).toBe("in_progress");
    ctx.fakeAdapter.behave({});
    await run();
    expect((await latestRun(t.id)).invocationSource).toBe("commented");
    // Two runs, a comment and a cancel, end to end. It takes under a second alone, and passed 5 seconds on a busy CI runner.
  }, 20_000);
  it("the session id is kept per (agent, task) and offered back on the next run unless forceFreshSession", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ sessionId: "sess-1" });
    await run();
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agentId}/wakeup`, { taskId: t.id });
    await run();
    expect(ctx.fakeAdapter.calls.at(-1)?.session).toEqual({ id: "sess-1", cwd: null, systemPromptChanged: false });
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agentId}/wakeup`, { taskId: t.id, forceFreshSession: true });
    await run();
    expect(ctx.fakeAdapter.calls.at(-1)?.session).toBeNull();
  });
  /** Run six, fault 5: the Writer's charter changed, and its next run resumed a session that held the old one. */
  it("tells a resumed session that the charter changed, once, after a change since the session last saw it", async () => {
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agentId}`, { charter: "Be kind." });
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ sessionId: "sess-1" });
    await run();
    const wake = () => ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agentId}/wakeup`, { taskId: t.id });
    await wake();
    await run();
    expect(ctx.fakeAdapter.calls.at(-1)?.session).toEqual({ id: "sess-1", cwd: null, systemPromptChanged: false });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agentId}`, { charter: "Be kind. Check every comparative win." });
    await wake();
    await run();
    expect(ctx.fakeAdapter.calls.at(-1)?.session).toEqual({ id: "sess-1", cwd: null, systemPromptChanged: true });
    expect(ctx.fakeAdapter.calls.at(-1)?.systemPrompt).toContain("Check every comparative win.");
    await wake();
    await run();
    expect(ctx.fakeAdapter.calls.at(-1)?.session).toEqual({ id: "sess-1", cwd: null, systemPromptChanged: false });
  });
  it("a resumed session gets a prompt without the documents it already holds", async () => {
    const t = await createTask(ctx, companyId, { title: "T", description: "Open with the offer.", assignee: me(), status: "todo" });
    const script = await (await ctx.request("POST", `/api/v1/companies/${companyId}/documents`, { ownerKind: "task", ownerId: t.id, key: "script", title: "Script", body: "# The first script" })).json();
    ctx.fakeAdapter.behave({ sessionId: "sess-1" });
    await run();
    expect(ctx.fakeAdapter.calls.at(-1)?.resumePrompt).toBeUndefined();
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agentId}/wakeup`, { taskId: t.id });
    await run();
    const second = ctx.fakeAdapter.calls.at(-1)!;
    expect(second.session).toMatchObject({ id: "sess-1" });
    // The first run read the document. The second run's full prompt has it, and the resume prompt names it only.
    expect(second.prompt).toContain("# The first script");
    expect(second.resumePrompt).toBeDefined();
    expect(second.resumePrompt).not.toContain("# The first script");
    expect(second.resumePrompt).toContain('These documents are earlier in this conversation and did not change: "script".');
    expect(second.resumePrompt).toContain("Open with the offer.");
    // A changed document goes again.
    await ctx.request("PUT", `/api/v1/companies/${companyId}/documents/${script.id}`, { body: "# The second script" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agentId}/wakeup`, { taskId: t.id });
    await run();
    expect(ctx.fakeAdapter.calls.at(-1)?.resumePrompt).toContain("# The second script");
  });
  it("a session past the size limit is not resumed, and the run starts a new one with the whole prompt", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ sessionId: "sess-1", contextTokens: SESSION_MAX_CONTEXT_TOKENS + 1 });
    await run();
    ctx.fakeAdapter.behave({ sessionId: "sess-2" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agentId}/wakeup`, { taskId: t.id });
    await run();
    expect(ctx.fakeAdapter.calls.at(-1)?.session).toBeNull();
    expect(ctx.fakeAdapter.calls.at(-1)?.resumePrompt).toBeUndefined();
    // The new session is small, so the next run resumes it.
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agentId}/wakeup`, { taskId: t.id });
    await run();
    expect(ctx.fakeAdapter.calls.at(-1)?.session).toMatchObject({ id: "sess-2" });
  });
  it("a session whose last run recorded nothing about what it holds is not resumed", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ sessionId: "sess-1" });
    await run();
    // A run from before the record: it has the charter's hash and nothing else.
    const [last] = await ctx.db.select().from(runRows).where(eq(runRows.taskId, t.id));
    await ctx.db.update(runRows).set({ result: { systemPromptHash: (last!.result as Record<string, unknown>).systemPromptHash } }).where(eq(runRows.id, last!.id));
    ctx.fakeAdapter.behave({ sessionId: "sess-2" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agentId}/wakeup`, { taskId: t.id });
    await run();
    expect(ctx.fakeAdapter.calls.at(-1)?.session).toBeNull();
  });
  it("a failed run that was offered a session to resume and came back without one drops the stored session", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ sessionId: "sess-1" });
    await run();
    ctx.fakeAdapter.behave({ failWith: "adapter_failed", failMessage: "No conversation found with session ID: sess-1" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agentId}/wakeup`, { taskId: t.id });
    await run();
    expect(ctx.fakeAdapter.calls.at(-1)?.session).toMatchObject({ id: "sess-1", cwd: null }); // the resume was attempted
    expect((await latestRun(t.id)).status).toBe("failed");
    ctx.fakeAdapter.behave({});
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agentId}/wakeup`, { taskId: t.id });
    await run();
    expect(ctx.fakeAdapter.calls.at(-1)?.session).toBeNull(); // gone: the next run starts fresh
  });
  it("the sweep fails a run past its finalization deadline with `deadline`, parked for a retry, and the task says so", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    const created = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: t.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(created.id);
    await ctx.runtime.runs.setDeadline(created.id, new Date(Date.now() - 1000));
    await ctx.runtime.executor.sweep(new Date());
    expect(await ctx.runtime.runs.get(companyId, created.id)).toMatchObject({ status: "scheduled_retry", failureCode: "deadline", executionControlDeadlineAt: null });
    expect((await task(t.id)).blockedReason).toMatchObject({ code: "deadline", params: { attempt: 1 } });
  });
  it("the per-run key is minted for the run, used by the adapter, and revoked once the run ends", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    await run();
    expect(await latestRun(t.id)).toMatchObject({ status: "completed", effects: { comments: 1 } }); // the fake posted its comment with that key
    const keys = await ctx.db.select().from(agentApiKeys).where(eq(agentApiKeys.agentId, agentId));
    const runKeys = keys.filter((k) => k.purpose === "run");
    expect(runKeys).toHaveLength(1);
    expect(runKeys[0]?.revokedAt).not.toBeNull();
    expect(keys.filter((k) => k.purpose === "standing").every((k) => k.revokedAt === null)).toBe(true);
    const listed = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agentId}/api-keys`)).json();
    expect(listed.items.every((k: { purpose: string }) => k.purpose === "standing")).toBe(true);
  });
  it("the prompt carries the wake comment, the thread, the task document, and the charter as system prompt", async () => {
    const a = await (await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agentId}`, { charter: "Be kind." })).json();
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "todo", description: "Open strong" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/documents`, { ownerKind: "task", ownerId: t.id, title: "Script", body: "# S1" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${t.id}/comments`, { body: "Make it punchy" });
    await run();
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(call.systemPrompt).toContain("Be kind.");
    for (const s of ["Hook", "Open strong", "# S1", "Make it punchy"]) expect(call.prompt).toContain(s);
    expect(call.systemPrompt).toContain(`You are ${a.name}`);
    expect(call.env).toMatchObject({ HOS_COMPANY_ID: companyId, HOS_AGENT_ID: agentId, HOS_TASK_ID: t.id, HOS_WAKE_REASON: "assigned" });
    expect(call.mcp.args[0]).toMatch(/hos-agent-mcp\.mjs$/);
  });
  /**
   * UX fixes, Task 10 (friction item 7b): the agents read another task 155 times and its documents 172 times. The prompt
   * carries what each finished child and each finished task this task depends on produced.
   */
  it("the prompt carries the summary and the document keys of each finished child and each finished task it depends on", async () => {
    const parent = await createTask(ctx, companyId, { title: "Cards", assignee: me(), status: "todo" });
    const child = await createTask(ctx, companyId, { title: "Research the first subject", parentTaskId: parent.id, status: "done" });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${child.id}`, { resolution: "Found nine facts, each with a source." });
    const evidence = await (await ctx.request("POST", `/api/v1/companies/${companyId}/documents`, { ownerKind: "task", ownerId: child.id, key: "evidence-one", title: "Evidence one", body: "# Facts" })).json();
    const open = await createTask(ctx, companyId, { title: "Research the second subject", parentTaskId: parent.id, status: "todo" });
    const input = await createTask(ctx, companyId, { title: "Collect the sources", status: "done" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${input.id}/comments`, { body: "Twelve sources, ranked by trust." });
    await ctx.request("POST", `/api/v1/companies/${companyId}/documents`, { ownerKind: "task", ownerId: input.id, key: "sources", title: "Sources", body: "- one" });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${input.id}/relations`, { relatedTaskId: parent.id, kind: "blocks" })).status).toBeLessThan(300);
    await run();
    const call = ctx.fakeAdapter.calls.find((c) => c.env.HOS_TASK_ID === parent.id);
    expect(call, "a run on the parent").toBeDefined();
    const children = sectionNamed(call!.prompt, "## What the finished subtasks produced");
    expect(children).toContain(`- ${child.identifier}: "Research the first subject"`);
    expect(children).toContain('Summary: "Found nine facts, each with a source."');
    expect(children).toContain(`"Evidence one" (key: evidence-one, id: ${evidence.id})`);
    expect(children).not.toContain(open.identifier + ":");
    const inputs = sectionNamed(call!.prompt, "## What the tasks this task depends on produced");
    expect(inputs).toContain(`- ${input.identifier}: "Collect the sources"`);
    expect(inputs).toContain('Summary: "Twelve sources, ranked by trust."');
    expect(inputs).toContain("(key: sources,");
  });
  /** Task 2.8: an agent changes its own charter, and its next run reads the new text. */
  it("the next run's system prompt has the charter the agent wrote with upsert_document", async () => {
    const editor = await hireAgent(ctx, companyId, { name: "Editor", title: "E", charter: "Edit hard.", harness: { kind: "fake", config: {} } });
    const first = await startRun(ctx, companyId, editor.id, null);
    const res = await ctx.request("POST", "/api/v1/agents/me/documents", { ownerKind: "agent", ownerId: editor.id, key: "charter", title: "Charter", body: "Edit hard. Cut every draft by a third.", summary: "Shorter drafts got more replies." }, boundAgent(editor.apiKey.token, first.id));
    expect(res.status, await res.clone().text()).toBe(200);
    await finishRun(ctx, first.id);
    await createTask(ctx, companyId, { title: "Edit the hook", assignee: { kind: "agent", id: editor.id }, status: "todo" });
    await run();
    const call = ctx.fakeAdapter.calls.filter((c) => c.env.HOS_AGENT_ID === editor.id).at(-1);
    expect(call, "a run of the Editor").toBeDefined();
    expect(call!.systemPrompt).toContain("Cut every draft by a third.");
  });
  /**
   * The run of a function's task reads what the person told the team.
   *
   * Before this the answer sat on the closed setup item, and the agent asked the person the question again.
   */
  it("the prompt of a function's task names the function and the person's answer, and never a case", async () => {
    const { made, begun } = await anOpenedTeam("One subject, one video each.");
    await run();
    const call = ctx.fakeAdapter.calls.find((c) => c.env.HOS_TASK_ID === begun.id);
    expect(call, "a run on the Editor's task").toBeDefined();
    expect(call!.prompt).toContain("## Your business function");
    expect(call!.prompt).toContain(`businessFunctionId ${made.businessFunctionId}. pipelineId ${made.pipelineId}.`);
    expect(call!.prompt).toMatch(/- Document: "What the person told the team", key "[a-z-]+", documentId [0-9a-f-]{36}\./);
    expect(call!.prompt).toContain("One subject, one video each.");
    expect(call!.prompt).not.toMatch(/work item|read_case_context|_case\b/);
  });
  it("the prompt of a function's task lists its stages in order, each with its key and its owner", async () => {
    const { made, begun } = await anOpenedTeam("One subject, one video each.");
    await run();
    const rows = await ctx.db
      .select({ key: pipelineStages.key, name: pipelineStages.name, owner: agents.name })
      .from(pipelineStages)
      .leftJoin(agents, eq(agents.id, pipelineStages.ownerAgentId))
      .where(eq(pipelineStages.pipelineId, made.pipelineId!))
      .orderBy(pipelineStages.position);
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.some((row) => row.owner !== null)).toBe(true);
    const call = ctx.fakeAdapter.calls.find((c) => c.env.HOS_TASK_ID === begun.id);
    expect(call!.prompt).toContain(`- Stages: ${rows.map((row) => `${JSON.stringify(row.name)}, key ${JSON.stringify(row.key)}, ${row.owner ? `owner ${row.owner}` : "no owner"}`).join("; ")}\n`);
    expect(call!.prompt).not.toMatch(/move_task|forStage|deliverableTypeId/);
  });
  /** The prompt prints the next stage as a fact. The claims of the run do not change the line. */
  it("gives the next stage of a work product task as a fact, with and without the claim delegation:tasks:create", async () => {
    const { made } = await anOpenedTeam("One subject, one video each.");
    const [video] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, made.businessFunctionId));
    const [researcher] = await ctx.db.select().from(agents).where(and(eq(agents.teamId, made.teamId), eq(agents.solutionRoleKey, "researcher")));
    const promptOn = async (title: string) => {
      const { task } = await aWorkProduct(ctx, companyId, { functionId: made.businessFunctionId, typeId: video!.id, title, fields: { title, "duration-seconds": 45, resolution: "1080x1920", hook: "A question", topic: title } });
      expect(task?.assignee).toEqual({ kind: "agent", id: researcher!.id });
      await run();
      return ctx.fakeAdapter.calls.find((c) => c.env.HOS_TASK_ID === task!.id)!.prompt;
    };
    const facts = /## The work product\n[^]*- When this task is done: it moves to "Script"\.\n- Next stage: "Script", key "[a-z-]+", owner [^\n]+\. Its task: not written\.\n/;
    await ctx.db.update(agents).set({ permissions: { ...researcher!.permissions!, extraClaims: ["delegation:tasks:create"], revokedClaims: [] } }).where(eq(agents.id, researcher!.id));
    expect(await promptOn("Octopus hearts")).toMatch(facts);
    await ctx.db.update(agents).set({ permissions: { ...researcher!.permissions!, extraClaims: [], revokedClaims: ["delegation:tasks:create"] } }).where(eq(agents.id, researcher!.id));
    const without = await promptOn("Mantis shrimp eyes");
    expect(without).toMatch(facts);
    expect(without).not.toContain("create_task: workProductId");
  });
  /**
   * Part 9, Task 9.1: the plan leads every run of the function.
   *
   * It sits right after the rules, as the team's own text, and the Documents section does not repeat it.
   */
  it("the prompt of a function's task carries the plan after the rules and the task, and not again under Documents", async () => {
    const { made, begun } = await anOpenedTeam("One subject, one video each.");
    // The lead's prompt before the person's yes: the plan task is still open, so the lead reads that it waits.
    await ctx.db.update(businessFunctions).set({ planAcceptedAt: null }).where(eq(businessFunctions.id, made.businessFunctionId));
    await run();
    const call = ctx.fakeAdapter.calls.find((c) => c.env.HOS_TASK_ID === begun.id);
    expect(call, "a run on the Editor's task").toBeDefined();
    const [team] = await ctx.db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.companyId, companyId));
    const byLead = ctx.fakeAdapter.calls.find((c) => c.env.HOS_AGENT_ID === team!.leadAgentId && c.env.HOS_TASK_ID);
    const byOther = ctx.fakeAdapter.calls.find((c) => c.env.HOS_AGENT_ID !== team!.leadAgentId && c.env.HOS_TASK_ID);
    expect(byLead, "a run of the lead").toBeDefined();
    expect(byOther, "a run of another agent").toBeDefined();
    // The section states who owns the plan, and that the plan is not accepted.
    const [fn] = await ctx.db.select({ name: businessFunctions.name }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(byOther!.prompt).toContain(`## Plan\n- The lead of ${JSON.stringify(fn!.name)} owns the plan.\n- Plan: not accepted.\n`);
    const prompt = byLead!.prompt;
    expect(prompt).toContain(`## Plan\n- You lead ${JSON.stringify(fn!.name)}. businessFunctionId ${made.businessFunctionId}.\n- Plan: not accepted.\n`);
    expect(prompt.indexOf("## Rules")).toBeLessThan(prompt.indexOf("## Plan\n"));
    expect(prompt.indexOf("## Your task")).toBeLessThan(prompt.indexOf("## Plan\n"));
    expect(prompt).toContain("#### The measures that multiply into it");
    // The documents are the last section. A body can hold a heading inside its fence.
    const documents = prompt.slice(prompt.indexOf("\n## Documents\n"));
    expect(documents.startsWith("\n## Documents\n")).toBe(true);
    expect(documents).toContain("What the person told the team");
    expect(documents).not.toContain("(key: plan)");
    expect(documents).not.toContain("The measures that multiply into it");
  });
  it("puts the tools the agent can reach in the prompt", async () => {
    const w = await aGrantedCatalog(ctx, ["search_pages"], { defaultAction: "allow", connectionName: "Notion", withRun: false, companyId });
    await ctx.db.update(agents).set({ harness: { kind: "fake", config: {} } }).where(eq(agents.id, w.agent.id));
    await run();
    const call = ctx.fakeAdapter.calls.find((c) => c.env.HOS_TASK_ID === w.task!.id);
    expect(call, "a run on the task").toBeDefined();
    expect(call!.prompt).toContain("## Tools you can reach");
    expect(call!.prompt).toContain("Notion: docs and wiki.");
  });
  it("lists each connection slot of the entry that no reached tool fills", async () => {
    const { begun } = await anOpenedTeam("One subject, one video each.");
    await run();
    const call = ctx.fakeAdapter.calls.find((c) => c.env.HOS_TASK_ID === begun.id);
    const slots = findSolution("run-a-youtube-channel")!.startingWork.connections;
    expect(slots.length).toBeGreaterThan(0);
    const section = sectionNamed(call!.prompt, "## Tools you can reach");
    for (const slot of slots) expect(section).toContain(`- No tool for: ${JSON.stringify(slot.label)} (kind ${slot.kind}).`);
  });
  it("builds the prompt without the tools section when the connections cannot be read", async () => {
    const w = await aGrantedCatalog(ctx, ["search_pages"], { defaultAction: "allow", connectionName: "Notion", withRun: false, companyId });
    await ctx.db.update(agents).set({ harness: { kind: "fake", config: {} } }).where(eq(agents.id, w.agent.id));
    const spy = vi.spyOn(ctx.services.connectionReach, "listForAgent").mockRejectedValue(new Error("down"));
    try {
      await run();
    } finally {
      spy.mockRestore();
    }
    const call = ctx.fakeAdapter.calls.find((c) => c.env.HOS_TASK_ID === w.task!.id);
    expect(call, "a run on the task").toBeDefined();
    expect(call!.prompt).not.toContain("## Tools you can reach");
    expect(await latestRun(w.task!.id)).toMatchObject({ status: "completed" });
  });
  it("a check-in of an agent whose team runs one function carries the plan", async () => {
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const made = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Example channel", variables: {}, harness: { kind: "fake", model: null } }, actor);
    const producer = made.agentIds[0]!;
    await run();
    // A wake goes to the agent's open task when it has one. With none, the wake is a check-in.
    await ctx.db.update(tasks).set({ status: "done" }).where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeId, producer)));
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${producer}/wakeup`, {});
    expect(res.status).toBeLessThan(300);
    await run();
    const call = ctx.fakeAdapter.calls.filter((c) => c.env.HOS_AGENT_ID === producer && !c.env.HOS_TASK_ID).at(-1);
    expect(call, "a check-in of the Producer").toBeDefined();
    const [fn] = await ctx.db.select({ name: businessFunctions.name }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(call!.prompt).toContain(`## Plan\n- You lead ${JSON.stringify(fn!.name)}. businessFunctionId ${made.businessFunctionId}.\n- Plan: `);
  });
  /** Part D2: a check-in has no task, so it searches memory by the purpose in the plan of the agent's function. */
  it("a check-in run's prompt has what the team already knows, found by the purpose of the plan", async () => {
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const made = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Example channel", variables: {}, harness: { kind: "fake", model: null } }, actor);
    const producer = made.agentIds[0]!;
    await run();
    const [fn] = await ctx.db.select({ pipelineId: businessFunctions.pipelineId, teamId: businessFunctions.teamId }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    const plan = (await ctx.services.documents.list(companyId, "pipeline", fn!.pipelineId!)).find((doc) => doc.key === "plan")!;
    await ctx.services.documents.revise(companyId, plan.id, { body: "# Plan\n\n## What we are trying to achieve\n\nGrow the audience every week.\n\n## The team\n\nThree agents.", summary: "The lead named the purpose." }, actor);
    const [team] = await ctx.db.select({ bankId: teams.hindsightBankId }).from(teams).where(eq(teams.id, fn!.teamId));
    await ctx.hindsight.retain(team!.bankId!, [{ content: "The audience grew when each piece named one question.", tags: ["company"], scopes: [["company"]], documentId: null }]);
    await ctx.db.update(tasks).set({ status: "done" }).where(and(eq(tasks.companyId, companyId), eq(tasks.assigneeId, producer)));
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${producer}/wakeup`, {})).status).toBeLessThan(300);
    await run();
    const call = ctx.fakeAdapter.calls.filter((c) => c.env.HOS_AGENT_ID === producer && !c.env.HOS_TASK_ID).at(-1);
    expect(call, "a check-in of the Producer").toBeDefined();
    expect(call!.prompt).toContain("## What you and your team already know");
    expect(call!.prompt).toContain("- The audience grew when each piece named one question.");
  });
  /** Task 2.7: every run in the organization reads the organization's mission, directly before the team's. */
  it("the prompt of a function's task carries the organization's mission before the rules and the team's plan", async () => {
    const actor = { kind: "user" as const, id: ctx.operator.id };
    await anOpenedTeam("One subject, one video each.");
    const org = (await ctx.services.documents.list(companyId, "company", companyId)).find((doc) => doc.key === "mission")!;
    await ctx.services.documents.revise(companyId, org.id, { body: "# The organization's mission\n\n## What we are trying to achieve\n\nWin the market.", summary: "The person named the market." }, actor);
    await run();
    const [team] = await ctx.db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.companyId, companyId));
    const byLead = ctx.fakeAdapter.calls.find((c) => c.env.HOS_AGENT_ID === team!.leadAgentId && c.env.HOS_TASK_ID);
    const byOther = ctx.fakeAdapter.calls.find((c) => c.env.HOS_AGENT_ID !== team!.leadAgentId && c.env.HOS_TASK_ID);
    expect(byLead, "a run of the lead").toBeDefined();
    expect(byOther, "a run of another agent").toBeDefined();
    const prompt = byLead!.prompt;
    expect(prompt).toContain("## Mission\n- A team lead may change this text.");
    expect(prompt).toContain("#### What we are trying to achieve\n\nWin the market.");
    expect(prompt.indexOf("## Mission")).toBeLessThan(prompt.indexOf("## Rules"));
    expect(prompt.indexOf("## Rules")).toBeLessThan(prompt.indexOf("## Plan\n"));
    expect(byOther!.prompt).toContain("## Mission\n- A team lead may change this text.");
  });
  it("an organization with no mission document runs with no organization's mission section", async () => {
    await ctx.db.delete(documents).where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "company"), eq(documents.key, "mission")));
    await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    await run();
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(call).toBeDefined();
    expect(call.prompt).not.toContain("## Mission");
  });
  /**
   * Live walk, WORKCH-6: the person answered the Writer's question and the task stayed blocked.
   *
   * The answer sets the task back to todo, clears the sentence, and wakes the agent on that task.
   */
  it("an answer to a block that needs the person sets the task to todo and wakes the agent on it", async () => {
    const writer = await hireAgent(ctx, companyId, { name: "Card writer", title: "W", harness: { kind: "fake", config: {} } });
    const t = await createTask(ctx, companyId, { title: "Draft the card", assignee: { kind: "agent", id: writer.id }, status: "todo" });
    await run(); // drains the `assigned` wake
    const begun = await startRun(ctx, companyId, writer.id, t.id);
    const blocked = await ctx.request("POST", `/api/v1/agents/me/tasks/${t.id}/block`, { reason: "Which deliverable type do I file?", needsPerson: true }, boundAgent(writer.apiKey.token, begun.id));
    expect((await blocked.json()).status).toBe("blocked");
    await finishRun(ctx, begun.id, { outcome: "blocked" });
    const [asked] = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${t.id}/interactions`)).json()).items as Array<{ id: string }>;
    const answered = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked!.id}/respond`, { answers: [{ questionId: "answer", optionIds: [], otherText: "File a Battlecard." }] });
    expect(answered.status).toBe(200);

    const after = await task(t.id);
    expect(after.status).toBe("todo");
    expect(after.blockedReason).toBeNull();
    const wake = (await wakesFor(ctx, companyId, writer.id)).find((w) => w.reason === "question_answered");
    expect(wake).toMatchObject({ taskId: t.id, status: "pending" });

    await run();
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(call.env).toMatchObject({ HOS_TASK_ID: t.id, HOS_WAKE_REASON: "question_answered" });
    expect(call.prompt).toContain("## What the person answered");
    expect(call.prompt).toContain("```\nFile a Battlecard.\n```");
  });
  it("an agent woken by question_answered reads the operator's words in its prompt", async () => {
    const asker = await hireAgent(ctx, companyId, { name: "Asker", title: "A", harness: { kind: "fake", config: {} } });
    const t = await createTask(ctx, companyId, { title: "Pick a name", assignee: { kind: "agent", id: asker.id }, status: "todo" });
    await run(); // drains the `assigned` wake, so the next call is the answer's
    const asked = await (
      await ctx.request(
        "POST",
        `/api/v1/agents/me/tasks/${t.id}/interactions`,
        { kind: "questions", title: "Which name?", payload: { questions: [{ id: "q1", prompt: "Which name?", allowOther: true, options: [{ id: "a", label: "Northstar" }] }] } },
        asAgent(asker.apiKey.token),
      )
    ).json();
    await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/respond`, { answers: [{ questionId: "q1", optionIds: ["a"], otherText: "Northstar, and drop the tagline." }] });
    await run();
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(call.env.HOS_WAKE_REASON).toBe("question_answered");
    expect(call.prompt).toContain("## What the person answered");
    expect(call.prompt).toContain('They chose: "Northstar"');
    expect(call.prompt).toContain("```\nNorthstar, and drop the tagline.\n```");
  });
});

describe("the company's own provider credentials", () => {
  it("are decrypted into the run environment, and nothing else the company stored is", async () => {
    await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/ANTHROPIC_API_KEY`, { value: "sk-ant-company" });
    await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/CLAUDE_CODE_OAUTH_TOKEN`, { value: "sk-ant-oat01-company" });
    await ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/STRIPE_API_KEY`, { value: "sk-live-not-a-harness-key" });
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    await run();
    expect((await latestRun(t.id)).status).toBe("completed");
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(call.env.ANTHROPIC_API_KEY).toBe("sk-ant-company");
    expect(call.env.CLAUDE_CODE_OAUTH_TOKEN).toBe("sk-ant-oat01-company");
    expect(call.env.STRIPE_API_KEY).toBeUndefined();
    // The secret never reaches the run's own record of itself.
    const events = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${(await latestRun(t.id)).id}/events`)).json();
    expect(JSON.stringify(events)).not.toContain("sk-ant-company");
  });

  it("are absent from the run environment when the company stored none", async () => {
    await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    await run();
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(call.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(call.env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
  });
});

describe("rules in the run prompt", () => {
  const person = () => ({ kind: "user" as const, id: ctx.operator.id });
  const rulesOf = (prompt: string) => {
    const at = prompt.indexOf("## Rules\n");
    if (at < 0) return null;
    return prompt.slice(at).split("\n\n")[0]!.split("\n").slice(2);
  };

  /** The agent sits on a team that owns one function. A second team owns a second function. */
  async function theTeam() {
    const team = await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards", agentIds: [agentId] });
    const fn = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: "Battlecards", slug: "battlecards" });
    const otherTeam = await createTeam(ctx, companyId, { name: "Channel", slug: "channel" });
    const other = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: otherTeam.id, name: "Channel", slug: "channel" });
    const rules = ctx.services.rules;
    await rules.create(companyId, { businessFunctionId: fn.id, text: "Hold every battlecard for my approval." }, person());
    await rules.create(companyId, { businessFunctionId: fn.id, text: "Never name a customer." }, person());
    await rules.create(companyId, { businessFunctionId: null, text: "Write in plain English." }, person());
    await rules.create(companyId, { businessFunctionId: other.id, text: "Post one video a day." }, person());
    await rules.propose(companyId, { businessFunctionId: fn.id, text: "Cite every source.", reason: "Two cards had no source." }, person());
    const dropped = await rules.create(companyId, { businessFunctionId: fn.id, text: "Ask before every search." }, person());
    await rules.drop(companyId, dropped.id, person());
    const changed = await rules.create(companyId, { businessFunctionId: fn.id, text: "Send one card a week." }, person());
    await rules.change(companyId, changed.id, { text: "Send two cards a week." }, person());
    const elsewhere = await createCompany(ctx, { name: "Elsewhere", slug: "elsewhere" });
    const theirTeam = await createTeam(ctx, elsewhere.id, { name: "Theirs", slug: "theirs" });
    const theirs = await createBusinessFunctionWithNoGuardrails(ctx, elsewhere.id, { teamId: theirTeam.id, name: "Theirs", slug: "theirs" });
    await rules.create(elsewhere.id, { businessFunctionId: theirs.id, text: "Their own rule." }, person());
    await rules.create(elsewhere.id, { businessFunctionId: null, text: "Their rule for every team." }, person());
  }
  const expected = ["- Hold every battlecard for my approval.", "- Never name a customer.", "- Write in plain English.", "- Send two cards a week."];

  it("a task run lists the active rules of the agent's function and the rules for every team, and nothing else", async () => {
    await theTeam();
    await createTask(ctx, companyId, { title: "Mem0", assignee: me(), status: "todo" });
    await run();
    const prompt = ctx.fakeAdapter.calls.at(-1)!.prompt;
    expect(prompt).toContain("## Rules\nObey every rule. A rule wins over your charter, the organization's mission, the plan and anything below.\n");
    expect(rulesOf(prompt)!.sort()).toEqual([...expected].sort());
    expect(prompt.indexOf("## Rules")).toBeLessThan(prompt.indexOf("## Your task\n"));
    for (const absent of ["Post one video a day.", "Cite every source.", "Ask before every search.", "Send one card a week.", "Their own rule.", "Their rule for every team."]) expect(prompt).not.toContain(absent);
  });

  it("a run gives an older allow rule as a plain rule", async () => {
    await theTeam();
    const tool = { applicationKey: "composio", connectionId: null, toolName: "run_code" };
    // Task A5: a person can no longer save an allow rule with a tool. An older one stays in the store.
    await ctx.db.insert(ruleRows).values({ id: newId(), companyId, businessFunctionId: null, text: "The team may run code that only reads data.", reason: null, act: null, effect: "allow", tool, setting: null, source: "person", status: "active", createdByKind: "user", createdById: ctx.operator.id });
    await createTask(ctx, companyId, { title: "Mem0", assignee: me(), status: "todo" });
    await run();
    const prompt = ctx.fakeAdapter.calls.at(-1)!.prompt;
    expect(prompt).not.toContain("A rule marked allowed");
    expect(rulesOf(prompt)).toContain("- The team may run code that only reads data.");
  });

  it("a check-in with no task still lists the agent's rules", async () => {
    await theTeam();
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agentId}/wakeup`, {});
    expect(res.status).toBeLessThan(300);
    await run();
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(call.env.HOS_TASK_ID ?? "").toBe("");
    expect(rulesOf(call.prompt)!.sort()).toEqual([...expected].sort());
  });

  /** Plan Part E, Task E1: a person rule shows for its stage and role, with its count and its check. */
  describe("a person rule with a scope", () => {
    async function aScopedTeam() {
      const team = await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards", agentIds: [agentId] });
      const fn = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: "Battlecards", slug: "battlecards" });
      const pipeline = await ctx.services.pipelines.createPipeline(
        companyId,
        { key: "cards", name: "Cards", description: "", intakeForm: [], stages: ["draft", "review"].map((key, position) => ({ key, name: key, description: "", ownerAgentId: null, isTerminal: position === 1, slaMinutes: null, position })) },
        person(),
      );
      const stageId = (key: string) => pipeline.stages.find((stage) => stage.key === key)!.id;
      const rule = async (text: string, over: { stageKey?: string; roleKey?: string; timesSaid?: number; checkQuestion?: string }) => {
        const made = await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: fn.id, text, reason: null, act: null, setting: null, source: "person", status: "active", stageKey: over.stageKey ?? null, roleKey: over.roleKey ?? null, checkQuestion: over.checkQuestion ?? null, quotes: [], supersedesRuleKey: null }, person());
        if (over.timesSaid) await ctx.db.update(ruleRows).set({ timesSaid: over.timesSaid }).where(eq(ruleRows.id, made.id));
        return made.id;
      };
      const checkKey = await rule("Name the source of each claim.", { timesSaid: 3, checkQuestion: "Does each claim name its source?" });
      await rule("Keep the draft under one page.", { stageKey: "draft" });
      await rule("Read the draft aloud.", { stageKey: "review" });
      await rule("Write the summary first.", { roleKey: "writer" });
      return { stageId, checkKey };
    }
    const taskAt = async (stageId: string) => {
      const task = await createTask(ctx, companyId, { title: "Mem0", assignee: me(), status: "todo" });
      await ctx.db.update(tasks).set({ workProductStageId: stageId }).where(eq(tasks.id, task.id));
      return task;
    };

    it("shows the count and the check, the rules of the task's stage, and the rules of the agent's role", async () => {
      const { stageId, checkKey } = await aScopedTeam();
      await ctx.db.update(agents).set({ solutionRoleKey: "writer" }).where(eq(agents.id, agentId));
      await taskAt(stageId("draft"));
      await run();
      const rules = rulesOf(ctx.fakeAdapter.calls.at(-1)!.prompt)!;
      expect(rules).toContain(`- Name the source of each claim. (The person said this 3 times.) Check: Does each claim name its source? (Rule key for record_review: ${checkKey}.)`);
      expect(rules).toContain("- Keep the draft under one page.");
      expect(rules).toContain("- Write the summary first.");
      expect(rules).not.toContain("- Read the draft aloud.");
    });

    it("leaves out a rule of another stage and a rule of another role", async () => {
      const { stageId } = await aScopedTeam();
      await ctx.db.update(agents).set({ solutionRoleKey: "editor" }).where(eq(agents.id, agentId));
      await taskAt(stageId("review"));
      await run();
      const rules = rulesOf(ctx.fakeAdapter.calls.at(-1)!.prompt)!;
      expect(rules).toContain("- Read the draft aloud.");
      expect(rules).not.toContain("- Keep the draft under one page.");
      expect(rules).not.toContain("- Write the summary first.");
    });

    it("leaves out every rule with a stage on a check-in with no task", async () => {
      const { checkKey } = await aScopedTeam();
      const res = await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agentId}/wakeup`, {});
      expect(res.status).toBeLessThan(300);
      await run();
      const rules = rulesOf(ctx.fakeAdapter.calls.at(-1)!.prompt)!;
      expect(rules).toContain(`- Name the source of each claim. (The person said this 3 times.) Check: Does each claim name its source? (Rule key for record_review: ${checkKey}.)`);
      expect(rules).not.toContain("- Keep the draft under one page.");
      expect(rules).not.toContain("- Read the draft aloud.");
    });
  });

  it("an agent with no rule that applies gets no Rules section", async () => {
    await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    await run();
    expect(ctx.fakeAdapter.calls.at(-1)!.prompt).not.toContain("## Rules");
  });
});

/** Part 5, Task 5.5: a run of a team reads what the team learned, right after the Plan. */
describe("what the team learned in the run prompt", () => {
  /** Part A: the bank of the team whose run it is. Each test sets it. */
  let bankId = "";
  const actor = () => ({ kind: "user" as const, id: ctx.operator.id });
  const sectionOf = (prompt: string) => sectionNamed(prompt, "## What the team learned\n");
  /** Model creation runs after the commit, so wait for it, bounded. */
  async function modelAs(id: string) {
    const deadline = Date.now() + 2000;
    for (;;) {
      const model = ctx.hindsight.banks.get(bankId)?.models.get(id);
      if (model || Date.now() > deadline) return model;
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  it("an installed team's run carries What works after the Plan, named, with its refresh time", async () => {
    const { made } = await anOpenedTeam("One subject, one video each.");
    bankId = `hos-acme-${made.teamSlug}`;
    expect(await modelAs(`what-works-${made.businessFunctionId}`)).toBeDefined();
    ctx.hindsight.setMentalModelContent(bankId, `what-works-${made.businessFunctionId}`, "# What works\n\n## Hooks\n\nShort hooks keep viewers. 4 results, last on 2026-10-30.");
    const refreshed = ctx.hindsight.banks.get(bankId)!.models.get(`what-works-${made.businessFunctionId}`)!.lastRefreshedAt!;
    await run();
    const call = ctx.fakeAdapter.calls.find((c) => c.env.HOS_TASK_ID && c.prompt.includes("## Plan\n"));
    expect(call, "a run on a task of the team").toBeDefined();
    const prompt = call!.prompt;
    expect(prompt.indexOf("## Plan\n")).toBeLessThan(prompt.indexOf("## What the team learned\n"));
    expect(prompt.indexOf("## What the team learned\n")).toBeLessThan(prompt.indexOf("## Skills"));
    const section = sectionOf(prompt);
    expect(section).toContain(`### "What works" (last refreshed ${refreshed})`);
    expect(section).toContain("Short hooks keep viewers.");
    expect(section).toContain("#### Hooks");
  });

  describe("on a deliverable", () => {
    let functionId: string;
    let cardTypeId: string;
    beforeEach(async () => {
      const teamId = (await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards-team", agentIds: [agentId] })).id;
      bankId = "hos-acme-battlecards-team";
      const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, {
        teamId,
        name: "Battlecards",
        slug: "battlecards",
        deliverableTypes: [{ key: "battlecard", label: "Battlecard", isDeliverable: true, fields: [{ name: "competitor", kind: "text", required: true, identity: true }] }],
      });
      functionId = made.id;
      cardTypeId = made.deliverableTypes[0]!.id;
    });

    it("carries What works and the model of the card's competitor, in that order, and not the model of the last person who decided", async () => {
      const card = (await aWorkProduct(ctx, companyId, { functionId, typeId: cardTypeId, title: "Mem0 battlecard", fields: { competitor: "Mem0" }, task: { assignee: me(), status: "todo" } })).task!;
      expect(await modelAs(`entity-${functionId}-mem0`)).toBeDefined();
      await ctx.hindsight.createMentalModel(bankId, { id: `what-works-${functionId}`, name: "What works", sourceQuery: "q", tags: ["fn:battlecards"], maxTokens: 1500, trigger: { refreshAfterConsolidation: true } });
      await ctx.hindsight.createMentalModel(bankId, { id: `person-${ctx.operator.id}`, name: "What Chris sends back, and why", sourceQuery: "q", tags: [`person:${ctx.operator.id}`], maxTokens: 1500, trigger: { refreshAfterConsolidation: true } });
      ctx.hindsight.setMentalModelContent(bankId, `what-works-${functionId}`, "Cards that name the pricing pass.");
      ctx.hindsight.setMentalModelContent(bankId, `entity-${functionId}-mem0`, "Mem0 raised its price in October.");
      ctx.hindsight.setMentalModelContent(bankId, `person-${ctx.operator.id}`, "Chris sends back cards with no source.");
      // Plan Part E, Task E1: the person decided a request on a task of this function. The Rules section holds what the
      // person said, so the run does not read that person's model.
      await ctx.db.insert(taskActivity).values({ id: newId(), companyId, taskId: card.id, actorKind: "user", actorId: ctx.operator.id, kind: "approval_decided", data: { status: "accepted" } });
      await run();
      const call = ctx.fakeAdapter.calls.find((c) => c.env.HOS_TASK_ID === card.id);
      expect(call, "a run on the card").toBeDefined();
      const section = sectionOf(call!.prompt);
      const at = (name: string) => section.indexOf(`### ${JSON.stringify(name)} (last refreshed `);
      expect(at("What works")).toBeGreaterThan(-1);
      expect(at("What works")).toBeLessThan(at("What we know about Mem0"));
      expect(section).toContain("Mem0 raised its price in October.");
      expect(at("What Chris sends back, and why")).toBe(-1);
      expect(call!.prompt).not.toContain("Chris sends back cards with no source.");
    });

    it("a missing model is left out, and a model with no content is left out", async () => {
      const card = (await aWorkProduct(ctx, companyId, { functionId, typeId: cardTypeId, title: "Mem0 battlecard", fields: { competitor: "Mem0" }, task: { assignee: me(), status: "todo" } })).task!;
      expect(await modelAs(`entity-${functionId}-mem0`)).toBeDefined();
      // What works does not exist, and the Mem0 model has no content yet. Nobody decided a request.
      await run();
      const call = ctx.fakeAdapter.calls.find((c) => c.env.HOS_TASK_ID === card.id);
      expect(call!.prompt).not.toContain("## What the team learned");
      expect((await latestRun(card.id)).status).toBe("completed");
    });

    it("a Hindsight failure leaves the section out, and the run goes on", async () => {
      const card = (await aWorkProduct(ctx, companyId, { functionId, typeId: cardTypeId, title: "Mem0 battlecard", fields: { competitor: "Mem0" }, task: { assignee: me(), status: "todo" } })).task!;
      expect(await modelAs(`entity-${functionId}-mem0`)).toBeDefined();
      ctx.hindsight.setMentalModelContent(bankId, `entity-${functionId}-mem0`, "Mem0 raised its price in October.");
      ctx.hindsight.setUnreachable("down");
      try {
        await run();
      } finally {
        ctx.hindsight.setUnreachable(null);
      }
      const call = ctx.fakeAdapter.calls.find((c) => c.env.HOS_TASK_ID === card.id);
      expect(call!.prompt).not.toContain("## What the team learned");
      expect((await latestRun(card.id)).status).toBe("completed");
    });
  });
});

/** PRD 4.7 and AC 18: the run of the lead sees the north star and the goals. Another agent sees one line. */
describe("the north star and the goals in the run prompt", () => {
  const heading = "## The north star and the goals";
  let functionId: string;
  let leadId: string;
  let goalId: string;
  let hypothesisId: string;
  let teamId: string;
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
  beforeEach(async () => {
    leadId = (await hireAgent(ctx, companyId, { name: "Editor", title: "E", harness: { kind: "fake", config: {} } })).id;
    teamId = (await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [leadId, agentId] })).id;
    functionId = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Site", slug: "site" })).id;
    await ctx.db.update(businessFunctions).set({ leadAgentId: leadId, status: "running" }).where(eq(businessFunctions.id, functionId));
    await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }));
    await ctx.services.northStars.set(companyId, functionId, { statement: "More people read the site each day.", measureKey: "readers", doneValue: 1000 });
    hypothesisId = newId();
    await ctx.db.insert(hypotheses).values({ id: hypothesisId, companyId, teamId, businessFunctionId: functionId, slug: "long-pages", title: "Long pages keep readers", statement: "Long pages keep readers.", measureKey: "readers", expected: {}, scope: "piece", status: "testing" });
    goalId = newId();
    await ctx.db.insert(goals).values({ id: goalId, companyId, businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 100, target: 200, startOn: inDays(-7).toISOString().slice(0, 10), endOn: inDays(60).toISOString().slice(0, 10), approach: "Two long pages each week.", status: "active" });
    await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "Write a long page", description: "", status: "scheduled", priority: 0, assignee: { kind: "agent", id: agentId }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, null, { silentAssign: true, startsAt: inDays(3), goalId }),
    );
  });
  const promptOf = async (agent: string, taskId: string | null) => {
    await run();
    const call = ctx.fakeAdapter.calls.filter((c) => c.env.HOS_AGENT_ID === agent && (taskId ? c.env.HOS_TASK_ID === taskId : !c.env.HOS_TASK_ID)).at(-1);
    expect(call, "a run of the agent").toBeDefined();
    return call!.prompt;
  };

  it("a run of the lead has the section with the north star, the goals, the schedule and the hypotheses", async () => {
    const t = await createTask(ctx, companyId, { title: "Read the numbers", businessFunctionId: functionId, assignee: { kind: "agent", id: leadId }, status: "todo" });
    const prompt = await promptOf(leadId, t.id);
    expect(prompt).toContain(heading);
    const section = sectionNamed(prompt, heading);
    expect(section).toContain('North star: "More people read the site each day."');
    expect(section).toContain("- Measure: readers (Readers: count, read from An agent of the team)");
    expect(section).toContain("Done value: 1000");
    expect(section).toContain(`Goal ${goalId}: readers from 100 to 200`);
    expect(section).toContain("Status: no-data");
    expect(section).toContain('Hypothesis: "Long pages keep readers"');
    expect(section).toContain(`"Write a long page" (Writer), for goal ${goalId}`);
    expect(section).toContain('"Long pages keep readers" (testing)');
  });

  it("a run of another agent has one line, and the goal its task serves", async () => {
    const t = await createTask(ctx, companyId, { title: "Write a page", businessFunctionId: functionId, assignee: { kind: "agent", id: agentId }, status: "todo" });
    await ctx.db.update(tasks).set({ goalId }).where(eq(tasks.id, t.id));
    const prompt = await promptOf(agentId, t.id);
    const section = sectionNamed(prompt, heading);
    expect(section).toContain("North star: More people read the site each day. (readers: no settled reading yet, done at 1000).");
    expect(section).toContain(`Your task serves goal ${goalId}: readers from 100 to 200`);
    expect(section).not.toContain("Write a long page");
  });

  it("a run of another agent leaves out a goal of another function that its task names", async () => {
    const otherFunction = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Blog", slug: "blog" })).id;
    const otherGoal = newId();
    await ctx.db.insert(goals).values({ id: otherGoal, companyId, businessFunctionId: otherFunction, hypothesisId, measureKey: "readers", startValue: 1, target: 2, startOn: inDays(-7).toISOString().slice(0, 10), endOn: inDays(60).toISOString().slice(0, 10), approach: "Another goal.", status: "active" });
    const t = await createTask(ctx, companyId, { title: "Write a page", businessFunctionId: functionId, assignee: { kind: "agent", id: agentId }, status: "todo" });
    await ctx.db.update(tasks).set({ goalId: otherGoal }).where(eq(tasks.id, t.id));
    const prompt = await promptOf(agentId, t.id);
    const section = sectionNamed(prompt, heading);
    expect(section).toContain("North star: More people read the site each day.");
    expect(section).not.toContain(otherGoal);
  });

  it("a function with no north star has no section", async () => {
    await ctx.db.update(northStars).set({ status: "ended" }).where(eq(northStars.businessFunctionId, functionId));
    const t = await createTask(ctx, companyId, { title: "Read the numbers", businessFunctionId: functionId, assignee: { kind: "agent", id: leadId }, status: "todo" });
    expect(await promptOf(leadId, t.id)).not.toContain(heading);
  });

  /** Plan Task M5, PRD 4.15.5 and AC 27: each run reads the pages its row of the table names, in that order. */
  describe("the pages of the run", () => {
    const BANK = "hos-acme-site-team";
    const sectionOf = (prompt: string) => sectionNamed(prompt, heading);
    /** The north star page is made after the commit of the north star. This waits for its row, then gives it a body. */
    async function northStarPage(): Promise<string> {
      const deadline = Date.now() + 5000;
      for (;;) {
        const [row] = await ctx.db.select().from(memoryPages).where(and(eq(memoryPages.businessFunctionId, functionId), eq(memoryPages.slug, "north-star")));
        if (row) {
          ctx.hindsight.setMentalModelContent(BANK, row.modelId!, "Body of What moves readers.");
          return row.id;
        }
        if (Date.now() > deadline) throw new Error("no north star page");
        await new Promise((r) => setTimeout(r, 20));
      }
    }
    async function aPage(kind: "tried" | "effects" | "goal" | "hypothesis", slug: string, ownerId: string | null, name: string): Promise<string> {
      const made = await ctx.hindsight.createPage(BANK, { name, sourceQuery: "q", parentId: null, tags: [], maxTokens: 1500, trigger: { refreshAfterConsolidation: true } });
      ctx.hindsight.setMentalModelContent(BANK, made.modelId, `Body of ${name}.`);
      const id = newId();
      await ctx.db.insert(memoryPages).values({ id, companyId, teamId, businessFunctionId: functionId, kind, ownerId, slug, pageId: made.pageId, modelId: made.modelId, name, sourceQuery: "q", tags: [] });
      return id;
    }
    const allPages = async () => {
      await northStarPage();
      await aPage("tried", "tried", null, "What we tried");
      await aPage("effects", "effects", null, "Decisions and their effects");
      await aPage("goal", `goal-${goalId}`, goalId, "How the goal is going");
      await aPage("hypothesis", "hypothesis-long-pages", hypothesisId, "Evidence on: Long pages");
    };
    const order = (section: string, names: string[]) => {
      const at = names.map((name) => section.indexOf(`Body of ${name}.`));
      for (const [i, index] of at.entries()) expect(index, names[i]).toBeGreaterThan(-1);
      expect([...at].sort((a, b) => a - b)).toEqual(at);
    };
    const leadTask = async (openedWith: "plan_ahead" | "goal_ended" | "strategy_review" | null, over: { goalId?: string | null; description?: string } = {}) => {
      const t = await ctx.db.transaction((tx) =>
        ctx.services.tasks.createWithin(tx, companyId, { title: "Loop task", description: over.description ?? "", status: "todo", priority: 0, assignee: { kind: "agent", id: leadId }, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, null, { goalId: over.goalId ?? null, ...(openedWith ? { openedWith } : {}) }),
      );
      return t.id;
    };

    it("a run on a task with a goal reads the goal's page, then its hypothesis's page", async () => {
      await allPages();
      const t = await createTask(ctx, companyId, { title: "Write a page", businessFunctionId: functionId, assignee: { kind: "agent", id: agentId }, status: "todo" });
      await ctx.db.update(tasks).set({ goalId }).where(eq(tasks.id, t.id));
      const section = sectionOf(await promptOf(agentId, t.id));
      order(section, ["How the goal is going", "Evidence on: Long pages"]);
      expect(section).not.toContain("Body of What we tried.");
      expect(section).not.toContain("Body of What moves readers.");
    });

    it("plan_ahead reads the pages of each goal in the task, then What moves", async () => {
      await allPages();
      const id = await leadTask("plan_ahead", { description: `Goal ${goalId} has no work on the schedule.` });
      const section = sectionOf(await promptOf(leadId, id));
      order(section, ["How the goal is going", "Evidence on: Long pages", "What moves readers"]);
      expect(section).not.toContain("Body of What we tried.");
    });

    it("a task of Plan the schedule reads the pages of each goal, then What moves", async () => {
      await allPages();
      // The routine that the server keeps for the function. Its task names no goal, so it reads each active goal.
      const { routine } = await ctx.services.routines.create(companyId, RoutineCreate.parse({ name: "Plan the schedule", taskTitle: "Plan the schedule", agentId: leadId, businessFunctionId: functionId }), null);
      await ctx.db.update(routines).set({ keptKey: "plan-the-schedule" }).where(eq(routines.id, routine.id));
      const id = await leadTask(null, { description: "Plan the schedule of each goal that needs work." });
      const runId = newId();
      await ctx.db.insert(routineRuns).values({ id: runId, companyId, routineId: routine.id, trigger: "schedule", outcome: "materialised", taskId: id });
      await ctx.db.update(tasks).set({ routineRunId: runId }).where(eq(tasks.id, id));
      const section = sectionOf(await promptOf(leadId, id));
      order(section, ["How the goal is going", "Evidence on: Long pages", "What moves readers"]);
      expect(section).not.toContain("Body of What we tried.");
    });

    it("goal_ended reads the goal's two pages, then What we tried", async () => {
      await allPages();
      const id = await leadTask("goal_ended", { goalId });
      const section = sectionOf(await promptOf(leadId, id));
      order(section, ["How the goal is going", "Evidence on: Long pages", "What we tried"]);
      expect(section).not.toContain("Body of Decisions and their effects.");
    });

    it("strategy_review reads What moves, What we tried, Decisions, then the pages of each active goal", async () => {
      await allPages();
      const id = await leadTask("strategy_review");
      const section = sectionOf(await promptOf(leadId, id));
      for (const name of ["What moves readers", "What we tried", "Decisions and their effects", "How the goal is going", "Evidence on: Long pages"]) expect(section, name).toContain(`Body of ${name}.`);
      order(section.slice(section.indexOf("### Pages of the team")), ["What moves readers", "What we tried", "Decisions and their effects"]);
    });

    it("a page that does not fit is listed by name and id, and a page that fails to load is left out and the run starts", async () => {
      await allPages();
      await ctx.db.update(businessFunctions).set({ pacing: { outcomePagesChars: 800 } }).where(eq(businessFunctions.id, functionId));
      const [row] = await ctx.db.select().from(memoryPages).where(and(eq(memoryPages.businessFunctionId, functionId), eq(memoryPages.slug, "hypothesis-long-pages")));
      ctx.hindsight.setMentalModelContent(BANK, row!.modelId!, "z ".repeat(600));
      const [tried] = await ctx.db.select().from(memoryPages).where(and(eq(memoryPages.businessFunctionId, functionId), eq(memoryPages.slug, "tried")));
      ctx.hindsight.banks.get(BANK)!.models.delete(tried!.modelId!);
      const id = await leadTask("goal_ended", { goalId });
      const section = sectionOf(await promptOf(leadId, id));
      expect(section).toContain("Body of How the goal is going.");
      expect(section).toContain(`"Evidence on: Long pages" (page ${row!.id}).`);
      expect(section).not.toContain("What we tried");
      expect((await latestRun(id)).status).toBe("completed");
    });

    /** Plan Task F3: the recall by the task's title is gone. The goal recall stays, with the budget it had. */
    it("a run on a task with a goal recalls once, by the approach and the hypothesis with its tag, within 750 tokens", async () => {
      const recall = vi.spyOn(ctx.hindsight, "recall");
      try {
        const t = await createTask(ctx, companyId, { title: "Write a page", businessFunctionId: functionId, assignee: { kind: "agent", id: agentId }, status: "todo" });
        await ctx.db.update(tasks).set({ goalId }).where(eq(tasks.id, t.id));
        await promptOf(agentId, t.id);
        const queries = recall.mock.calls.map(([, query]) => query);
        expect(queries).toHaveLength(1);
        expect(queries[0]!.query).toBe("Two long pages each week. Long pages keep readers");
        expect(queries[0]!.tagGroups).toHaveLength(2);
        expect(queries[0]!.tagGroups[0]!.match).toBe("any_strict");
        expect(queries[0]!.tagGroups[1]).toEqual({ tags: ["hypothesis:long-pages"], match: "all_strict" });
        expect(queries[0]!.maxTokens).toBeLessThanOrEqual(750);
      } finally {
        recall.mockRestore();
      }
    });
  });

  it("the goal recall puts its hits in the prompt, and a failure of it leaves the prompt with no memory", async () => {
    const hit = { id: "m-1", text: "Long pages kept readers in October.", type: "world", tags: [], occurredAt: null, mentionedAt: null };
    const recall = vi.spyOn(ctx.hindsight, "recall").mockResolvedValueOnce([hit]);
    try {
      const t = await createTask(ctx, companyId, { title: "Write a page", businessFunctionId: functionId, assignee: { kind: "agent", id: agentId }, status: "todo" });
      await ctx.db.update(tasks).set({ goalId }).where(eq(tasks.id, t.id));
      expect(await promptOf(agentId, t.id)).toContain("Long pages kept readers in October.");
    } finally {
      recall.mockRestore();
    }
    const down = vi.spyOn(ctx.hindsight, "recall").mockRejectedValueOnce(new Error("down"));
    try {
      const t = await createTask(ctx, companyId, { title: "Write another page", businessFunctionId: functionId, assignee: { kind: "agent", id: agentId }, status: "todo" });
      await ctx.db.update(tasks).set({ goalId }).where(eq(tasks.id, t.id));
      expect(await promptOf(agentId, t.id)).not.toContain("## What you and your team already know");
      expect(down).toHaveBeenCalled();
    } finally {
      down.mockRestore();
    }
  });

  it("a check-in of the lead, with no task, has the section", async () => {
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${leadId}/wakeup`, {})).status).toBeLessThan(300);
    const prompt = await promptOf(leadId, null);
    expect(prompt).toContain(heading);
    expect(prompt).toContain(`Goal ${goalId}`);
  });
});

/** Plan 2026-11-24, Task G2: the lead reads its team's records in its prompt. Another agent does not. */
describe("the team's records in the run prompt", () => {
  const heading = "## Your team, from its records";
  let functionId: string;
  let leadId: string;
  beforeEach(async () => {
    leadId = (await hireAgent(ctx, companyId, { name: "Editor", title: "E", harness: { kind: "fake", config: {} } })).id;
    const teamId = (await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [leadId, agentId] })).id;
    functionId = (await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Site", slug: "site" })).id;
    const pipeline = await ctx.services.pipelines.createPipeline(
      companyId,
      { key: "site-steps", name: "Steps", description: "", intakeForm: [], stages: [{ key: "draft", name: "Draft", description: "", ownerAgentId: agentId, isTerminal: true, slaMinutes: null, position: 0 }] },
      { kind: "user", id: ctx.operator.id },
    );
    await ctx.db.update(businessFunctions).set({ leadAgentId: leadId, status: "running", pipelineId: pipeline.id }).where(eq(businessFunctions.id, functionId));
    const measureId = (await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }))).id;
    const hypothesisId = newId();
    await ctx.db.insert(hypotheses).values({ id: hypothesisId, companyId, teamId, businessFunctionId: functionId, slug: "long-pages", title: "Long pages keep readers", statement: "Readers stay on pages that answer the whole question.", measureKey: "readers", expected: {}, scope: "piece", status: "proposed" });
    await ctx.db.insert(experiments).values({ id: newId(), companyId, businessFunctionId: functionId, question: "Does a long title bring more readers?", choiceField: "title", values: ["long", "short"], measureId, expected: "Long titles win.", startedAt: "2026-11-20", reviewOn: "2026-12-04", status: "running" });
    const trigger = { kind: "schedule", schedule: { kind: "cron", expression: "0 7 * * *", timeZone: "America/Denver" } };
    await ctx.services.routines.create(companyId, RoutineCreate.parse({ name: "Trend watch", taskTitle: "Trend watch", agentId, businessFunctionId: functionId, trigger }), null);
  });
  const promptOf = async (agent: string, taskId: string) => {
    await run();
    const call = ctx.fakeAdapter.calls.filter((c) => c.env.HOS_AGENT_ID === agent && c.env.HOS_TASK_ID === taskId).at(-1);
    expect(call, "a run of the agent").toBeDefined();
    return call!.prompt;
  };

  it("the lead's prompt lists the agents, routines, experiments and open hypotheses of its function", async () => {
    const t = await createTask(ctx, companyId, { title: "Read the numbers", businessFunctionId: functionId, assignee: { kind: "agent", id: leadId }, status: "todo" });
    const prompt = await promptOf(leadId, t.id);
    const section = prompt.slice(prompt.indexOf(heading), prompt.indexOf("\n## ", prompt.indexOf(heading) + heading.length));
    for (const needle of [
      heading,
      "- Editor: owns no stage.",
      "- Writer: owns Draft.",
      "- Trend watch: every day at 07:00 (America/Denver), Writer.",
      '- "Does a long title bring more readers?", review on 2026-12-04.',
      '- "Long pages keep readers": "Readers stay on pages that answer the whole question." (proposed)',
    ]) expect(section, needle).toContain(needle);
  });

  it("another agent's prompt has no records section", async () => {
    const t = await createTask(ctx, companyId, { title: "Write a page", businessFunctionId: functionId, assignee: { kind: "agent", id: agentId }, status: "todo" });
    expect(await promptOf(agentId, t.id)).not.toContain(heading);
  });
});

/** 2026-11-19: the Editor and the Producer, woken by hand, read only 1 sentence of the wake and did nothing. */
describe("a run with no task", () => {
  it("shows a lead its team's open work, and the words of the agent that blocked a task", async () => {
    const reviewer = await hireAgent(ctx, companyId, { name: "Reviewer", title: "R", harness: { kind: "fake", config: {} } });
    const team = await createTeam(ctx, companyId, { name: "Video", slug: "video", leadAgentId: agentId, agentIds: [agentId, reviewer.id] });
    const fn = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: "Channel", slug: "channel" });
    const review = (await createTask(ctx, companyId, { title: "Review the draft", status: "in_progress", businessFunctionId: fn.id, assignee: { kind: "agent", id: reviewer.id } })) as { id: string; identifier: string };
    const run = await startRun(ctx, companyId, reviewer.id, review.id);
    expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${review.id}/block`, { reason: "Open the Editor's fix task with my list." }, boundAgent(reviewer.apiKey.token, run.id))).status).toBe(200);
    await finishRun(ctx, run.id);
    // The Reviewer's own wake from the task's creation would take the task back. The Reviewer has blocked it.
    await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, reviewer.id));

    await ctx.runtime.wakes.enqueue(null, { companyId, agentId, taskId: null, reason: "manual", detail: "by hand", requestedBy: null, payload: {} });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    // The lead page about the block runs first, with the Reviewer's words.
    expect(ctx.fakeAdapter.calls.find((call) => call.prompt.includes("## What looks stuck"))!.prompt).toContain("Open the Editor's fix task with my list");
    const prompt = ctx.fakeAdapter.calls.find((call) => call.prompt.includes("Someone woke you by hand."))!.prompt;
    expect(prompt).toMatch(/Someone woke you by hand\.\n- Asked by the server at \d{4}-\d{2}-\d{2}T/);
    expect(prompt).toContain("## Your team's open work");
    expect(prompt).toContain("- You lead this team.");
    expect(prompt).toContain(`${review.identifier} "Review the draft": blocked, Reviewer, blocked (agent_blocked)`);
    expect(prompt).toContain("Open the Editor's fix task with my list");
  });
});
