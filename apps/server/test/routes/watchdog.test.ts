import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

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

const later = (min: number) => new Date(Date.now() + min * 60_000);

describe("watchdog over a silent run", () => {
  it("marks suspicious at 5 min with `inactivity` on the task, critical at 15 min moving the inbox row to needs_you", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agentId }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60 * 60_000, silent: true });
    await ctx.runtime.tick();
    const run = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/live`)).json()).items[0].run;
    await ctx.runtime.tick(later(6));
    expect((await ctx.runtime.runs.get(companyId, run.id)).watchdog).toBe("suspicious");
    const task = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${t.id}`)).json();
    expect(task.blockedReason).toMatchObject({ code: "inactivity", params: { minutes: 6 } });
    let inbox = await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json();
    // Suspicious is not yet his: the watchdog is still watching, and only `critical` is something he can act on.
    expect(inbox.items.find((i: { task: { id: string } }) => i.task.id === t.id)).toBeUndefined();
    await ctx.runtime.tick(later(16));
    expect((await ctx.runtime.runs.get(companyId, run.id)).watchdog).toBe("critical");
    inbox = await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json();
    const critical = inbox.items.find((i: { task: { id: string } }) => i.task.id === t.id);
    expect(critical).toMatchObject({
      reason: "needs_you",
      task: { blockedReason: { code: "inactivity", params: { level: "critical" } } },
    });
    await ctx.fakeAdapter.releaseAll();
    await ctx.runtime.drain();
  });

  it("snooze quiets it until the time, dismiss for good, kill cancels and schedules a retry", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agentId }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60 * 60_000, silent: true });
    await ctx.runtime.tick();
    const run = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/live`)).json()).items[0].run;
    await ctx.runtime.tick(later(6));
    const snooze = await ctx.request("POST", `/api/v1/companies/${companyId}/runs/${run.id}/watchdog-decisions`, { decision: "snooze", snoozeMinutes: 30 });
    expect(snooze.status).toBe(201);
    await ctx.runtime.tick(later(20));
    expect((await ctx.runtime.runs.get(companyId, run.id)).watchdog).toBe("snoozed");
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${t.id}`)).json()).blockedReason).toBeNull();
    await ctx.runtime.tick(later(40));
    expect((await ctx.runtime.runs.get(companyId, run.id)).watchdog).toBe("critical");
    await ctx.request("POST", `/api/v1/companies/${companyId}/runs/${run.id}/watchdog-decisions`, { decision: "dismiss" });
    await ctx.runtime.tick(later(100));
    expect((await ctx.runtime.runs.get(companyId, run.id)).watchdog).toBe("not_applicable");
    await ctx.request("POST", `/api/v1/companies/${companyId}/runs/${run.id}/watchdog-decisions`, { decision: "kill", note: "stuck" });
    await ctx.runtime.drain();
    const killed = await ctx.runtime.runs.get(companyId, run.id);
    expect(killed).toMatchObject({ status: "scheduled_retry", failureCode: "watchdog_killed" });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${t.id}`)).json()).blockedReason).toMatchObject({ code: "stopped_inactive", params: { attempt: 1, retryAt: killed.retryAt } });
    const decisions = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${run.id}/watchdog-decisions`)).json();
    expect(decisions.items.map((d: { decision: string }) => d.decision)).toEqual(["kill", "dismiss", "snooze"]);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/runs/${run.id}/watchdog-decisions`, { decision: "snooze" })).status).toBe(400);
  });

  it("leaves the reason of an agent that blocked its own task, and still marks the run", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agentId }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60 * 60_000, silent: true });
    await ctx.runtime.tick();
    const run = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/live`)).json()).items[0].run;
    await ctx.runtime.blockers.block(null, { companyId, taskId: t.id, cause: "agent_blocked", params: { agent: "Writer", lead: "Lead", detail: "I need the lead to open the fix task." } });
    await ctx.runtime.tick(later(6));
    expect((await ctx.runtime.runs.get(companyId, run.id)).watchdog).toBe("suspicious");
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${t.id}`)).json()).blockedReason.code).toBe("agent_blocked");
    await ctx.fakeAdapter.releaseAll();
    await ctx.runtime.drain();
  });
  it("clears only its own `inactivity` sentence: output resuming resolves it as run_advanced, and a snooze leaves another cause in place", async () => {
    const t = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agentId }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60 * 60_000, silent: true });
    await ctx.runtime.tick();
    const run = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/live`)).json()).items[0].run;
    await ctx.runtime.tick(later(6));
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${t.id}`)).json()).blockedReason.code).toBe("inactivity");
    // Output arrives: the next scan (at the real now, where the clock is fresh) returns to ok and resolves the sentence as the run's own doing.
    await ctx.runtime.runs.appendLog(run.id, "stdout", "working…");
    await ctx.runtime.tick();
    expect((await ctx.runtime.runs.get(companyId, run.id)).watchdog).toBe("ok");
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${t.id}`)).json()).blockedReason).toBeNull();
    const history = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${t.id}/blockers`)).json();
    expect(history.items[0]).toMatchObject({ cause: "inactivity", resolvedBy: "run_advanced" });
    // Suspicious again, but meanwhile the task says something else; the operator's snooze must not erase that.
    await ctx.runtime.tick(later(12));
    await ctx.runtime.blockers.block(null, { companyId, taskId: t.id, cause: "coalesced", params: { agent: "Writer" } });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/runs/${run.id}/watchdog-decisions`, { decision: "snooze", snoozeMinutes: 30 })).status).toBe(201);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${t.id}`)).json()).blockedReason.code).toBe("coalesced");
    await ctx.fakeAdapter.releaseAll();
    await ctx.runtime.drain();
  });
});
