import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createFakeAdapter } from "../../src/adapters/fake";
import { makeContext } from "../../src/adapters/test-support";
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

describe("fake adapter", () => {
  it("comments through the agent API naming the task it was woken for, and reports usage", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } });
    const task = await createTask(ctx, companyId, { title: "Write the hook", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const runs = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${task.id}`)).json();
    expect(runs.items[0]).toMatchObject({ status: "completed", outcome: "advanced", harness: "fake", usage: { inputTokens: 10, outputTokens: 5 }, costCents: 1 });
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json();
    const comment = thread.items.find((i: { type: string }) => i.type === "comment").comment;
    expect(comment.author).toEqual({ kind: "agent", id: agent.id });
    // The identifier proves it was woken for this task. The body deliberately carries no part of the prompt: the
    // Chief's conversation is a task too, and echoing the prompt there wrote her system instructions into the
    // thread the Boss reads, under her name.
    expect(comment.body).toContain(task.identifier);
    expect(comment.body).not.toContain("Write the hook");
    expect(comment.body).not.toContain("How to work");
    expect(ctx.fakeAdapter.calls[0]?.env.FLYWHEEL_RUN_ID).toBe(runs.items[0].id);
  });
  it("can fail with a chosen code", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } });
    await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    ctx.fakeAdapter.behave({ failWith: "auth_required", failMessage: "Not logged in" });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const runs = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs`)).json();
    expect(runs.items[0]).toMatchObject({ status: "failed", failureCode: "auth_required" });
  });
  /**
   * `tick()` resolves when the run is `running`. The executor then builds the prompt and takes the lease before it
   * calls the adapter. A `releaseAll()` in that gap found no sleep, and `drain()` waited out the full minute.
   */
  it("releaseAll right after a tick ends a run that has not reached its sleep yet", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } });
    await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    await ctx.fakeAdapter.releaseAll();
    await ctx.runtime.drain();
    const runs = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs`)).json();
    expect(runs.items[0]).toMatchObject({ status: "completed" });
  });
  /**
   * The executor polls for a cancel every 200 ms and aborts the run's signal. The abort can come before `execute`, or
   * while the adapter writes its first log line. An abort listener added after that never fires, so the run slept
   * its full minute. These tests use a 60 s sleep and a 5 s test limit: a lost abort fails them.
   */
  it("ends a sleeping run at once when its signal was aborted before the adapter was called", async () => {
    const adapter = createFakeAdapter();
    adapter.behave({ sleepMs: 60_000 });
    const controller = new AbortController();
    controller.abort();
    const started = Date.now();
    const result = await adapter.execute(makeContext({ signal: controller.signal }));
    expect(result).toMatchObject({ failureCode: "cancelled", signal: "SIGTERM" });
    expect(Date.now() - started).toBeLessThan(1_000);
  });
  it("ends a sleeping run at once when its signal is aborted before the adapter adds its abort listener", async () => {
    const adapter = createFakeAdapter();
    adapter.behave({ sleepMs: 60_000 });
    const controller = new AbortController();
    const context = makeContext({ signal: controller.signal });
    const log = context.onLog;
    // The abort lands while the adapter awaits its first log line, before it reaches the sleep.
    context.onLog = async (stream, chunk) => {
      controller.abort();
      await log(stream, chunk);
    };
    const started = Date.now();
    const result = await adapter.execute(context);
    expect(result).toMatchObject({ failureCode: "cancelled", signal: "SIGTERM" });
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
