import { supervisorActions } from "@hindsight-os/db";
import { desc, eq, sql } from "drizzle-orm";
import { createCompany, createTask, createTeam, hireAgent, startRun, wakesFor } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

async function scene(title = "Stuck", slug = "acme") {
  const company = (await createCompany(ctx, { name: slug, slug })) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string };
  const task = (await createTask(ctx, company.id, { title, assignee: { kind: "agent", id: agent.id } })) as { id: string };
  return { companyId: company.id, agentId: agent.id, taskId: task.id };
}

const blocked = async (companyId: string, taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}`)).json()).blockedReason;
const actions = async (companyId: string) =>
  (await ctx.db.select().from(supervisorActions).where(eq(supervisorActions.companyId, companyId)).orderBy(desc(supervisorActions.createdAt), desc(supervisorActions.id))) as { cause: string; action: string; code: string; params: Record<string, unknown> }[];

describe("the supervisor", () => {
  it("retries an exhausted run once after the cool-down and rewrites the sentence to what it did", async () => {
    const { companyId, agentId, taskId } = await scene();
    const run = await startRun(ctx, companyId, agentId, taskId);
    await ctx.runtime.runs.finish(run.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: "failed", effects: null, failureCode: "adapter_failed", failureMessage: "crashed", result: {} });
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "retry_exhausted", params: { agent: "Writer", attempts: 3, detail: "crashed" }, runId: run.id });
    // Inside the cool-down the supervisor leaves it alone.
    await ctx.runtime.supervisor.sweep(new Date());
    expect((await blocked(companyId, taskId)).code).toBe("retry_exhausted");
    // Past it, one retry is scheduled and the sentence says so.
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 11 * 60_000));
    expect(await blocked(companyId, taskId)).toMatchObject({ code: "supervisor_retried", params: { agent: "Writer" } });
    expect(await actions(companyId)).toEqual([expect.objectContaining({ cause: "retry_exhausted", action: "retried", code: "supervisor_retried" })]);
    // Once per run chain: a second sweep does nothing more.
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 40 * 60_000));
    expect(await actions(companyId)).toHaveLength(1);
  });

  it("says plainly when its one retry also failed, which is a question for the operator", async () => {
    const { companyId, agentId, taskId } = await scene();
    const run = await startRun(ctx, companyId, agentId, taskId);
    await ctx.runtime.runs.finish(run.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: "failed", effects: null, failureCode: "adapter_failed", failureMessage: "crashed", result: {} });
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "retry_exhausted", params: { agent: "Writer", attempts: 3, detail: "crashed" }, runId: run.id });
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 11 * 60_000));
    const retry = await startRun(ctx, companyId, agentId, taskId);
    await ctx.runtime.runs.finish(retry.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: "failed", effects: null, failureCode: "adapter_failed", failureMessage: "crashed again", result: {} });
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "retry_exhausted", params: { agent: "Writer", attempts: 4, detail: "crashed again" }, runId: retry.id });
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 25 * 60_000));
    expect(await blocked(companyId, taskId)).toMatchObject({ code: "supervisor_retried_failed", params: { agent: "Writer", detail: "crashed again" } });
  });

  it("carries no empty detail into the sentence when the stall had nothing readable to say", async () => {
    const { companyId, agentId, taskId } = await scene();
    const run = await startRun(ctx, companyId, agentId, taskId);
    await ctx.runtime.runs.finish(run.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: "failed", effects: null, failureCode: "adapter_failed", failureMessage: null, result: {} });
    // Exactly what `detailParam` writes when the failure message was machine output: no `detail` key at all.
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "retry_exhausted", params: { agent: "Writer", attempts: 3 }, runId: run.id });
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 11 * 60_000));
    const retry = await startRun(ctx, companyId, agentId, taskId);
    await ctx.runtime.runs.finish(retry.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: "failed", effects: null, failureCode: "adapter_failed", failureMessage: null, result: {} });
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "retry_exhausted", params: { agent: "Writer", attempts: 4 }, runId: retry.id });
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 25 * 60_000));
    const reason = await blocked(companyId, taskId);
    expect(reason.code).toBe("supervisor_retried_failed");
    // The web renders `blockedFallback.detail` ("no reason was given"); an empty string would read as a dangling colon.
    expect(reason.params).not.toHaveProperty("detail");
    expect((await actions(companyId))[0]!.params).not.toHaveProperty("detail");
  });

  it("retries a run that a restart stopped, once, under its own cause", async () => {
    const { companyId, agentId, taskId } = await scene();
    const run = await startRun(ctx, companyId, agentId, taskId);
    await ctx.runtime.runs.finish(run.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: "failed", effects: null, failureCode: "adapter_failed", failureMessage: "stopped by a restart", result: {} });
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "restart_stopped", params: { agent: "Writer" }, runId: run.id });
    await ctx.runtime.supervisor.sweep(new Date());
    expect((await blocked(companyId, taskId)).code).toBe("restart_stopped");
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 11 * 60_000));
    expect(await blocked(companyId, taskId)).toMatchObject({ code: "supervisor_retried", params: { agent: "Writer" } });
    expect(await actions(companyId)).toEqual([expect.objectContaining({ cause: "restart_stopped", action: "retried", code: "supervisor_retried" })]);
  });

  it("reconciles an orphan whose run row says running but no process is in this server", async () => {
    const { companyId, agentId, taskId } = await scene();
    const run = await startRun(ctx, companyId, agentId, taskId);
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "orphaned", params: { agent: "Writer" }, runId: run.id });
    expect(ctx.runtime.executor.isInflight(run.id)).toBe(false);
    await ctx.runtime.supervisor.sweep(new Date());
    expect((await blocked(companyId, taskId)).code).toBe("supervisor_reconciled");
    expect((await actions(companyId))[0]).toMatchObject({ cause: "orphaned", action: "reconciled", code: "supervisor_reconciled" });
    expect(["failed", "scheduled_retry"]).toContain((await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${run.id}`)).json()).status);
  });

  it("leaves a run that is really in flight alone", async () => {
    const { companyId, agentId, taskId } = await scene();
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    const live = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${taskId}`)).json()).items[0] as { id: string };
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "orphaned", params: { agent: "Writer" }, runId: live.id });
    expect(ctx.runtime.executor.isInflight(live.id)).toBe(true);
    await ctx.runtime.supervisor.sweep(new Date());
    expect((await blocked(companyId, taskId)).code).toBe("orphaned");
    expect(await actions(companyId)).toHaveLength(0);
    void agentId;
  });

  it("force-releases a stranded task and wakes the agent once", async () => {
    const { companyId, agentId, taskId } = await scene();
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "stranded", params: { agent: "Writer" } });
    await ctx.runtime.supervisor.sweep(new Date());
    expect((await blocked(companyId, taskId)).code).toBe("supervisor_released");
    expect((await actions(companyId))[0]).toMatchObject({ cause: "stranded", action: "released_and_rewoke", code: "supervisor_released" });
    // "started again" is a promise: the supervisor asked for the task to be picked up, and a wake is really waiting on it.
    const woken = await wakesFor(ctx, companyId, agentId);
    expect(woken.some((w) => w.reason === "continuation")).toBe(true);
    expect(woken.some((w) => w.taskId === taskId && w.status === "pending")).toBe(true);
    // Once per task: a second sweep adds nothing.
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "stranded", params: { agent: "Writer" } });
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 60_000));
    expect(await actions(companyId)).toHaveLength(1);
  });

  it("retries a provider-quota run whose retry time is well past, and waits while it is not", async () => {
    const { companyId, agentId, taskId } = await scene();
    const run = await startRun(ctx, companyId, agentId, taskId);
    const retryAt = new Date(Date.now() + 60_000);
    await ctx.runtime.runs.finish(run.id, { status: "scheduled_retry", exitCode: null, signal: null, usage: null, costCents: null, summary: null, outcome: null, effects: null, failureCode: "provider_quota", failureMessage: "rate limited", result: {}, retryAt });
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "provider_quota", params: { agent: "Writer", retryAt: retryAt.toISOString() }, runId: run.id });
    // Still scheduled and not yet overdue: the runtime handles it, the supervisor does not.
    await ctx.runtime.supervisor.sweep(new Date());
    expect((await blocked(companyId, taskId)).code).toBe("provider_quota");
    // `retryAt` more than the grace period in the past, and the run is still `scheduled_retry`: the promotion was lost.
    await ctx.runtime.supervisor.sweep(new Date(retryAt.getTime() + 11 * 60_000));
    expect((await blocked(companyId, taskId)).code).toBe("supervisor_quota_cleared");
    expect((await actions(companyId))[0]).toMatchObject({ cause: "provider_quota", action: "waited_and_rewoke", code: "supervisor_quota_cleared" });
  });

  it("claims nothing when it cannot actually act: a refused wake leaves the real stall on the task", async () => {
    const { companyId, agentId, taskId } = await scene();
    const run = await startRun(ctx, companyId, agentId, taskId);
    await ctx.runtime.runs.finish(run.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: "failed", effects: null, failureCode: "adapter_failed", failureMessage: "crashed", result: {} });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agentId}/pause`)).status).toBe(200);
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "retry_exhausted", params: { agent: "Writer", attempts: 3, detail: "crashed" }, runId: run.id });
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 11 * 60_000));
    // Nothing was retried, so nothing says it was: the paused agent is the sentence, and the operator owns it.
    expect(await actions(companyId)).toHaveLength(0);
    expect((await blocked(companyId, taskId)).code).toBe("agent_paused");
  });

  it("releases a held reservation whose run is terminal, and stores no sentence anywhere", async () => {
    const { companyId, agentId, taskId } = await scene();
    await ctx.request("PUT", `/api/v1/companies/${companyId}/budgets`, { scopeKind: "agent", scopeId: agentId, amountCents: 10_000, reservationCents: 200 });
    const run = await startRun(ctx, companyId, agentId, taskId);
    await ctx.runtime.budgets.hold(ctx.db, run.id, { companyId, agentId, projectId: null });
    await ctx.runtime.runs.finish(run.id, { status: "cancelled", exitCode: null, signal: null, usage: null, costCents: null, summary: null, outcome: null, effects: null, failureCode: "cancelled", failureMessage: null, result: {} });
    await ctx.db.execute(`update hindsight_os.budget_reservations set state = 'held' where run_id = '${run.id}'`);
    await ctx.runtime.supervisor.sweep(new Date());
    expect(((await (await ctx.request("GET", `/api/v1/companies/${companyId}/budgets`)).json()).policies as { heldCents: number }[])[0]!.heldCents).toBe(0);
    const rows = (await ctx.db.execute("select params from hindsight_os.supervisor_actions")) as unknown as { params: Record<string, unknown> }[];
    for (const row of rows) expect(Object.values(row.params).some((v) => typeof v === "string" && String(v).includes(" is "))).toBe(false);
  });
});

