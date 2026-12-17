import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

describe("queued comments", () => {
  it("while a run is active, a steer comment is queued (not posted), reorderable, discardable, and the task says so", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "W" });
    const task = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    const a = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/queued-comments`, { body: "Use British spelling" })).json();
    const b = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/queued-comments`, { body: "And keep it short" })).json();
    expect([a.status, b.status, a.mode]).toEqual(["queued", "queued", "steer"]);
    await ctx.request("PUT", `/api/v1/companies/${companyId}/tasks/${task.id}/queued-comments/order`, { orderedIds: [b.id, a.id] });
    const list = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/queued-comments`)).json();
    expect(list.items.map((q: { id: string }) => q.id)).toEqual([b.id, a.id]);
    expect((await ctx.request("DELETE", `/api/v1/companies/${companyId}/queued-comments/${a.id}`)).status).toBe(204);
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json();
    expect(thread.items.filter((i: { type: string }) => i.type === "comment")).toHaveLength(0);
    expect(thread.items.at(-1)).toMatchObject({ type: "activity", activity: { kind: "comment_queued" } });
  });

  it("an interrupt cancels the running run and the queued comments are delivered as the next run's prompt", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "W" });
    const task = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    const first = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/live`)).json()).items[0].run;
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/queued-comments`, { body: "Stop and switch to the outline", mode: "interrupt" });
    expect(res.status).toBe(201);
    // Prompt building can reach the queue after this run was interrupted.
    expect(await ctx.db.transaction(tx => ctx.services.agentApi.deliverQueued(tx, companyId, task.id, first.id))).toEqual([]);
    await ctx.runtime.drain();
    expect((await ctx.runtime.runs.get(companyId, first.id)).status).toBe("cancelled");
    ctx.fakeAdapter.behave({});
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const prompt = ctx.fakeAdapter.calls.at(-1)!.prompt;
    expect(prompt).toContain("Stop and switch to the outline");
    const list = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/queued-comments`)).json();
    expect(list.items[0].status).toBe("delivered");
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json();
    const delivered = thread.items.find((i: { type: string; comment?: { body: string } }) => i.type === "comment" && i.comment?.body === "Stop and switch to the outline");
    // The comment keeps the time the person sent it, so the page shows it above the run it started (MYORGA-650).
    expect(delivered.comment.createdAt).toBe(list.items[0].createdAt);
    const next = await ctx.runtime.runs.get(companyId, list.items[0].deliveredRunId);
    expect(next.id).not.toBe(first.id);
    expect(Date.parse(delivered.comment.createdAt)).toBeLessThan(Date.parse(next.createdAt));
    // The comment says it once. The "queued a comment" line is gone.
    expect(thread.items.some((i: { type: string; activity?: { kind: string } }) => i.activity?.kind === "comment_queued")).toBe(false);
  });

  it("with no active run a steer comment is posted immediately as an ordinary comment", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "W" });
    const task = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/queued-comments`, { body: "Plain" });
    expect(res.status).toBe(201);
    expect((await res.json()).status).toBe("delivered");
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json();
    expect(thread.items.some((i: { type: string; comment?: { body: string } }) => i.comment?.body === "Plain")).toBe(true);
  });
});
