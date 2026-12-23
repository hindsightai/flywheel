import { existsSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { agentApiKeys, agentWakeupRequests, agents, businessFunctions, deliverableTypes, documents, goals, hypotheses, newId, northStars, pipelineStages, rules as ruleRows, runEvents, runs as runRows, tasks, teams } from "@hindsightai/db";
import { toolDefinitionChars } from "@hindsightai/agent-mcp";
import { MeasureDefine, TaskCreate, findSolution, isNeedsYou } from "@hindsightai/shared";
import { aGrantedCatalog, aWorkProduct, asAgent, boundAgent, createBusinessFunctionWithNoGuardrails, createCompany, createTask, createTeam, finishRun, hireAgent, stagesForType, startRun, wakesFor } from "../support/fixtures";
import { openThePlan } from "../support/open-the-plan";
import { createTestContext, type TestContext } from "../support/harness";
import { MAX_CARRY_ONS, SESSION_MAX_CONTEXT_TOKENS } from "../../src/runtime/executor";
import { sectionNamed } from "./prompt/base";
import { companySharedDir } from "../../src/runtime/workdir";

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
async function anOpenedTeam(words: string, additionalInstructions = "") {
  const actor = { kind: "user" as const, id: ctx.operator.id };
  const made = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Example channel", additionalInstructions, variables: {}, harness: { kind: "fake", model: null } }, actor);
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

describe("the size of each part of the prompt on the run", () => {
  it("sends the reduced skill set to the harness for a direct assignment with a work product", async () => {
    const lab = await createTestContext({ singleOwner: true }, { runtime: "manual", databaseSuffix: "direct_prompt" });
    try {
      const company = await createCompany(lab);
      const made = await lab.services.solutions.instantiate(company.id, "start-from-nothing", {
        name: "Field handoff", want: "Write a checklist for the next shift.", variables: {}, harness: { kind: "fake", model: null },
      }, { kind: "user", id: lab.operator.id });
      const [assignment] = await lab.db.select().from(tasks).where(eq(tasks.businessFunctionId, made.businessFunctionId));
      expect(assignment!.workProductId).toBeTruthy();
      expect((await lab.services.skills.forAgent(company.id, made.agentIds[0]!)).some(skill => skill.slug === "writing-for-a-reader")).toBe(true);
      await lab.runtime.tick();
      await lab.runtime.drain();
      const call = lab.fakeAdapter.calls.find(c => c.env.FLYWHEEL_TASK_ID === assignment!.id)!;
      expect(call.prompt).toContain("Write a checklist for the next shift.");
      expect(call.prompt).not.toContain("writing-for-a-reader");
    } finally {
      await lab.close();
    }
  }, 60000);

  it("the event of the built prompt holds the characters of each section and of the tool definitions", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    await run();
    const { id: runId } = await latestRun(t.id);
    const events = await ctx.db.select().from(runEvents).where(eq(runEvents.runId, runId));
    const built = events.find((event) => event.kind === "system" && event.data.message === "prompt built")!.data as { chars: number; sections: Record<string, number>; toolDefinitionChars: number };
    const prompt = ctx.fakeAdapter.calls.find((call) => call.env.FLYWHEEL_TASK_ID === t.id)!.prompt;
    expect(built.chars).toBe(prompt.length);
    // The column is `jsonb`, which does not keep the order of the keys.
    expect(Object.keys(built.sections).sort()).toEqual(prompt.split("\n").filter((line) => line.startsWith("## ")).map((line) => line.slice(3)).sort());
    expect(Object.values(built.sections).reduce((sum, chars) => sum + chars, 0)).toBe(prompt.length - prompt.indexOf("## "));
    // The tool server lists the tools that the claims of the agent give. The event holds the size of those definitions.
    const claims = ctx.fakeAdapter.calls.find((call) => call.env.FLYWHEEL_TASK_ID === t.id)!.env.FLYWHEEL_AGENT_CLAIMS!.split(",").filter(Boolean);
    expect(built.toolDefinitionChars).toBe(toolDefinitionChars(claims));
    expect(built.toolDefinitionChars).toBeGreaterThan(toolDefinitionChars([]));
  });
});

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
    expect(isNeedsYou(reason)).toBe(false);
    // The continuation limit stops the loop. The supervisor can see the stalled task.
    await run();
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${t.id}`)).json()).items).toHaveLength(4);
  });

  it("the boss's comment replaces the carry-on, so the run says the boss commented", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    await run();
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${t.id}/comments`, { body: "Use the second voice." });
    await run();
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(call.env.FLYWHEEL_WAKE_REASON).toBe("commented");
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
  /**
   * 2026-11-30: a lead asked the boss a question that did not stop its task, sent a north star for approval, and
   * stopped. Neither puts a sentence on the task, so the server woke the lead to carry on. That run did nothing, so
   * the server woke it once more, 11 seconds later.
   */
  describe("a run that asked the boss and stopped", () => {
    const question = { kind: "questions", title: "Which page?", payload: { blocksTask: false, questions: [{ id: "q1", prompt: "Which page?", options: [{ id: "a", label: "The form" }, { id: "b", label: "The calendar" }] }] } };
    async function asksAndStops(behaviour: { noComment?: boolean }) {
      const t = await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
      ctx.fakeAdapter.behave({ sleepMs: 60_000, ...behaviour });
      await ctx.runtime.tick();
      const asked = await ctx.services.interactions.ask(companyId, agentId, t.id, (await latestRun(t.id)).id, question as never);
      await ctx.fakeAdapter.releaseAll();
      await ctx.runtime.drain();
      ctx.fakeAdapter.behave({});
      return { t, asked };
    }
    const sources = async (taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${taskId}`)).json()).items.map((r: { invocationSource: string }) => r.invocationSource);

    it("is not woken to carry on, and the answer starts the next run", async () => {
      const { t, asked } = await asksAndStops({});
      expect(await latestRun(t.id)).toMatchObject({ status: "completed", outcome: "advanced" });
      expect((await wakesFor(ctx, companyId, agentId)).filter((wake) => wake.reason === "continuation")).toEqual([]);
      await run();
      expect(await sources(t.id)).toEqual(["assigned"]);
      expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/respond`, { answers: [{ questionId: "q1", optionIds: ["a"] }] })).status).toBe(200);
      await run();
      expect(await sources(t.id)).toEqual(["question_answered", "assigned"]);
    });

    it("is not woken again when the run did nothing else, and the task does not say that a run changed nothing", async () => {
      const { t } = await asksAndStops({ noComment: true });
      expect(await latestRun(t.id)).toMatchObject({ status: "completed", outcome: "no_progress" });
      expect((await wakesFor(ctx, companyId, agentId)).filter((wake) => wake.reason === "continuation")).toEqual([]);
      expect((await task(t.id)).blockedReason).toBeNull();
    });

    it("is woken to carry on again once the boss has answered and the next run stops with nothing asked", async () => {
      const { t, asked } = await asksAndStops({});
      expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/respond`, { answers: [{ questionId: "q1", optionIds: ["a"] }] })).status).toBe(200);
      await run();
      await run();
      expect(await sources(t.id)).toEqual(["continuation", "question_answered", "assigned"]);
    });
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
    expect(call.env).toMatchObject({ FLYWHEEL_COMPANY_ID: companyId, FLYWHEEL_AGENT_ID: agentId, FLYWHEEL_TASK_ID: t.id, FLYWHEEL_WAKE_REASON: "assigned" });
    expect(call.mcp.args[0]).toMatch(/flywheel-agent-mcp\.mjs$/);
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
    const call = ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === parent.id);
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
  /** An agent changes its own charter, and its next run reads the new text. */
  it("the next run's system prompt has the charter the agent wrote with change_charter", async () => {
    const editor = await hireAgent(ctx, companyId, { name: "Editor", title: "E", charter: "Edit hard.", harness: { kind: "fake", config: {} } });
    const first = await startRun(ctx, companyId, editor.id, null);
    const res = await ctx.request("POST", "/api/v1/agents/me/charter", { body: "Edit hard. Cut every draft by a third.", reason: "Shorter drafts got more replies." }, boundAgent(editor.apiKey.token, first.id));
    expect(res.status, await res.clone().text()).toBe(200);
    await finishRun(ctx, first.id);
    await createTask(ctx, companyId, { title: "Edit the hook", assignee: { kind: "agent", id: editor.id }, status: "todo" });
    await run();
    const call = ctx.fakeAdapter.calls.filter((c) => c.env.FLYWHEEL_AGENT_ID === editor.id).at(-1);
    expect(call, "a run of the Editor").toBeDefined();
    expect(call!.systemPrompt).toContain("Cut every draft by a third.");
  });
  it("gives the custom lead the assignment limits and distinguishes them from requests for standing rules", async () => {
    const limits = "Keep the work internal. Use public research. Do not contact anyone or publish externally.";
    const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", {
      name: "", team: { kind: "new", name: "Competitive intelligence" }, variables: {},
      harness: { kind: "fake", model: null }, want: "Maintain competitive sales battlecards.", additionalInstructions: limits,
    }, { kind: "user", id: ctx.operator.id });
    await run();
    const call = ctx.fakeAdapter.calls.find((c) => made.taskIds.includes(c.env.FLYWHEEL_TASK_ID!));
    expect(call?.prompt).toContain(limits);
    expect(call?.systemPrompt).toContain("Do not use propose_rule to repeat or distribute those instructions");
  });

  /**
   * The run of a function's task reads what the person told the team.
   *
   * Before this the answer sat on the closed setup item, and the agent asked the person the question again.
   */
  it("the prompt of a function's task names the function and the boss's answer, and never a case", async () => {
    const { made, begun } = await anOpenedTeam("One subject, one video each.", "Keep drafts internal.");
    await run();
    const call = ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === begun.id);
    expect(call, "a run on the Editor's task").toBeDefined();
    expect(call!.prompt).toContain("## Your business function");
    expect(call!.prompt).toContain(`businessFunctionId ${made.businessFunctionId}. pipelineId ${made.pipelineId}.`);
    expect(call!.prompt).toMatch(/- Document: "What the boss told the team", key "[a-z-]+", documentId [0-9a-f-]{36}, [\d,]+ characters, changed \d{4}-\d{2}-\d{2}\./);
    expect(call!.prompt).toContain("One subject, one video each.");
    expect(call!.prompt).toContain("Keep drafts internal.");
    expect(call!.prompt).not.toMatch(/work item|read_case_context|_case\b/);
  });
  /**
   * Two channels from one entry each write `videos/channel.json`. A function installed now gets a folder of its own,
   * functions/<slug>. A function made before folders keeps the shared directory, where its files already are.
   */
  it("gives a function installed now the folder of its slug, and a function from before folders the shared directory", async () => {
    const { made, begun } = await anOpenedTeam("One subject, one video each.");
    await run();
    const shared = companySharedDir({ instanceDir: undefined, companyId });
    const [fn] = await ctx.db.select({ slug: businessFunctions.slug, workDir: businessFunctions.workDir }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(fn!.workDir).toBeNull();
    const folderLine = (taskId: string) => sectionNamed(ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === taskId)!.prompt, "## Your business function").split("\n").find((line) => line.startsWith("- Folder of this function: "));
    expect(folderLine(begun.id)).toBe(`- Folder of this function: ${join(shared, "functions", fn!.slug)}. The files of this function's own work are kept here.`);
    expect(existsSync(join(shared, "functions", fn!.slug))).toBe(true);

    await ctx.db.update(businessFunctions).set({ workDir: "." }).where(eq(businessFunctions.id, made.businessFunctionId));
    const [editor] = await ctx.db.select().from(agents).where(and(eq(agents.teamId, made.teamId), eq(agents.solutionRoleKey, "editor")));
    const next = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Script the video after", businessFunctionId: made.businessFunctionId, assignee: { kind: "agent", id: editor!.id } }), { kind: "user", id: ctx.operator.id });
    await run();
    expect(folderLine(next.id)).toBe(`- Folder of this function: ${shared}. The files of this function's own work are kept here.`);
  });
  /** 2026-12-02: one organization ran two YouTube channels from one entry, and nothing told an agent which was its own. */
  it("names the other function from the same entry with its folder in each prompt, and says each run works only on its own", async () => {
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const { made: first, begun: firstTask } = await anOpenedTeam("One subject, one video each.");
    const second = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Second channel", variables: {}, harness: { kind: "fake", model: null } }, actor);
    await openThePlan(ctx, companyId, second, "run-a-youtube-channel", "Cartoons about cats.");
    const [secondEditor] = await ctx.db.select().from(agents).where(and(eq(agents.teamId, second.teamId), eq(agents.solutionRoleKey, "editor")));
    const secondTask = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Script the first cat video", businessFunctionId: second.businessFunctionId, assignee: { kind: "agent", id: secondEditor!.id } }), actor);
    await run();
    const shared = companySharedDir({ instanceDir: undefined, companyId });
    const rows = await ctx.db.select({ id: businessFunctions.id, name: businessFunctions.name, slug: businessFunctions.slug }).from(businessFunctions).where(eq(businessFunctions.companyId, companyId));
    const byId = new Map(rows.map((row) => [row.id, row]));
    const linesOf = (taskId: string) => sectionNamed(ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === taskId)!.prompt, "## Your business function").split("\n");
    const others = (taskId: string) => linesOf(taskId).filter((line) => line.startsWith("- Another function from the same catalog entry: "));
    const one = byId.get(first.businessFunctionId)!;
    const two = byId.get(second.businessFunctionId)!;
    expect(others(secondTask.id)).toEqual([`- Another function from the same catalog entry: ${JSON.stringify(one.name)}, businessFunctionId ${one.id}, folder ${join(shared, "functions", one.slug)}.`]);
    expect(others(firstTask.id)).toEqual([`- Another function from the same catalog entry: ${JSON.stringify(two.name)}, businessFunctionId ${two.id}, folder ${join(shared, "functions", two.slug)}.`]);
    for (const taskId of [firstTask.id, secondTask.id]) expect(linesOf(taskId)).toContain("- The work, the folders, the files and the accounts of each other function belong to that function. The folder of a function does not include the folders of other functions. This run works only on its own function.");
    expect(linesOf(secondTask.id)).toContain(`- Folder of this function: ${join(shared, "functions", two.slug)}. The files of this function's own work are kept here.`);
  });
  it("names no other function when the function is the only one from its entry", async () => {
    const { begun } = await anOpenedTeam("One subject, one video each.");
    await run();
    expect(ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === begun.id)!.prompt).not.toMatch(/Another function from the same catalog entry|each other function/);
  });
  it("the line of the channel study says what the document is for, right after its title", async () => {
    const { begun } = await anOpenedTeam("One subject, one video each.");
    await run();
    const call = ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === begun.id);
    expect(call, "a run on the Editor's task").toBeDefined();
    const purpose = findSolution("run-a-youtube-channel")!.documents.find((d) => d.key === "channel-study")!.purpose!;
    const study = call!.prompt.split("\n").find((line) => line.startsWith('- Document: "Channel study"'));
    expect(study?.startsWith(`- Document: "Channel study". For: ${purpose} Key "channel-study", documentId `), study).toBe(true);
    expect(study).toMatch(/, documentId [0-9a-f-]{36}, [\d,]+ characters, changed \d{4}-\d{2}-\d{2}\./);
    // A document whose entry gives no purpose keeps the line it had.
    expect(call!.prompt).toMatch(/- Document: "What the boss told the team", key "answers"/);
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
    const call = ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === begun.id);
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
      return ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === task!.id)!.prompt;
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
    const call = ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === begun.id);
    expect(call, "a run on the Editor's task").toBeDefined();
    const [team] = await ctx.db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.companyId, companyId));
    const byLead = ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_AGENT_ID === team!.leadAgentId && c.env.FLYWHEEL_TASK_ID);
    const byOther = ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_AGENT_ID !== team!.leadAgentId && c.env.FLYWHEEL_TASK_ID);
    expect(byLead, "a run of the lead").toBeDefined();
    expect(byOther, "a run of another agent").toBeDefined();
    // The section states who owns the plan, and that the plan is not accepted.
    const [fn] = await ctx.db.select({ name: businessFunctions.name }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(byOther!.prompt).toContain(`## Plan\n- The lead of ${JSON.stringify(fn!.name)} owns the plan.\n- Plan: not accepted.\n`);
    const prompt = byLead!.prompt;
    expect(prompt).toContain(`## Plan\n- You lead ${JSON.stringify(fn!.name)}. businessFunctionId ${made.businessFunctionId}.\n- Plan: not accepted.\n`);
    expect(prompt.indexOf("## Rules")).toBeLessThan(prompt.indexOf("## Plan\n"));
    expect(prompt.indexOf("## Your task")).toBeLessThan(prompt.indexOf("## Plan\n"));
    expect(prompt).toContain("#### How the team operates");
    // The documents are the last section. A body can hold a heading inside its fence.
    const documents = prompt.slice(prompt.indexOf("\n## Documents\n"));
    expect(documents.startsWith("\n## Documents\n")).toBe(true);
    expect(documents).toContain("What the boss told the team");
    expect(documents).not.toContain("(key: plan)");
    expect(documents).not.toContain("The measures that multiply into it");
  });
  /** The function's documents are lines of the function section. Only the person's answers print in full. */
  describe("the documents of a function in the prompt", () => {
    const GUIDE = "Short words.".repeat(1000);
    const guideLine = (prompt: string) => sectionNamed(prompt, "## Your business function").split("\n").find((line) => line.includes('key "style-guide"'));
    async function aTeamWithAStyleGuide() {
      const { made, begun } = await anOpenedTeam("One subject, one video each.");
      const guide = await ctx.services.documents.create(companyId, { ownerKind: "pipeline", ownerId: made.pipelineId!, key: "style-guide", title: "Style guide", body: GUIDE, summary: "Added the rule on headings." }, { kind: "user", id: ctx.operator.id });
      const promptOfTheTask = async () => {
        await run();
        return ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === begun.id)!.prompt;
      };
      return { made, guide, promptOfTheTask };
    }

    it("lists each document with its size and its last change, and prints only the boss's answers in full", async () => {
      const { made, guide, promptOfTheTask } = await aTeamWithAStyleGuide();
      const answers = (await ctx.services.documents.list(companyId, "pipeline", made.pipelineId!)).find((doc) => doc.key === "answers")!;
      const answersBody = (await ctx.services.documents.get(companyId, answers.id)).currentRevision.body;
      const prompt = await promptOfTheTask();
      expect(GUIDE).toHaveLength(12_000);
      expect(answersBody).toContain("One subject, one video each.");
      // The documents are the last section. A body can hold a heading inside its fence.
      expect(prompt.slice(prompt.indexOf("\n## Documents\n"))).toContain(answersBody);
      expect(prompt).not.toContain("Short words.Short words.");
      expect(guideLine(prompt)).toMatch(new RegExp(`^- Document: "Style guide", key "style-guide", documentId ${guide.id}, 12,000 characters, changed \\d{4}-\\d{2}-\\d{2}\\. Last change: "Added the rule on headings\\."$`));
      const lines = sectionNamed(prompt, "## Your business function").split("\n").filter((line) => line.startsWith("- Document: "));
      expect(lines.some((line) => line.includes(`key "answers", documentId ${answers.id}, ${answersBody.length.toLocaleString("en-US")} characters`))).toBe(true);
      expect(lines.some((line) => line.includes('key "plan"'))).toBe(false);
      expect(sectionNamed(prompt, "## Plan")).toContain("#### How the team operates");
    });

    it("leaves out the note of a document that an agent under review wrote", async () => {
      const { guide, promptOfTheTask } = await aTeamWithAStyleGuide();
      await ctx.db.update(documents).set({ sourceTrust: { state: "quarantined", sourceAgentId: agentId, sourceRunId: null, promotedBy: null, promotedAt: null } }).where(eq(documents.id, guide.id));
      const line = guideLine(await promptOfTheTask());
      expect(line).toMatch(new RegExp(`documentId ${guide.id}, 12,000 characters, changed \\d{4}-\\d{2}-\\d{2}\\.$`));
    });
  });
  /** The maker of a task attaches documents. Each one is 1 line that says who attached it. No attached document prints. */
  describe("the attached documents of a task in the prompt", () => {
    const operator = () => ({ kind: "user" as const, id: ctx.operator.id });
    const documentsOf = (prompt: string) => prompt.slice(prompt.indexOf("\n## Documents\n"));
    const documentLines = (prompt: string) => sectionNamed(prompt, "## Your business function").split("\n").filter((line) => line.startsWith("- Document: "));
    async function aTaskWithDocuments(bodies: Record<string, string>) {
      const { made, begun } = await anOpenedTeam("One subject, one video each.");
      const ids = new Map<string, string>();
      for (const [key, body] of Object.entries(bodies)) ids.set(key, (await ctx.services.documents.create(companyId, { ownerKind: "pipeline", ownerId: made.pipelineId!, key, title: `Title of ${key}`, body }, operator())).id);
      const attach = async (documentIds: string[]) => expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${begun.id}`, { documentIds })).status).toBe(200);
      const promptOfTheTask = async () => {
        await run();
        return ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === begun.id)!.prompt;
      };
      return { made, begun, id: (key: string) => ids.get(key)!, attach, promptOfTheTask };
    }

    it("gives each attached document 1 line that says who attached it, and prints no text of it", async () => {
      const guide = "Short words. ".repeat(100);
      const facts = "The price is 12.".repeat(1000);
      const { id, attach, promptOfTheTask } = await aTaskWithDocuments({ "style-guide": guide, "fact-sheet": facts, "link-map": "Home links to Prices." });
      const brand = await ctx.services.documents.create(companyId, { ownerKind: "company", ownerId: companyId, key: "brand", title: "Brand", body: "c".repeat(300) }, operator());
      await attach([id("fact-sheet"), brand.id, id("style-guide")]);
      const prompt = await promptOfTheTask();
      const documents = documentsOf(prompt);
      const by = `Attached by ${JSON.stringify(ctx.operator.displayName)}.`;
      const lineOf = (title: string, key: string, documentId: string, size: string) => `- Document: ${JSON.stringify(title)}, key ${JSON.stringify(key)}, documentId ${documentId}, ${size} characters, changed ${new Date().toISOString().slice(0, 10)}. ${by}`;
      const lines = documentLines(prompt);
      expect(lines.filter((line) => line.includes('key "style-guide"'))).toEqual([lineOf("Title of style-guide", "style-guide", id("style-guide"), "1,300")]);
      expect(lines.filter((line) => line.includes('key "fact-sheet"'))).toEqual([lineOf("Title of fact-sheet", "fact-sheet", id("fact-sheet"), "16,000")]);
      expect(lines.filter((line) => line.includes('key "link-map"'))).toEqual([expect.not.stringContaining("Attached by")]);
      expect(documents.split("\n").filter((line) => line.startsWith("- Document: "))).toEqual([lineOf("Brand", "brand", brand.id, "300")]);
      expect(documents.split("### ").slice(1).map((part) => part.split("\n")[0])).toEqual(['"What the boss told the team" (key: answers, document of the business function)']);
      for (const text of ["Short words. Short words.", "The price is 12.", "c".repeat(100), "Home links to Prices.", "Not printed"]) expect(prompt).not.toContain(text);
    });

    it("never prints an attached document that an agent under review wrote", async () => {
      const { id, attach, promptOfTheTask } = await aTaskWithDocuments({ notes: "The hidden words." });
      await attach([id("notes")]);
      await ctx.db.update(documents).set({ sourceTrust: { state: "quarantined", sourceAgentId: agentId, sourceRunId: null, promotedBy: null, promotedAt: null } }).where(eq(documents.id, id("notes")));
      const prompt = await promptOfTheTask();
      expect(prompt).not.toContain("The hidden words.");
      expect(documentsOf(prompt)).not.toContain("(key: notes,");
      expect(documentLines(prompt).filter((line) => line.includes('key "notes"'))).toEqual([expect.stringContaining("Not printed: its text is hidden until the boss publishes it.")]);
    });

    it("prints the boss's answers and a document of the task 1 time when the maker also attached them", async () => {
      const { made, begun, attach, promptOfTheTask } = await aTaskWithDocuments({});
      const answers = (await ctx.services.documents.list(companyId, "pipeline", made.pipelineId!)).find((doc) => doc.key === "answers")!;
      const own = await ctx.services.documents.create(companyId, { ownerKind: "task", ownerId: begun.id, key: "draft", title: "Draft", body: "The first line." }, operator());
      await attach([answers.id, own.id]);
      const documents = documentsOf(await promptOfTheTask());
      expect(documents.split("### ").slice(1).map((part) => part.split("\n")[0])).toEqual(['"What the boss told the team" (key: answers, document of the business function)', '"Draft" (key: draft, document of this task)']);
    });
  });
  it("puts the tools the agent can reach in the prompt", async () => {
    const w = await aGrantedCatalog(ctx, ["search_pages"], { defaultAction: "allow", connectionName: "Notion", withRun: false, companyId });
    await ctx.db.update(agents).set({ harness: { kind: "fake", config: {} } }).where(eq(agents.id, w.agent.id));
    await run();
    const call = ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === w.task!.id);
    expect(call, "a run on the task").toBeDefined();
    expect(call!.prompt).toContain("## Tools you can reach");
    expect(call!.prompt).toContain("Notion: docs and wiki.");
  });
  it("lists each connection slot of the entry that no reached tool fills", async () => {
    const { begun } = await anOpenedTeam("One subject, one video each.");
    await run();
    const call = ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === begun.id);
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
    const call = ctx.fakeAdapter.calls.find((c) => c.env.FLYWHEEL_TASK_ID === w.task!.id);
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
    const call = ctx.fakeAdapter.calls.filter((c) => c.env.FLYWHEEL_AGENT_ID === producer && !c.env.FLYWHEEL_TASK_ID).at(-1);
    expect(call, "a check-in of the Producer").toBeDefined();
    const [fn] = await ctx.db.select({ name: businessFunctions.name }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(call!.prompt).toContain(`## Plan\n- You lead ${JSON.stringify(fn!.name)}. businessFunctionId ${made.businessFunctionId}.\n- Plan: `);
  });
  /**
   * Live walk, WORKCH-6: the person answered the Writer's question and the task stayed blocked.
   *
   * The answer sets the task back to todo, clears the sentence, and wakes the agent on that task.
   */
  it("an answer to a block that needs the boss sets the task to todo and wakes the agent on it", async () => {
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
    expect(call.env).toMatchObject({ FLYWHEEL_TASK_ID: t.id, FLYWHEEL_WAKE_REASON: "question_answered" });
    expect(call.prompt).toContain("## What the boss answered");
    expect(call.prompt).toContain("```\nFile a Battlecard.\n```");
  });
  it("an agent whose question did not stop the task is woken on the task by the answer, and reads the operator's words in its prompt", async () => {
    const asker = await hireAgent(ctx, companyId, { name: "Asker", title: "A", harness: { kind: "fake", config: {} } });
    const t = await createTask(ctx, companyId, { title: "Pick a name", assignee: { kind: "agent", id: asker.id }, status: "todo" });
    await run(); // drains the `assigned` wake, so the next call is the answer's
    const asked = await (
      await ctx.request(
        "POST",
        `/api/v1/agents/me/tasks/${t.id}/interactions`,
        { kind: "questions", title: "Which name?", payload: { questions: [{ id: "q1", prompt: "Which name?", options: [{ id: "a", label: "Northstar" }, { id: "b", label: "Polestar" }] }] } },
        asAgent(asker.apiKey.token),
      )
    ).json();
    await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/respond`, { answers: [{ questionId: "q1", optionIds: ["a"], otherText: "Northstar, and drop the tagline." }] });
    await run();
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(asked.payload).toMatchObject({ blocksTask: false });
    expect(call.env).toMatchObject({ FLYWHEEL_TASK_ID: t.id, FLYWHEEL_WAKE_REASON: "question_answered" });
    expect(call.prompt).toContain("## What the boss answered");
    expect(call.prompt).toContain('The boss chose: "Northstar"');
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
    await rules.propose(companyId, { businessFunctionId: fn.id, text: "Cite every source.", reason: "Two cards had no source." }, person(), null);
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
    expect(prompt).toContain("## Rules\nObey every rule. A rule wins over your charter, the plan and anything below.\n");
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
    expect(call.env.FLYWHEEL_TASK_ID ?? "").toBe("");
    expect(rulesOf(call.prompt)!.sort()).toEqual([...expected].sort());
  });

  /** Plan Part E, Task E1: a person rule shows for its stage and role, with its count and its check. */
  describe("the boss rule with a scope", () => {
    async function aScopedTeam() {
      const team = await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards", agentIds: [agentId] });
      const fn = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: "Battlecards", slug: "battlecards" });
      const pipeline = await ctx.services.pipelines.createPipeline(
        companyId,
        { key: "cards", name: "Cards", description: "", intakeForm: [], stages: ["draft", "review"].map((key, position) => ({ key, name: key, description: "", ownerAgentId: null, isTerminal: position === 1, slaMinutes: null, position })) },
        person(),
      );
      const stageId = (key: string) => pipeline.stages.find((stage) => stage.key === key)!.id;
      const rule = async (text: string, over: { stageKey?: string; roleKey?: string; checkQuestion?: string }) => {
        const made = await ctx.services.rules.createWithin(ctx.db, companyId, { businessFunctionId: fn.id, text, reason: null, act: null, setting: null, source: "person", status: "active", stageKey: over.stageKey ?? null, roleKey: over.roleKey ?? null, checkQuestion: over.checkQuestion ?? null }, person());
        return made.id;
      };
      const checkKey = await rule("Name the source of each claim.", { checkQuestion: "Does each claim name its source?" });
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

    it("shows the check, the rules of the task's stage, and the rules of the agent's role", async () => {
      const { stageId, checkKey } = await aScopedTeam();
      await ctx.db.update(agents).set({ solutionRoleKey: "writer" }).where(eq(agents.id, agentId));
      await taskAt(stageId("draft"));
      await run();
      const rules = rulesOf(ctx.fakeAdapter.calls.at(-1)!.prompt)!;
      expect(rules).toContain(`- Name the source of each claim. Check: Does each claim name its source? (Rule key for record_review: ${checkKey}.)`);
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
      expect(rules).toContain(`- Name the source of each claim. Check: Does each claim name its source? (Rule key for record_review: ${checkKey}.)`);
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
    await ctx.services.northStars.set(companyId, functionId, { statement: "More people read the site each day.", body: null, measureKeys: ["readers"] }, { kind: "user", id: ctx.operator.id });
    hypothesisId = newId();
    await ctx.db.insert(hypotheses).values({ id: hypothesisId, companyId, teamId, businessFunctionId: functionId, slug: "long-pages", title: "Long pages keep readers", statement: "Long pages keep readers.", measureKey: "readers", expected: {}, scope: "piece", status: "testing" });
    goalId = newId();
    await ctx.db.insert(goals).values({ id: goalId, companyId, businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 100, target: 200, startOn: inDays(-7).toISOString().slice(0, 10), endOn: inDays(60).toISOString().slice(0, 10), approach: "Two long pages each week.", status: "active" });
    await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "Write a long page", description: "", status: "scheduled", priority: 0, assignee: { kind: "agent", id: agentId }, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, null, { silentAssign: true, startsAt: inDays(3), goalId }),
    );
  });
  const promptOf = async (agent: string, taskId: string | null) => {
    await run();
    const call = ctx.fakeAdapter.calls.filter((c) => c.env.FLYWHEEL_AGENT_ID === agent && (taskId ? c.env.FLYWHEEL_TASK_ID === taskId : !c.env.FLYWHEEL_TASK_ID)).at(-1);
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
    expect(section).not.toContain("Done value");
    expect(section).toContain(`Goal ${goalId}: readers from 100 to 200`);
    expect(section).toContain("Current: no settled reading yet. Latest reading: none yet.");
    expect(section).not.toContain("Status:");
    expect(section).toContain('Hypothesis: "Long pages keep readers"');
    expect(section).toContain(`"Write a long page" (Writer), for goal ${goalId}`);
    expect(section).toContain('"Long pages keep readers" (testing)');
  });

  it("a run of another agent has one line, and the goal its task serves", async () => {
    const t = await createTask(ctx, companyId, { title: "Write a page", businessFunctionId: functionId, assignee: { kind: "agent", id: agentId }, status: "todo" });
    await ctx.db.update(tasks).set({ goalId }).where(eq(tasks.id, t.id));
    const prompt = await promptOf(agentId, t.id);
    const section = sectionNamed(prompt, heading);
    expect(section).toContain("North star: More people read the site each day. (readers: no settled reading yet).");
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

  it("a check-in of the lead, with no task, has the section", async () => {
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${leadId}/wakeup`, {})).status).toBeLessThan(300);
    const prompt = await promptOf(leadId, null);
    expect(prompt).toContain(heading);
    expect(prompt).toContain(`Goal ${goalId}`);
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

