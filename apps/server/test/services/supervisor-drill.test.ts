import { sql } from "drizzle-orm";
import { asAgent, createCompany, createTask, createTeam, hireAgent, wakesFor } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * P7 W6: the drill. A scripted supervisor (the fake harness performing the real tool calls with the run's own key)
 * is paged by the rules, sees the company, acts within its limits, records a finding, and everything lands where
 * the operator looks. Not a model: the proof that the door works end to end before a real one walks through it.
 */
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "drill" });
}, 120_000);
afterAll(() => ctx.close());
beforeEach(async () => {
  await ctx.reset();
  ctx.fakeAdapter.behave({});
});

type Hired = { id: string; name: string; apiKey: { token: string } };
async function scene(slug = "acme") {
  const c = (await createCompany(ctx, { name: slug, slug })) as { id: string };
  const supervisor = (await hireAgent(ctx, c.id, { role: "supervisor" })) as Hired;
  const writer = (await hireAgent(ctx, c.id, { role: "engineer", name: "Writer" })) as Hired;
  // Part A: memory is kept in the bank of a team, so the two agents work in one.
  await createTeam(ctx, c.id, { name: "Operations", slug: "operations", agentIds: [supervisor.id, writer.id] });
  const task = (await createTask(ctx, c.id, { title: "Renew the domain", description: "Go to the registrar.", assignee: { kind: "agent", id: writer.id } })) as { id: string; identifier: string };
  return { companyId: c.id, supervisor, writer, task };
}
/** A Needs-you stall the operator has left alone for half an hour. */
async function ageStall(companyId: string, taskId: string, minutes: number) {
  await ctx.runtime.blockers.block(null, { companyId, taskId, cause: "approval_pending", params: { agent: "Writer" } });
  const since = new Date(Date.now() - minutes * 60_000).toISOString();
  await ctx.db.execute(sql`update hindsight_os.task_blockers set since = ${since}::timestamptz where task_id = ${taskId} and resolved_at is null`);
  await ctx.db.execute(sql`update hindsight_os.tasks set blocked_since = ${since}::timestamptz where id = ${taskId}`);
  await ctx.db.execute(sql`update hindsight_os.task_activity set created_at = ${new Date(Date.now() - (minutes + 15) * 60_000).toISOString()}::timestamptz where task_id = ${taskId}`);
}
const runsOf = async (companyId: string, agentId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?agentId=${agentId}`)).json()).items as Array<{ id: string; status: string; invocationSource: string; outcome: string | null }>;
const eventsOf = async (companyId: string, runId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${runId}/events?after=0&limit=100`)).json()).items as Array<{ kind: string; data: Record<string, unknown> }>;
const drive = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};