describe("P7: the rules page the supervisor agent", () => {
  const page = async (companyId: string, supervisorId: string) => (await wakesFor(ctx, companyId, supervisorId)).filter((w) => w.reason === "supervision");

  it("wakes the supervisor once with the Needs-you stalls the operator left alone, bounded, and leaves a company without one as P3 left it", async () => {
    const { companyId, agentId, taskId } = await scene("Renew the domain");
    const supervisor = (await hireAgent(ctx, companyId, { role: "supervisor" })) as { id: string };
    const other = (await createTask(ctx, companyId, { title: "Newsletter", assignee: { kind: "agent", id: agentId } })) as { id: string };
    const now = new Date();
    // A stall 31 minutes old on one task; a fresh one on the other.
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "approval_pending", params: { agent: "Writer" } });
    await ctx.db.execute(sql`update hindsight_os.task_blockers set since = ${new Date(now.getTime() - 31 * 60_000).toISOString()}::timestamptz where task_id = ${taskId} and resolved_at is null`);
    // Backdating the stall must backdate the operator's own creation activity too, or the task reads as touched since the stall.
    await ctx.db.execute(sql`update hindsight_os.task_activity set created_at = ${new Date(now.getTime() - 45 * 60_000).toISOString()}::timestamptz where task_id in (${taskId}, ${other.id})`);
    await ctx.runtime.blockers.block(null, { companyId, taskId: other.id, cause: "question_pending", params: { agent: "Writer" } });
    await ctx.runtime.supervisor.sweep(now);
    const first = await page(companyId, supervisor.id);
    expect(first).toHaveLength(1);
    expect(first[0]!.payload).toMatchObject({ supervisorAgentId: supervisor.id, stalls: [{ cause: "approval_pending", stoppedForMinutes: 31 }] });
    expect((first[0]!.payload as { stalls: Array<{ taskIdentifier: string }> }).stalls[0]!.taskIdentifier).toMatch(/-\d+$/);
    expect(await actions(companyId)).toEqual([expect.objectContaining({ action: "paged", code: "supervisor_paged", params: expect.objectContaining({ count: 1 }) })]);
    // Five minutes on, the second stall has aged too, but one page per quarter hour (4/h) is the bound.
    await ctx.db.execute(sql`update hindsight_os.task_blockers set since = ${new Date(now.getTime() - 40 * 60_000).toISOString()}::timestamptz where task_id = ${other.id} and resolved_at is null`);
    await ctx.runtime.supervisor.sweep(new Date(now.getTime() + 5 * 60_000));
    expect(await page(companyId, supervisor.id)).toHaveLength(1);
    // Past the bound: the second stall is listed, the first is not listed twice within the hour.
    await ctx.runtime.supervisor.sweep(new Date(now.getTime() + 16 * 60_000));
    const second = await page(companyId, supervisor.id);
    expect(second).toHaveLength(2);
    expect((second.find((w) => w.id !== first[0]!.id)!.payload as { stalls: Array<{ cause: string }> }).stalls.map((s) => s.cause)).toEqual(["question_pending"]);
    // The operator spoke on a stalled task: it is theirs, not paged.
    const third = await scene("Third", "third");
    const sup3 = (await hireAgent(ctx, third.companyId, { role: "supervisor" })) as { id: string };
    await ctx.runtime.blockers.block(null, { companyId: third.companyId, taskId: third.taskId, cause: "approval_pending", params: { agent: "Writer" } });
    await ctx.db.execute(sql`update hindsight_os.task_blockers set since = ${new Date(now.getTime() - 60 * 60_000).toISOString()}::timestamptz where task_id = ${third.taskId} and resolved_at is null`);
    await ctx.db.execute(sql`update hindsight_os.task_activity set created_at = ${new Date(now.getTime() - 90 * 60_000).toISOString()}::timestamptz where task_id = ${third.taskId}`);
    // The operator touched the task (a priority change: an activity row of theirs, and no wake that could rewrite the stall).
    await ctx.request("PATCH", `/api/v1/companies/${third.companyId}/tasks/${third.taskId}`, { priority: 2 });
    expect((await blocked(third.companyId, third.taskId)).code).toBe("approval_pending");
    await ctx.runtime.supervisor.sweep(now);
    expect(await page(third.companyId, sup3.id)).toHaveLength(0);
    // No supervisor: nothing new.
    const plain = await scene("Plain", "plain");
    await ctx.runtime.blockers.block(null, { companyId: plain.companyId, taskId: plain.taskId, cause: "approval_pending", params: { agent: "Writer" } });
    await ctx.db.execute(sql`update hindsight_os.task_blockers set since = ${new Date(now.getTime() - 60 * 60_000).toISOString()}::timestamptz where task_id = ${plain.taskId} and resolved_at is null`);
    await ctx.db.execute(sql`update hindsight_os.task_activity set created_at = ${new Date(now.getTime() - 90 * 60_000).toISOString()}::timestamptz where task_id = ${plain.taskId}`);
    await ctx.runtime.supervisor.sweep(now);
    expect((await actions(plain.companyId)).filter((a) => a.action === "paged")).toHaveLength(0);
  });

  it("pages the lead of each team with that team's stalls when the organization has no supervisor", async () => {
    const company = (await createCompany(ctx, { name: "Leads", slug: "leads" })) as { id: string };
    const companyId = company.id;
    const hire = async (name: string) => ((await hireAgent(ctx, companyId, { role: "pm", name })) as { id: string }).id;
    const [editor, writer, analyst, watcher] = [await hire("Editor"), await hire("Writer"), await hire("Analyst"), await hire("Watcher")];
    await createTeam(ctx, companyId, { name: "Marketing", slug: "marketing", leadAgentId: editor, agentIds: [editor, writer] });
    await createTeam(ctx, companyId, { name: "Intel", slug: "intel", leadAgentId: analyst, agentIds: [analyst, watcher] });
    const now = new Date();
    // A task nobody will touch again, half an hour old, in each team.
    const parked = async (title: string, assignee: string) => {
      const task = (await createTask(ctx, companyId, { title, assignee: { kind: "agent", id: assignee } })) as { id: string; identifier: string };
      await ctx.runtime.blockers.block(null, { companyId, taskId: task.id, cause: "awaiting_reply", params: { agent: "x" } });
      await ctx.db.execute(sql`update hindsight_os.task_blockers set since = ${new Date(now.getTime() - 31 * 60_000).toISOString()}::timestamptz where task_id = ${task.id} and resolved_at is null`);
      await ctx.db.execute(sql`update hindsight_os.task_activity set created_at = ${new Date(now.getTime() - 45 * 60_000).toISOString()}::timestamptz where task_id = ${task.id}`);
      return task;
    };
    const draft = await parked("Draft", writer);
    const check = await parked("Check", watcher);
    await ctx.runtime.supervisor.sweep(now);
    const stallsOf = async (agentId: string) => (await page(companyId, agentId)).map((w) => (w.payload as { stalls: Array<{ taskIdentifier: string }>; teamId: string }).stalls.map((s) => s.taskIdentifier));
    expect(await stallsOf(editor)).toEqual([[draft.identifier]]);
    expect(await stallsOf(analyst)).toEqual([[check.identifier]]);
    // A supervisor takes the whole organization back: the leads are not paged too.
    await ctx.db.execute(sql`delete from hindsight_os.supervisor_actions where company_id = ${companyId}`);
    await ctx.db.execute(sql`delete from hindsight_os.agent_wakeup_requests where company_id = ${companyId}`);
    const supervisor = (await hireAgent(ctx, companyId, { role: "supervisor" })) as { id: string };
    await ctx.runtime.supervisor.sweep(now);
    expect(await page(companyId, editor)).toHaveLength(0);
    expect(await stallsOf(supervisor.id)).toHaveLength(1);
  });

  // A team of a lead and a writer. `hireAgent` gives the slug, which the chat route needs.
  const teamOfTwo = async (slug: string) => {
    const company = (await createCompany(ctx, { name: slug, slug })) as { id: string };
    const lead = (await hireAgent(ctx, company.id, { role: "pm", name: "Editor" })) as { id: string; slug: string };
    const writer = (await hireAgent(ctx, company.id, { role: "pm", name: "Writer" })) as { id: string };
    await createTeam(ctx, company.id, { name: "Marketing", slug: "marketing", leadAgentId: lead.id, agentIds: [lead.id, writer.id] });
    return { companyId: company.id, lead, writer: writer.id };
  };
  // A stop that is 31 minutes old, with no activity of a person since.
  const aged = async (companyId: string, taskId: string, now: Date) => {
    await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "awaiting_reply", params: { agent: "x" } });
    await ctx.db.execute(sql`update hindsight_os.task_blockers set since = ${new Date(now.getTime() - 31 * 60_000).toISOString()}::timestamptz where task_id = ${taskId} and resolved_at is null`);
    await ctx.db.execute(sql`update hindsight_os.task_activity set created_at = ${new Date(now.getTime() - 45 * 60_000).toISOString()}::timestamptz where task_id = ${taskId}`);
  };

  it("pages a lead for 3 runs with no progress, and writes no sentence on the task", async () => {
    const { companyId, lead, writer } = await teamOfTwo("streak");
    const task = (await createTask(ctx, companyId, { title: "Loops", assignee: { kind: "agent", id: writer } })) as { id: string };
    for (let i = 0; i < 3; i += 1) {
      const run = await startRun(ctx, companyId, writer, task.id);
      await ctx.runtime.runs.finish(run.id, { status: "completed", exitCode: 0, signal: null, usage: null, costCents: null, summary: null, outcome: "no_progress", effects: null, failureCode: null, failureMessage: null, result: {} });
    }
    await ctx.db.execute(sql`update hindsight_os.tasks set blocked_reason_code = null, blocked_reason_params = null, blocked_since = null where id = ${task.id}`);
    await ctx.db.execute(sql`update hindsight_os.task_blockers set resolved_at = now(), resolved_by = 'superseded' where task_id = ${task.id} and resolved_at is null`);
    await ctx.runtime.supervisor.sweep(new Date());
    const pages = await page(companyId, lead.id);
    expect(pages).toHaveLength(1);
    expect(pages[0]!.payload).toMatchObject({ stalls: [{ cause: "unproductive_streak" }] });
    expect(await blocked(companyId, task.id)).toBeNull();
  });

  it("pages a lead at most once in 15 minutes, and lists a task once in an hour", async () => {
    const { companyId, lead, writer } = await teamOfTwo("bounds");
    const now = new Date();
    const first = (await createTask(ctx, companyId, { title: "First", assignee: { kind: "agent", id: writer } })) as { id: string; identifier: string };
    const second = (await createTask(ctx, companyId, { title: "Second", assignee: { kind: "agent", id: writer } })) as { id: string; identifier: string };
    await aged(companyId, first.id, now);
    await ctx.runtime.supervisor.sweep(now);
    const listed = async () => (await page(companyId, lead.id)).map((w) => (w.payload as { stalls: Array<{ taskIdentifier: string }> }).stalls.map((s) => s.taskIdentifier).sort());
    expect(await listed()).toEqual([[first.identifier]]);
    // 5 minutes later the second task is old enough too. The lead had a page less than 15 minutes ago.
    await aged(companyId, second.id, now);
    await ctx.runtime.supervisor.sweep(new Date(now.getTime() + 5 * 60_000));
    expect(await listed()).toHaveLength(1);
    // After 16 minutes the lead gets a page with the second task only.
    await ctx.runtime.supervisor.sweep(new Date(now.getTime() + 16 * 60_000));
    expect((await listed()).filter((stalls) => stalls.includes(second.identifier))).toEqual([[second.identifier]]);
    expect(await listed()).toHaveLength(2);
    // After 62 minutes the first task is listed again, and the second is not.
    await ctx.runtime.supervisor.sweep(new Date(now.getTime() + 62 * 60_000));
    expect((await listed()).filter((stalls) => stalls.includes(first.identifier))).toHaveLength(2);
    expect((await listed()).filter((stalls) => stalls.includes(second.identifier))).toHaveLength(1);
  });

  it("never pages a lead about a conversation with a person", async () => {
    const { companyId, lead } = await teamOfTwo("talk");
    await ctx.request("PATCH", "/api/v1/instance/settings/experimental", { enableAgentChat: true });
    const conversation = (await (await ctx.request("POST", `/api/v1/companies/${companyId}/chats/${lead.slug}`)).json()) as { id: string };
    const now = new Date();
    await aged(companyId, conversation.id, now);
    await ctx.runtime.supervisor.sweep(now);
    expect(await page(companyId, lead.id)).toHaveLength(0);
  });

  it("pages for three no-progress runs in a row and marks the task as being looked at, where nothing stronger is said", async () => {
    const { companyId, agentId, taskId } = await scene("Loops");
    const supervisor = (await hireAgent(ctx, companyId, { role: "supervisor" })) as { id: string };
    for (let i = 0; i < 3; i += 1) {
      const run = await startRun(ctx, companyId, agentId, taskId);
      await ctx.runtime.runs.finish(run.id, { status: "completed", exitCode: 0, signal: null, usage: null, costCents: null, summary: null, outcome: "no_progress", effects: null, failureCode: null, failureMessage: null, result: {} });
    }
    await ctx.db.execute(sql`update hindsight_os.tasks set blocked_reason_code = null, blocked_reason_params = null, blocked_since = null where id = ${taskId}`);
    await ctx.db.execute(sql`update hindsight_os.task_blockers set resolved_at = now(), resolved_by = 'superseded' where task_id = ${taskId} and resolved_at is null`);
    await ctx.runtime.supervisor.sweep(new Date());
    const pages = await page(companyId, supervisor.id);
    expect(pages).toHaveLength(1);
    expect(pages[0]!.payload).toMatchObject({ stalls: [{ cause: "unproductive_streak" }] });
    expect(await blocked(companyId, taskId)).toMatchObject({ code: "supervisor_paged" });
  });

  it("never pages the supervisor about a conversation with a person or about its own findings; a hire's real stall still pages it", async () => {
    const company = (await createCompany(ctx, { name: "Peak Trail Media", slug: "peak" })) as { id: string };
    await ctx.request("PATCH", "/api/v1/instance/settings/experimental", { enableAgentChat: true });
    const supervisor = (await hireAgent(ctx, company.id, { role: "supervisor", name: "Vale" })) as { id: string; slug: string };
    const conversation = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/chats/${supervisor.slug}`)).json()) as { id: string };
    const now = new Date();
    // A stall half an hour old that the operator has not touched since.
    const stale = async (taskId: string, cause: Parameters<typeof ctx.runtime.blockers.block>[1]["cause"]) => {
      await ctx.runtime.blockers.block(null, { companyId: company.id, taskId, cause, params: { agent: "Vale" } });
      await ctx.db.execute(sql`update hindsight_os.task_blockers set since = ${new Date(now.getTime() - 31 * 60_000).toISOString()}::timestamptz where task_id = ${taskId} and resolved_at is null`);
      await ctx.db.execute(sql`update hindsight_os.task_activity set created_at = ${new Date(now.getTime() - 45 * 60_000).toISOString()}::timestamptz where task_id = ${taskId}`);
    };
    // Its open question to the Boss, on a conversation: that waits on a person, not on the supervisor.
    await stale(conversation.id, "awaiting_reply");
    // A hire's task carrying a finding the supervisor wrote itself: its own sentence is not something to page it about.
    const hire = (await hireAgent(ctx, company.id, { role: "engineer", name: "Reel" })) as { id: string };
    const found = (await createTask(ctx, company.id, { title: "Own the publishing cadence", assignee: { kind: "agent", id: hire.id } })) as { id: string };
    await stale(found.id, "supervisor_finding");
    await ctx.runtime.supervisor.sweep(now);
    expect(await page(company.id, supervisor.id)).toHaveLength(0);
    expect((await actions(company.id)).filter((a) => a.action === "paged")).toHaveLength(0);
    // The hire's own stall is the supervisor's to look at, and the page lists only that.
    const stuck = (await createTask(ctx, company.id, { title: "Thumbnails", assignee: { kind: "agent", id: hire.id } })) as { id: string };
    await stale(stuck.id, "question_pending");
    await ctx.runtime.supervisor.sweep(now);
    const pages = await page(company.id, supervisor.id);
    expect(pages).toHaveLength(1);
    expect((pages[0]!.payload as { stalls: Array<{ cause: string }> }).stalls.map((s) => s.cause)).toEqual(["question_pending"]);
  });

  // A task whose request has waited 31 minutes on the person, with no activity of theirs since.
  const waitingOnThePerson = async (companyId: string, assigneeId: string, cause: "approval_pending" | "question_pending", now: Date) => {
    const task = (await createTask(ctx, companyId, { title: "Waits", assignee: { kind: "agent", id: assigneeId } })) as { id: string };
    await ctx.runtime.blockers.block(null, { companyId, taskId: task.id, cause, params: { agent: "Writer" } });
    await ctx.db.execute(sql`update hindsight_os.task_blockers set since = ${new Date(now.getTime() - 31 * 60_000).toISOString()}::timestamptz where task_id = ${task.id} and resolved_at is null`);
    await ctx.db.execute(sql`update hindsight_os.task_activity set created_at = ${new Date(now.getTime() - 45 * 60_000).toISOString()}::timestamptz where task_id = ${task.id}`);
    return task;
  };
  const pagesListing = async (companyId: string, taskId: string) => (await actions(companyId)).filter((a) => a.action === "paged" && String(a.params.taskIds ?? "").split(",").includes(taskId));

  it("pages once about a request that waits on the person, however long it waits", async () => {
    const { companyId, agentId } = await scene("Approve");
    await hireAgent(ctx, companyId, { role: "supervisor" });
    const t0 = new Date();
    const task = await waitingOnThePerson(companyId, agentId, "approval_pending", t0);
    await ctx.runtime.supervisor.sweep(t0);
    await ctx.runtime.supervisor.sweep(new Date(t0.getTime() + 61 * 60_000));
    await ctx.runtime.supervisor.sweep(new Date(t0.getTime() + 121 * 60_000));
    expect(await pagesListing(companyId, task.id)).toHaveLength(1);
  });

  it("pages again when the request is answered and a new one waits", async () => {
    const { companyId, agentId } = await scene("Ask");
    await hireAgent(ctx, companyId, { role: "supervisor" });
    const t0 = new Date();
    const task = await waitingOnThePerson(companyId, agentId, "question_pending", t0);
    await ctx.runtime.supervisor.sweep(t0);
    // The person answers. The agent asks again, and the new blocker has its own `since`.
    await ctx.db.execute(sql`update hindsight_os.task_blockers set resolved_at = now(), resolved_by = 'operator' where task_id = ${task.id} and resolved_at is null`);
    await ctx.runtime.blockers.block(null, { companyId, taskId: task.id, cause: "question_pending", params: { agent: "Writer" } });
    await ctx.runtime.supervisor.sweep(new Date(t0.getTime() + 46 * 60_000));
    expect(await pagesListing(companyId, task.id)).toHaveLength(2);
  });

  it("never pages a lead about a request only the person can answer", async () => {
    const company = (await createCompany(ctx, { name: "Leads", slug: "leads" })) as { id: string };
    const lead = ((await hireAgent(ctx, company.id, { role: "pm", name: "Editor" })) as { id: string }).id;
    const writer = ((await hireAgent(ctx, company.id, { role: "pm", name: "Writer" })) as { id: string }).id;
    await createTeam(ctx, company.id, { name: "Marketing", slug: "marketing", leadAgentId: lead, agentIds: [lead, writer] });
    const now = new Date();
    await waitingOnThePerson(company.id, writer, "approval_pending", now);
    await ctx.runtime.supervisor.sweep(now);
    expect(await page(company.id, lead)).toHaveLength(0);
  });
});
