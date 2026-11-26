import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
let agentId: string;
beforeAll(async () => {
  ctx = await createTestContext({ runLogMaxBytes: 1000 }, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })).id;
});
afterAll(() => ctx.close());

describe("run records", () => {
  it("creates a queued run, moves it through running to completed, and writes task activity on both ends", async () => {
    const task = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agentId }, status: "todo" });
    const runs = ctx.runtime.runs;
    const run = await runs.create(null, { companyId, agentId, taskId: task.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    expect(run.status).toBe("queued");
    await runs.start(run.id);
    expect((await runs.get(companyId, run.id)).status).toBe("running");
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).status).toBe("in_progress");
    await runs.finish(run.id, { status: "completed", exitCode: 0, signal: null, usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0, cacheWriteTokens: 0, model: "fake", provider: "fake" }, costCents: 1, summary: "done", outcome: "advanced", effects: null, failureCode: null, failureMessage: null, result: {} });
    const finished = await runs.get(companyId, run.id);
    expect(finished).toMatchObject({ status: "completed", costCents: 1, outcome: "advanced", exitCode: 0 });
    expect(finished.finishedAt).not.toBeNull();
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json();
    expect(thread.items.filter((i: { type: string }) => i.type === "activity").map((i: { activity: { kind: string } }) => i.activity.kind)).toEqual(["created", "run_started", "status_changed", "run_finished"]);
  });

  /**
   * A subscription has already paid for the run, so the cents the CLI reports are a list price nobody is charged.
   * The activity carries the billing, because the feed reads the activity and nothing else.
   */
  it("records how a finished run was paid for", async () => {
    const task = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agentId }, status: "todo" });
    const runs = ctx.runtime.runs;
    const run = await runs.create(null, { companyId, agentId, taskId: task.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    await runs.start(run.id);
    await runs.finish(run.id, { status: "completed", exitCode: 0, signal: null, usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0, cacheWriteTokens: 0, model: "fake", provider: "fake", billing: "subscription" }, costCents: 41, summary: "done", outcome: "needs_followup", effects: null, failureCode: null, failureMessage: null, result: {} });
    const thread = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json();
    const finished = thread.items.find((i: { type: string; activity?: { kind: string } }) => i.type === "activity" && i.activity?.kind === "run_finished");
    expect(finished.activity.data).toMatchObject({ billing: "subscription", costCents: 41 });
  });

  it("refuses illegal transitions", async () => {
    const run = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(run.id);
    await ctx.runtime.runs.finish(run.id, { status: "cancelled", exitCode: null, signal: "SIGTERM", usage: null, costCents: null, summary: null, outcome: null, effects: null, failureCode: "cancelled", failureMessage: "Cancelled", result: {} });
    await expect(ctx.runtime.runs.start(run.id)).rejects.toThrow(/cannot move from cancelled to running/);
  });

  it("stores output with a NUL byte, because Postgres refuses 0x00 in text", async () => {
    const run = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(run.id);
    await ctx.runtime.runs.appendLog(run.id, "stdout", "before\u0000after\n");
    const chunk = await ctx.runtime.runs.readLog(companyId, run.id, 0, 1000);
    expect(chunk.content).toBe("beforeafter\n");
  });

  it("ignores output that is only NUL bytes", async () => {
    const run = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.appendLog(run.id, "stdout", "\u0000\u0000");
    expect((await ctx.runtime.runs.readLog(companyId, run.id, 0, 1000)).content).toBe("");
  });

  it("finishes a run whose summary and failure message hold a NUL byte", async () => {
    const run = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(run.id);
    await ctx.runtime.runs.finish(run.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: "tail\u0000end", outcome: "failed", effects: null, failureCode: "adapter_failed", failureMessage: "bad\u0000exit", result: {} });
    expect(await ctx.runtime.runs.get(companyId, run.id)).toMatchObject({ status: "failed", summary: "tailend", failureMessage: "badexit" });
  });

  it("appends numbered events and publishes them on the bus", async () => {
    const run = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    const seen: number[] = [];
    const off = ctx.runtime.bus.subscribe(run.id, (event) => seen.push(event.seq));
    await ctx.runtime.runs.appendEvent(run.id, "system", { message: "a" });
    await ctx.runtime.runs.appendEvent(run.id, "assistant", { text: "b" });
    off();
    await ctx.runtime.runs.appendEvent(run.id, "assistant", { text: "c" });
    expect(seen).toEqual([1, 2]);
    const page = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${run.id}/events?after=1&limit=1`)).json();
    expect(page.items.map((e: { seq: number; kind: string }) => [e.seq, e.kind])).toEqual([[2, "assistant"]]);
    expect(page.nextAfter).toBe(2);
  });

  it("stores log chunks with byte offsets, serves byte ranges across chunk boundaries, and truncates at the cap", async () => {
    const run = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.appendLog(run.id, "stdout", "héllo "); // 7 bytes
    await ctx.runtime.runs.appendLog(run.id, "stderr", "world\n"); // 6 bytes
    const whole = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${run.id}/log`)).json();
    expect(whole).toMatchObject({ content: "héllo world\n", offset: 0, nextOffset: null, totalBytes: 13 });
    const middle = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${run.id}/log?offset=3&limitBytes=5`)).json();
    expect(middle).toMatchObject({ content: "llo w", nextOffset: 8 });
    await ctx.runtime.runs.appendLog(run.id, "stdout", "x".repeat(2000));
    const capped = await ctx.runtime.runs.get(companyId, run.id);
    expect(capped.logBytes).toBeLessThanOrEqual(1000 + 200);
    const tail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${run.id}/log?offset=${capped.logBytes - 60}`)).json();
    expect(tail.content).toContain("run output truncated");
    // Past the cap nothing more is stored: no second marker, no late output, and the byte count stays put.
    await ctx.runtime.runs.appendLog(run.id, "stdout", "z".repeat(2000));
    await ctx.runtime.runs.appendLog(run.id, "stderr", "late\n");
    const after = await ctx.runtime.runs.get(companyId, run.id);
    expect(after.logBytes).toBe(capped.logBytes);
    const chunks = await ctx.runtime.runs.listLogChunks(run.id);
    expect(chunks.filter((c) => c.chunk.includes("run output truncated"))).toHaveLength(1);
    expect(chunks.some((c) => c.chunk.includes("zzzz") || c.chunk.includes("late"))).toBe(false);
  });

  it("moves the silence clock on every adapter byte and event, stored or not, so a run past the log cap is not a stalled run", async () => {
    const run = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(run.id);
    await ctx.runtime.runs.appendLog(run.id, "stdout", "x".repeat(2000)); // capped
    const capped = await ctx.runtime.runs.get(companyId, run.id);
    await new Promise((r) => setTimeout(r, 10));
    await ctx.runtime.runs.appendLog(run.id, "stdout", "still alive");
    const later = await ctx.runtime.runs.get(companyId, run.id);
    expect(later.logBytes).toBe(capped.logBytes);
    expect(Date.parse(later.lastOutputAt!)).toBeGreaterThan(Date.parse(capped.lastOutputAt!));
    await new Promise((r) => setTimeout(r, 10));
    await ctx.runtime.runs.appendEvent(run.id, "system", { message: "runtime's own" });
    expect((await ctx.runtime.runs.get(companyId, run.id)).lastOutputAt).toBe(later.lastOutputAt);
    await ctx.runtime.runs.appendEvent(run.id, "assistant", { text: "thinking" });
    expect(Date.parse((await ctx.runtime.runs.get(companyId, run.id)).lastOutputAt!)).toBeGreaterThan(Date.parse(later.lastOutputAt!));
  });

  it("splits a chunk larger than 64 KiB", async () => {
    const big = await createTestContext({ runLogMaxBytes: 10 * 1024 * 1024 }, { runtime: "manual" });
    try {
      await big.reset();
      const cid = (await createCompany(big)).id;
      const aid = (await hireAgent(big, cid, { name: "Writer", title: "Writer" })).id;
      const run = await big.runtime.runs.create(null, { companyId: cid, agentId: aid, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
      await big.runtime.runs.appendLog(run.id, "stdout", "y".repeat(70 * 1024));
      const chunks = await big.runtime.runs.listLogChunks(run.id);
      expect(chunks.map((c) => c.byteLength)).toEqual([65536, 70 * 1024 - 65536]);
      // A split that would land inside a surrogate pair moves back one code unit, so no chunk holds half an emoji.
      const emoji = await big.runtime.runs.create(null, { companyId: cid, agentId: aid, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
      const text = "a" + "😀".repeat(16384); // 65537 bytes: the proportional cut (32768 code units) lands on a high surrogate
      await big.runtime.runs.appendLog(emoji.id, "stdout", text);
      const whole = await big.runtime.runs.readLog(cid, emoji.id, 0, 1_048_576);
      expect(whole.content).toBe(text);
      expect(whole.content.includes("\uFFFD")).toBe(false);
      expect((await big.runtime.runs.listLogChunks(emoji.id)).map((c) => c.byteLength)).toEqual([65533, 4]);
    } finally {
      await big.close();
    }
  });
});