describe("the stall drill", () => {
  it("paged by the rules, a supervisor run sees the company, wakes the agent with instructions, records a finding, and it all lands where the operator looks", async () => {
    const { companyId, supervisor, writer, task } = await scene();
    await ageStall(companyId, task.id, 31);
    await ctx.runtime.supervisor.sweep(new Date());
    expect((await wakesFor(ctx, companyId, supervisor.id)).filter((w) => w.reason === "supervision")).toHaveLength(1);

    ctx.fakeAdapter.behave({
      script: [
        { method: "GET", path: "/api/v1/agents/me/supervision/company" },
        { method: "GET", path: `/api/v1/agents/me/supervision/tasks/${task.id}/history` },
        { method: "GET", path: `/api/v1/agents/me/supervision/plan?taskId=${task.id}` },
        { method: "POST", path: "/api/v1/agents/me/supervision/wake", body: { agentId: writer.id, taskId: task.id, instructions: "The approval is waiting on the operator; stop and say so in a comment instead of retrying." } },
        { method: "POST", path: "/api/v1/agents/me/supervision/findings", body: { taskId: task.id, summary: "Writer is retrying a step that needs the operator's approval.", severity: "stuck", resolution: "told it to stop and say so" } },
      ],
    });
    await drive();

    // One supervision run, finished, with every call answered as a real supervisor would be answered.
    const runs = await runsOf(companyId, supervisor.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "completed", invocationSource: "supervision" });
    const calls = (await eventsOf(companyId, runs[0]!.id)).filter((e) => e.kind === "tool_use").map((e) => [e.data.method, String(e.data.path).replace(/[0-9a-f-]{36}/g, "{id}"), e.data.status]);
    expect(calls).toEqual([
      ["GET", "/api/v1/agents/me/supervision/company", 200],
      ["GET", "/api/v1/agents/me/supervision/tasks/{id}/history", 200],
      ["GET", "/api/v1/agents/me/supervision/plan?taskId={id}", 200],
      ["POST", "/api/v1/agents/me/supervision/wake", 200],
      ["POST", "/api/v1/agents/me/supervision/findings", 201],
    ]);
    // The brief the run was built from named the stall.
    const brief = ctx.fakeAdapter.calls.find((c) => c.runId === runs[0]!.id)!.prompt;
    expect(brief).toContain("## What looks stuck");
    expect(brief).toContain(`"${task.identifier}": approval_pending`);
    // The writer was woken with the instructions, which its next brief will carry at the top.
    const woke = (await wakesFor(ctx, companyId, writer.id)).find((w) => w.reason === "supervision")!;
    expect(woke.payload).toMatchObject({ supervisorInstructions: expect.stringContaining("say so in a comment"), supervisorAgentId: supervisor.id });
    // The finding became the task's sentence, in the supervisor's words; the writer's run on the instructions then moved the task on, which is the point.
    const blockers = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/blockers`)).json()).items as Array<{ cause: string; params: Record<string, unknown> }>;
    expect(blockers.find((b) => b.cause === "supervisor_finding")?.params).toMatchObject({ summary: "Writer is retrying a step that needs the operator's approval" });
    // The writer's own stall (the approval) decides whether its supervision wake runs now or waits; either way the wake is on record above.
    const findings = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/supervisor-findings`)).json()).items as Array<{ runId: string; supervisorAgentId: string }>;
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ runId: runs[0]!.id, supervisorAgentId: supervisor.id });
    const log = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/supervisor-actions`)).json()).items as Array<{ action: string }>;
    expect(log.map((a) => a.action)).toEqual(["finding", "woke_with_instructions", "paged"]);
    const learnings = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/learnings`)).json()).items as Array<{ kind: string }>;
    expect(learnings.map((l) => l.kind)).toEqual(["finding", "supervisor_action"]);
    const monitor = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/monitor`)).json();
    expect(monitor, JSON.stringify(monitor)).toMatchObject({ lastCheckedBy: "supervisor" });
    expect(monitor.attempt).toBeGreaterThanOrEqual(2);
    expect(ctx.hindsight.retained("hos-acme-operations").some((i) => i.tags.includes("kind:supervisor"))).toBe(true);
    // The inbox never reads two rows for one task.
    const inbox = await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json();
    expect(inbox.items.filter((i: { task: { id: string } }) => i.task.id === task.id).length).toBeLessThanOrEqual(1);
    // Its cost is on the ledger like any agent's.
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/costs/summary`)).json()).costCents).toBeGreaterThan(0);
  });

  it("inside a run, an act against the operator's own choice is refused with the sentence, and the agent key never reaches an operator route", async () => {
    const { companyId, supervisor, writer, task } = await scene("refusals");
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${writer.id}/pause`, {});
    await ageStall(companyId, task.id, 31);
    await ctx.runtime.supervisor.sweep(new Date());
    ctx.fakeAdapter.behave({
      script: [
        { method: "POST", path: `/api/v1/agents/me/supervision/agents/${writer.id}/resume` },
        { method: "GET", path: `/api/v1/companies/${companyId}/runs?agentId=${writer.id}` },
        { method: "POST", path: "/api/v1/agents/me/supervision/findings", body: { taskId: task.id, summary: "Writer is paused by the operator; nothing to do until they resume it.", severity: "info" } },
      ],
    });
    await drive();
    const runs = await runsOf(companyId, supervisor.id);
    expect(runs[0]).toMatchObject({ status: "completed" });
    const results = (await eventsOf(companyId, runs[0]!.id)).filter((e) => e.kind === "tool_use").map((e) => e.data.status);
    expect(results).toEqual([409, 403, 201]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${writer.id}`)).json())).toMatchObject({ status: "paused", pauseReason: "manual" });
    // An `info` finding leaves the task's sentence as it was.
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason.code).toBe("approval_pending");
  });

  it("on its own schedule, with nothing paged, the supervisor is admitted and told so", async () => {
    const { companyId, supervisor } = await scene("schedule");
    const outcome = await ctx.runtime.wakes.enqueue(null, { companyId, agentId: supervisor.id, taskId: null, reason: "timer", detail: "drill", requestedBy: null });
    expect(outcome.kind).toBe("enqueued");
    ctx.fakeAdapter.behave({ script: [{ method: "GET", path: "/api/v1/agents/me/supervision/company" }] });
    await drive();
    const runs = await runsOf(companyId, supervisor.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "completed", invocationSource: "timer" });
    expect(ctx.fakeAdapter.calls.find((c) => c.runId === runs[0]!.id)!.prompt).toContain("This is your scheduled check-in");
    // A writer's key gets nothing from the supervision door.
    const writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as Hired;
    expect((await ctx.request("GET", "/api/v1/agents/me/supervision/company", undefined, asAgent(writer.apiKey.token))).status).toBe(403);
  });
});