it("turns the first successful owner run into a durable assignment for one fresh continuation", async () => {
  const lab = await createTestContext({ singleOwner: true, assignmentHandoff: true }, { runtime: "manual", databaseSuffix: "assignment_handoff" });
  try {
    const company = await createCompany(lab);
    const made = await lab.services.solutions.instantiate(company.id, "start-from-nothing", {
      name: "Inventory", want: "Estimate reorder timing. No purchases.", variables: {}, harness: { kind: "fake", model: null },
    }, { kind: "user", id: lab.operator.id });
    lab.fakeAdapter.behave({ sessionId: "planner" });
    await lab.runtime.tick();
    await lab.runtime.drain();
    const [draft] = lab.fakeAdapter.calls;
    expect(draft!.systemPrompt).toContain("concise, self-contained assignment");
    expect(draft!.prompt).toContain("No purchases.");
    const [saved] = await lab.db.select().from(runRows).where(eq(runRows.id, draft!.runId));
    expect(saved!.result?.assignmentBrief).toBe("Done.");
    lab.fakeAdapter.behave({ sessionId: "writer" });
    await lab.runtime.tick();
    await lab.runtime.drain();
    const writer = lab.fakeAdapter.calls[1]!;
    expect(writer.session).toBeNull();
    expect(writer.prompt).toContain("Done.");
    expect(writer.prompt).toContain("No purchases.");
    expect(writer.systemPrompt).toContain("acceptance criteria");
    expect(writer.systemPrompt).not.toContain("propose the most useful outcome");
    expect(writer.env.FLYWHEEL_TASK_ID).toBe(draft!.env.FLYWHEEL_TASK_ID);
    expect(await lab.db.select().from(tasks).where(eq(tasks.businessFunctionId, made.businessFunctionId))).toHaveLength(1);
  } finally {
    await lab.close();
  }
}, 60000);

