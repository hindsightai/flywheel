import { aWorkProduct, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

describe("the learnings feed", () => {
  it("lists the acts of the job and the answered requests, newest first, and pages by time", async () => {
    const c = (await createCompany(ctx)) as { id: string };
    const writer = (await hireAgent(ctx, c.id, { role: "engineer", name: "Writer" })) as { id: string };
    const task = (await createTask(ctx, c.id, { title: "Trailer", assignee: { kind: "agent", id: writer.id } })) as { id: string; identifier: string };
    // The job retries a run that failed all its retries.
    const failed = await startRun(ctx, c.id, writer.id, task.id);
    await ctx.runtime.runs.finish(failed.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: "failed", effects: null, failureCode: "adapter_failed", failureMessage: "crashed", result: {} });
    await ctx.runtime.blockers.block(null, { companyId: c.id, taskId: task.id, cause: "retry_exhausted", params: { agent: "Writer", attempts: 3, detail: "crashed" }, runId: failed.id });
    await ctx.runtime.supervisor.sweep(new Date(Date.now() + 11 * 60_000));
    // The writer asks on the task. A person answers the request.
    const run = await startRun(ctx, c.id, writer.id, task.id);
    const asked = await ctx.services.interactions.ask(c.id, writer.id, task.id, run.id, {
      kind: "questions",
      title: "Abandon the trailer?",
      payload: { questions: [{ id: "abandon", prompt: "Abandon the trailer?", selectionMode: "single", required: true, allowOther: false, options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }] },
    });
    expect((await ctx.request("POST", `/api/v1/companies/${c.id}/interactions/${asked.id}/respond`, { answers: [{ questionId: "abandon", optionIds: ["no"] }] })).status).toBe(200);
    const res = await ctx.request("GET", `/api/v1/companies/${c.id}/learnings`);
    expect(res.status, await res.clone().text()).toBe(200);
    const feed = await res.json();
    expect(feed.items.map((e: { kind: string }) => e.kind)).toEqual(["decision_answered", "system_action"]);
    expect(feed.items[0]).toMatchObject({ text: "Abandon the trailer?", params: { raisedBy: "Writer", task: task.identifier }, href: `tasks/${task.identifier}` });
    expect(feed.items[1]).toMatchObject({ text: null, params: { action: "retried", cause: "retry_exhausted", agent: "Writer", task: task.identifier }, href: `tasks/${task.identifier}`, agentId: writer.id });
    expect(feed.nextBefore).toBeNull();
    const page = await (await ctx.request("GET", `/api/v1/companies/${c.id}/learnings?limit=1`)).json();
    expect(page.items).toHaveLength(1);
    expect(page.nextBefore).toBe(page.items[0].at);
    const rest = await (await ctx.request("GET", `/api/v1/companies/${c.id}/learnings?limit=1&before=${encodeURIComponent(page.nextBefore)}`)).json();
    expect(rest.items.map((e: { kind: string }) => e.kind)).toEqual(["system_action"]);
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
