import { sql } from "drizzle-orm";
import { aWorkProduct, asAgent, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun, wakesFor } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/** P7 W5: the task monitor sentence, Check now, and the learnings feed. */
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

type Hired = { id: string; name: string; apiKey: { token: string } };
const monitor = async (companyId: string, taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}/monitor`)).json()) as { verdict: string; detail: string | null; attempt: number; lastCheckedBy: string | null; canPage: boolean };

describe("the task monitor", () => {
  it("reads clear, needs you, paged, supervisor and watching from the rows, and Check now pages the supervisor within the bound", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const writer = (await hireAgent(ctx, c.id, { role: "engineer", name: "Writer" })) as Hired;
    const task = (await createTask(ctx, c.id, { title: "Renew", assignee: { kind: "agent", id: writer.id } })) as { id: string; identifier: string };
    await ctx.db.execute(sql`update hindsight_os.tasks set blocked_reason_code = null, blocked_reason_params = null, blocked_since = null where id = ${task.id}`);
    expect(await monitor(c.id, task.id)).toMatchObject({ verdict: "clear", detail: null, attempt: 0, lastCheckedBy: null, canPage: false });
    // No supervisor: Check now says so.
    const none = await ctx.request("POST", `/api/v1/companies/${c.id}/tasks/${task.id}/monitor/check`, {});
    expect(none.status).toBe(409);
    expect((await none.json()).error.code).toBe("no_supervisor");

    const supervisor = (await hireAgent(ctx, c.id, { role: "supervisor" })) as Hired;
    expect((await monitor(c.id, task.id)).canPage).toBe(true);
    await ctx.runtime.blockers.block(null, { companyId: c.id, taskId: task.id, cause: "approval_pending", params: { agent: "Writer" } });
    expect(await monitor(c.id, task.id)).toMatchObject({ verdict: "needs_you", detail: "approval_pending" });

    // Check now: one supervision wake with just this task, recorded, and the monitor says paged.
    const checked = await ctx.request("POST", `/api/v1/companies/${c.id}/tasks/${task.id}/monitor/check`, {});
    expect(checked.status, await checked.clone().text()).toBe(200);
    expect(await checked.json()).toMatchObject({ verdict: "paged", attempt: 1 });
    const pages = (await wakesFor(ctx, c.id, supervisor.id)).filter((w) => w.reason === "supervision");
    expect(pages).toHaveLength(1);
    expect(pages[0]!.payload).toMatchObject({ checkNow: true, stalls: [{ taskIdentifier: task.identifier, cause: "approval_pending" }] });
    // The Needs-you sentence is not overwritten by the page.
    expect((await (await ctx.request("GET", `/api/v1/companies/${c.id}/tasks/${task.id}`)).json()).blockedReason.code).toBe("approval_pending");
    // Four an hour by default; three more then the bound.
    for (let i = 0; i < 3; i += 1) expect((await ctx.request("POST", `/api/v1/companies/${c.id}/tasks/${task.id}/monitor/check`, {})).status).toBe(200);
    const spent = await ctx.request("POST", `/api/v1/companies/${c.id}/tasks/${task.id}/monitor/check`, {});
    expect(spent.status).toBe(409);
    expect((await spent.json()).error.code).toBe("supervisor_page_bound");
    expect((await monitor(c.id, task.id)).canPage).toBe(false);

    // The supervisor speaks: the verdict is its finding, in its words.
    const run = await startRun(ctx, c.id, supervisor.id, null);
    await ctx.request("POST", "/api/v1/agents/me/supervision/findings", { taskId: task.id, summary: "The approval is waiting on the operator; nothing for an agent to do.", severity: "stuck" }, boundAgent(supervisor.apiKey.token, run.id));
    await ctx.db.execute(sql`update hindsight_os.agent_wakeup_requests set status = 'done' where company_id = ${c.id} and reason = 'supervision'`);
    const spoken = await monitor(c.id, task.id);
    expect(spoken).toMatchObject({ verdict: "supervisor", detail: "The approval is waiting on the operator; nothing for an agent to do.", lastCheckedBy: "supervisor" });
    expect(spoken.attempt).toBeGreaterThanOrEqual(5);
    // A waiting-kind stall is watched.
    await ctx.runtime.blockers.clear(null, { companyId: c.id, taskId: task.id, resolvedBy: "operator" });
    await ctx.runtime.blockers.block(null, { companyId: c.id, taskId: task.id, cause: "slot_full", params: { agent: "Writer" } });
    expect((await monitor(c.id, task.id)).verdict).toBe("watching");
    // The writer's key may not read the monitor: it is the operator's rail.
    expect((await ctx.request("GET", `/api/v1/companies/${c.id}/tasks/${task.id}/monitor`, undefined, asAgent(writer.apiKey.token))).status).toBe(403);
  });
});

describe("the learnings feed", () => {
  it("lists findings, the supervisor's acts, the rules' acts and answered decisions newest first, with words where there are words, and pages by time", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const supervisor = (await hireAgent(ctx, c.id, { role: "supervisor" })) as Hired;
    const writer = (await hireAgent(ctx, c.id, { role: "engineer", name: "Writer" })) as Hired;
    const task = (await createTask(ctx, c.id, { title: "Trailer", assignee: { kind: "agent", id: writer.id } })) as { id: string; identifier: string };
    const run = await startRun(ctx, c.id, supervisor.id, null);
    const bound = boundAgent(supervisor.apiKey.token, run.id);
    await ctx.request("POST", "/api/v1/agents/me/supervision/agents/" + writer.id + "/pause", { reason: "Looping." }, bound);
    await ctx.request("POST", "/api/v1/agents/me/supervision/findings", { taskId: task.id, summary: "Writer looped on the render step.", severity: "stuck", resolution: "paused" }, bound);
    // Task 3.18: the supervisor asks on the task. A person answers the request.
    const asked = await ctx.services.interactions.ask(c.id, supervisor.id, task.id, run.id, {
      kind: "questions",
      title: "Abandon the trailer?",
      payload: { questions: [{ id: "abandon", prompt: "Abandon the trailer?", selectionMode: "single", required: true, allowOther: false, options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }] },
    });
    expect((await ctx.request("POST", `/api/v1/companies/${c.id}/interactions/${asked.id}/respond`, { answers: [{ questionId: "abandon", optionIds: ["no"] }] })).status).toBe(200);
    const res = await ctx.request("GET", `/api/v1/companies/${c.id}/learnings`);
    expect(res.status, await res.clone().text()).toBe(200);
    const feed = await res.json();
    expect(feed.items.map((e: { kind: string }) => e.kind)).toEqual(["decision_answered", "finding", "supervisor_action"]);
    expect(feed.items[0]).toMatchObject({ text: "Abandon the trailer?", params: { raisedBy: "Supervisor", task: task.identifier }, href: `tasks/${task.identifier}` });
    expect(feed.items[1]).toMatchObject({ text: "Writer looped on the render step.", params: { agent: "Supervisor", severity: "stuck", resolution: "paused", task: task.identifier }, href: `tasks/${task.identifier}`, agentId: writer.id });
    expect(feed.items[2]).toMatchObject({ text: null, params: { action: "paused", supervisor: "Supervisor", agent: "Writer" }, agentId: writer.id });
    expect(feed.nextBefore).toBeNull();
    const page = await (await ctx.request("GET", `/api/v1/companies/${c.id}/learnings?limit=2`)).json();
    expect(page.items).toHaveLength(2);
    expect(page.nextBefore).toBe(page.items[1].at);
    const rest = await (await ctx.request("GET", `/api/v1/companies/${c.id}/learnings?limit=2&before=${encodeURIComponent(page.nextBefore)}`)).json();
    expect(rest.items.map((e: { kind: string }) => e.kind)).toEqual(["supervisor_action"]);
  });

  /** Part 3, Task 3.6: what a person did to the work is read from the task's activity. */
  it("lists a task of a work product a person marked done, and leaves out a plain task", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const team = await createTeam(ctx, c.id);
    const fn = await createBusinessFunction(ctx, c.id, { teamId: team.id, name: "Watch competitors", slug: "watch-competitors", deliverableTypes: [{ key: "battlecard", label: "Battlecard" }] });
    const card = (await aWorkProduct(ctx, c.id, { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Mem0 card", task: {} })).task!;
    const plain = (await createTask(ctx, c.id, { title: "Tidy the notes" })) as { id: string };
    for (const id of [card.id, plain.id]) expect((await ctx.request("PATCH", `/api/v1/companies/${c.id}/tasks/${id}`, { status: "done" })).status).toBe(200);
    const feed = await (await ctx.request("GET", `/api/v1/companies/${c.id}/learnings`)).json();
    expect(feed.items).toHaveLength(1);
    expect(feed.items[0]).toMatchObject({ kind: "deliverable_done", taskId: card.id, href: `tasks/${card.identifier}`, params: { task: card.identifier } });
  });
});