it("delegates content design and checks decisions against current alternatives without encoding a domain template", async () => {
  const { DRAFT_CHARTER, EXECUTION_CHARTER } = await import("../../src/services/single-owner");
  expect(DRAFT_CHARTER).toContain("design the deliverable");
  expect(DRAFT_CHARTER).toContain("collection");
  expect(EXECUTION_CHARTER).toContain("strongest current");
  expect(EXECUTION_CHARTER).toContain("before the first save");
  expect(DRAFT_CHARTER + EXECUTION_CHARTER).not.toMatch(/battlecard|landmine|cheat sheet|Letta|Mem0|sales rep|competitor/i);
});

it("requires a usable fallback when the easy distinction disappears", async () => {
  const { DRAFT_CHARTER, EXECUTION_CHARTER } = await import("../../src/services/single-owner");
  expect(DRAFT_CHARTER).toContain("both options meet the obvious requirements");
  expect(EXECUTION_CHARTER).toContain("same inputs");
  expect(EXECUTION_CHARTER).toContain("what result would reverse");
  expect(EXECUTION_CHARTER).toContain("primary source");
});

it("has the owner specify difficult cases before the writer sees its evidence", async () => {
  const { DRAFT_CHARTER, EXECUTION_CHARTER } = await import("../../src/services/single-owner");
  expect(DRAFT_CHARTER).toContain("one distinct hard case per option");
  expect(EXECUTION_CHARTER).toContain("independent");
  expect(EXECUTION_CHARTER).toContain("stand on its own");
});

it("protects the comparison from false exclusivity and unsupported negative claims", async () => {
  const { DRAFT_CHARTER, EXECUTION_CHARTER } = await import("../../src/services/single-owner");
  expect(DRAFT_CHARTER).toContain("same capability");
  expect(EXECUTION_CHARTER).toContain("counterexample");
  expect(EXECUTION_CHARTER).toContain("supported configuration");
});
