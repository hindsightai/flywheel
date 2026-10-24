import { sql } from "drizzle-orm";
import { newId } from "@hindsight-os/db";
import { asAgent, createCompany, createGoal, createTask, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { insertRunEvent } from "../repos/run-events";

/**
 * P7 W1: what the supervisor agent sees. Through its own key, gated by the claim, company-scoped, and never the
 * raw log beyond its tail.
 */
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

type Hired = { id: string; name: string; apiKey: { token: string } };
async function company(slug = "acme") {
  const c = (await createCompany(ctx, { name: slug, slug })) as { id: string };
  const supervisor = (await hireAgent(ctx, c.id, { role: "supervisor" })) as Hired;
  const writer = (await hireAgent(ctx, c.id, { role: "engineer", name: "Writer" })) as Hired;
  return { companyId: c.id, supervisor, writer, key: asAgent(supervisor.apiKey.token) };
}
const finish = (runId: string, outcome: "advanced" | "no_progress" | "failed", summary: string | null = null) =>
  ctx.runtime.runs.finish(runId, { status: outcome === "failed" ? "failed" : "completed", exitCode: outcome === "failed" ? 1 : 0, signal: null, usage: null, costCents: 7, summary, outcome, effects: null, failureCode: outcome === "failed" ? "adapter_failed" : null, failureMessage: null, result: {} });

describe("the company view", () => {
  it("lists agents with their last outcome, open tasks oldest stall first with their thread tail, and refuses a key without the claim", async () => {
    const { companyId, supervisor, writer, key } = await company();
    const stuck = (await createTask(ctx, companyId, { title: "Renew the domain", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const fine = (await createTask(ctx, companyId, { title: "Write the newsletter", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const done = (await createTask(ctx, companyId, { title: "Old thing", status: "done" })) as { id: string };
    // Three no-progress runs on the stuck task, and a stall three hours old.
    for (let i = 0; i < 3; i += 1) await finish((await startRun(ctx, companyId, writer.id, stuck.id)).id, "no_progress", `tried ${i}`);
    for (const text of ["First comment", "Second comment", "Third comment, which is quite long ".padEnd(400, "x"), "Fourth comment"]) await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${stuck.id}/comments`, { body: text });
    // The stall, three hours old. Written straight to the row and last: the runtime's own `coalesced` blocker from the
    // comment wakes would otherwise win the open-blocker slot, and this test is about the view, not the blocker service.
    await ctx.db.execute(sql`update hindsight_os.tasks set blocked_reason_code = 'approval_pending', blocked_reason_params = '{"agent":"Writer"}'::jsonb, blocked_since = now() - interval '3 hours' where id = ${stuck.id}`);

    const res = await ctx.request("GET", "/api/v1/agents/me/supervision/company", undefined, key);
    expect(res.status, await res.clone().text()).toBe(200);
    const view = await res.json();
    expect(view.tasks.map((t: { id: string }) => t.id)).toEqual([stuck.id, fine.id]); // the done one is not open
    expect(view.tasks[0]).toMatchObject({ identifier: expect.stringMatching(/-\d+$/), assigneeName: "Writer", blockedReason: { code: "approval_pending" }, lastRun: { outcome: "no_progress", summary: "tried 2" }, openQuestion: false, childrenOpen: 0 });
    expect(view.tasks[0].stoppedForMinutes).toBeGreaterThanOrEqual(179);
    expect(view.tasks[0].threadTail.map((l: { text: string }) => l.text.slice(0, 6))).toEqual(["Second", "Third ", "Fourth"]);
    expect(view.tasks[0].threadTail[1].text.length).toBeLessThanOrEqual(300);
    expect(view.tasks[0].threadTail[0].author).toBe("operator");
    const w = view.agents.find((a: { id: string }) => a.id === writer.id);
    expect(w).toMatchObject({ name: "Writer", openTasks: 2, lastRunOutcome: "no_progress", runsToday: 3, costTodayCents: 21 });
    expect(view.agents.find((a: { id: string }) => a.id === supervisor.id)).toMatchObject({ role: "supervisor", runsToday: 0 });
    expect(view.liveRuns).toEqual([]);
    expect(view.systemActions).toEqual([]);
    expect(done.id).toBeTruthy();

    // The writer holds no supervision claim: refused by name, not by route.
    const refused = await ctx.request("GET", "/api/v1/agents/me/supervision/company", undefined, asAgent(writer.apiKey.token));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "missing_claim", details: { claim: "supervision:read" } } });
  });

  /**
   * P10b D9: the two marks on the board, as counts rather than lists. The Chief's hourly look should notice that a
   * number now rests on a fact that has since been replaced without reading the whole tree to find out.
   */
  it("counts the numbers that went stale and the ones nobody is reading", async () => {
    const { companyId, key } = await company("marks");
    const goalId = (await createGoal(ctx, companyId, { title: "Become the channel runners come back to" })).id;
    const post = (body: Record<string, unknown>) => ctx.request("POST", `/api/v1/companies/${companyId}/goals/${goalId}/key-results`, { unit: "count", target: 1000, dueDate: "2027-04-01", kind: "lagging", ...body });
    const view = async () => (await (await ctx.request("GET", "/api/v1/agents/me/supervision/company", undefined, key)).json()) as { staleKeyResults: number; unmeasuredKeyResults: number };

    const fact = await ctx.services.evidence.recordFinding(companyId, { statement: "A thousand subscribers is the gate", appliesTo: "Growth", confidence: 4 });
    expect((await post({ metric: "Subscribers", basis: { kind: "finding", id: fact.id, note: "The threshold is the target" } })).status).toBe(201);
    // A platform reading with nobody connected: a number nobody can read, which is the other way the board lies.
    expect((await post({ metric: "Watch hours", target: 4000, basis: { kind: "boss", note: "You said four thousand" }, measurement: { kind: "platform", cadence: "daily" } })).status).toBe(201);
    expect(await view()).toMatchObject({ staleKeyResults: 0, unmeasuredKeyResults: 1 });

    await ctx.services.evidence.recordFinding(companyId, { statement: "It asks for five hundred now", appliesTo: "Growth", confidence: 5, supersedesId: fact.id });
    expect(await view()).toMatchObject({ staleKeyResults: 1, unmeasuredKeyResults: 1 });
  });
});

describe("a task's history, a run's transcript, a plan's tree, the log", () => {
  it("history interleaves comments and activity oldest first with runs, stalls, wakes and questions", async () => {
    const { companyId, writer, key } = await company();
    const task = (await createTask(ctx, companyId, { title: "Renew the domain", description: "Go to the registrar and renew.", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const run = await startRun(ctx, companyId, writer.id, task.id);
    await finish(run.id, "advanced", "Found the renewal page");
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Looks right, carry on." });
    await ctx.runtime.blockers.block(null, { companyId, taskId: task.id, cause: "approval_pending", params: { agent: "Writer" }, runId: run.id });
    const res = await ctx.request("GET", `/api/v1/agents/me/supervision/tasks/${task.id}/history`, undefined, key);
    expect(res.status, await res.clone().text()).toBe(200);
    const h = await res.json();
    expect(h.description).toBe("Go to the registrar and renew.");
    expect(h.runs).toEqual([expect.objectContaining({ id: run.id, status: "completed", outcome: "advanced", summary: "Found the renewal page", costCents: 7 })]);
    expect(h.blockers).toContainEqual(expect.objectContaining({ cause: "approval_pending", resolvedAt: null }));
    expect(h.thread.map((l: { kind: string }) => l.kind)).toContain("comment");
    expect(h.thread.find((l: { kind: string }) => l.kind === "comment")).toMatchObject({ author: "operator", text: "Looks right, carry on." });
    expect(h.wakes.length).toBeGreaterThanOrEqual(1);
    expect(h.truncated).toBe(false);
    expect(h.task).toMatchObject({ id: task.id, blockedReason: { code: "approval_pending" } });
  });

  it("the transcript carries the conversation and the tool calls, never a log or stderr event, with only the tail of the raw output; another company's run is not found", async () => {
    const { companyId, writer, key } = await company();
    const task = (await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const run = await startRun(ctx, companyId, writer.id, task.id);
    await insertRunEvent(ctx.db, newId(), companyId, run.id, "assistant", { text: "I will open the registrar." });
    await insertRunEvent(ctx.db, newId(), companyId, run.id, "tool_use", { name: "browser_start", input: { url: "https://example.com" } });
    await insertRunEvent(ctx.db, newId(), companyId, run.id, "log", { text: "RAW LOG LINE WITH A SECRET sk-live-123" });
    await insertRunEvent(ctx.db, newId(), companyId, run.id, "stderr", { text: "stderr noise" });
    await insertRunEvent(ctx.db, newId(), companyId, run.id, "tool_result", { text: "opened" });
    await ctx.runtime.runs.appendLog(run.id, "stdout", "x".repeat(10_000) + "THE TAIL");
    await finish(run.id, "advanced", "done");
    const res = await ctx.request("GET", `/api/v1/agents/me/supervision/runs/${run.id}/transcript`, undefined, key);
    expect(res.status, await res.clone().text()).toBe(200);
    const t = await res.json();
    expect(t.events.map((e: { kind: string }) => e.kind)).toEqual(expect.arrayContaining(["assistant", "tool_use", "tool_result"]));
    expect(t.events.map((e: { kind: string }) => e.kind)).not.toContain("log");
    expect(t.events.map((e: { kind: string }) => e.kind)).not.toContain("stderr");
    expect(JSON.stringify(t.events)).not.toContain("sk-live-123");
    expect(t.events.find((e: { kind: string }) => e.kind === "tool_use").text).toBe('browser_start({"url":"https://example.com"})');
    expect(t.logBytes).toBe(10_008);
    expect(t.logTail.length).toBe(8 * 1024);
    expect(t.logTail.endsWith("THE TAIL")).toBe(true);
    expect(t.run).toMatchObject({ id: run.id, agentId: writer.id, taskId: task.id, outcome: "advanced" });
    // Paging: from the second event on, one at a time.
    const page = await (await ctx.request("GET", `/api/v1/agents/me/supervision/runs/${run.id}/transcript?from=${t.events[0].seq}&limit=1`, undefined, key)).json();
    expect(page.events).toHaveLength(1);
    expect(page.nextFrom).toBe(page.events[0].seq);

    // A run that belongs to a second company is not this supervisor's to read.
    const other = await company("other");
    const otherTask = (await createTask(ctx, other.companyId, { title: "Theirs", assignee: { kind: "agent", id: other.writer.id } })) as { id: string };
    const otherRun = await startRun(ctx, other.companyId, other.writer.id, otherTask.id);
    expect((await ctx.request("GET", `/api/v1/agents/me/supervision/runs/${otherRun.id}/transcript`, undefined, key)).status).toBe(404);
    expect((await ctx.request("GET", `/api/v1/agents/me/supervision/tasks/${otherTask.id}/history`, undefined, key)).status).toBe(404);
    // And the operator's raw log route stays operator-only for an agent key, claim or no claim.
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${run.id}/log?offset=0&limit=100`, undefined, key)).status).toBe(403);
  });

  it("the plan tree says what each part was asked and produced, down from a task, and the log lists the rules' acts", async () => {
    const { companyId, writer, key } = await company();
    const parent = (await createTask(ctx, companyId, { title: "Launch", description: "Launch the channel.", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const child = (await createTask(ctx, companyId, { title: "Make the trailer", description: "A 30-second trailer.", parentTaskId: parent.id, assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const grandchild = (await createTask(ctx, companyId, { title: "Pick the music", description: "Royalty-free.", parentTaskId: child.id, status: "done" })) as { id: string };
    await finish((await startRun(ctx, companyId, writer.id, child.id)).id, "advanced", "Storyboard drafted");
    const res = await ctx.request("GET", `/api/v1/agents/me/supervision/plan?taskId=${parent.id}`, undefined, key);
    expect(res.status, await res.clone().text()).toBe(200);
    const tree = await res.json();
    expect(tree.nodes).toBe(3);
    expect(tree.truncated).toBe(false);
    expect(tree.root).toMatchObject({ id: parent.id, asked: "Launch the channel.", produced: null, assigneeName: "Writer" });
    expect(tree.root.children[0]).toMatchObject({ id: child.id, asked: "A 30-second trailer.", produced: "Storyboard drafted" });
    expect(tree.root.children[0].children[0]).toMatchObject({ id: grandchild.id, status: "done", produced: "done" });
    const log = await (await ctx.request("GET", "/api/v1/agents/me/supervision/log", undefined, key)).json();
    expect(log.items).toEqual([]);
  });
});
