import { Hono } from "hono";
import type { AppEnv } from "../env";
import { RunEventBus } from "../runtime/event-bus";
import { eq } from "drizzle-orm";
import { tasks } from "@hindsight-os/db";
import { createCompany, createTask, hireAgent } from "../test/fixtures";
import { streamRunEvents } from "./runs";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
afterAll(() => ctx.close());

/** Reads SSE frames until `count` data frames arrived, then cancels the body: cancelling the reader is what reaches the server's stream.onAbort (a fetch signal never does through app.request). */
async function readFrames(res: Response, count: number): Promise<{ event: string; id: string; data: unknown }[]> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const frames: { event: string; id: string; data: unknown }[] = [];
  while (frames.length < count) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n\n")) >= 0) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      if (raw.startsWith(":")) continue;
      const fields: Record<string, string> = Object.fromEntries(raw.split("\n").map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()]));
      frames.push({ event: fields.event ?? "", id: fields.id ?? "", data: JSON.parse(fields.data ?? "null") });
    }
  }
  await reader.cancel();
  return frames;
}

describe("GET .../runs/{id}/events/stream", () => {
  it("replays events after the cursor, then streams new ones as they are appended", async () => {
    await ctx.reset();
    const companyId = (await createCompany(ctx)).id;
    const agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })).id;
    const run = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.appendEvent(run.id, "system", { message: "one" });
    await ctx.runtime.runs.appendEvent(run.id, "system", { message: "two" });
    const res = await ctx.app.request(`/api/v1/companies/${companyId}/runs/${run.id}/events/stream?after=1`);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const pending = readFrames(res, 2);
    await new Promise((r) => setTimeout(r, 50));
    await ctx.runtime.runs.appendEvent(run.id, "assistant", { text: "three" });
    const frames = await pending;
    expect(frames.map((f) => [f.event, f.id])).toEqual([
      ["system", "2"],
      ["assistant", "3"],
    ]);
    await vi.waitFor(() => expect(ctx.runtime.bus.listenerCount(run.id)).toBe(0));
  });
});

describe("SSE keepalive", () => {
  it("is a comment frame (`: ping`), never a named event a client would dispatch", async () => {
    const bus = new RunEventBus();
    const app = new Hono<AppEnv>().get("/", (c) => streamRunEvents(c, bus, { channel: "x", replay: async () => [], pingMs: 20 }));
    const res = await app.request("/");
    const reader = res.body!.getReader();
    let raw = "";
    while (!raw.includes("\n\n")) raw += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    expect(raw).toBe(": ping\n\n");
  });
});

/**
 * The participation rule P6a deliberately left out, now that there is more than one person it could answer
 * "no" for. The browser never sees a frame it is not entitled to: the filter is here, not in the toast.
 */
describe("GET .../events/stream: who is told", () => {
  it("sends a failed run on a task the reader is part of, and not one on a task they are not", async () => {
    await ctx.reset();
    const companyId = (await createCompany(ctx)).id;
    const agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })).id;
    // Created by the acting operator: they are a participant by the first of the four senses.
    const mine = (await createTask(ctx, companyId, { title: "Mine" })) as { id: string };
    const theirs = (await createTask(ctx, companyId, { title: "Theirs" })) as { id: string };
    // Detach the second one from the operator entirely: no creator, no assignee, no comments, no mentions.
    await ctx.db.update(tasks).set({ createdByKind: null, createdById: null, assigneeKind: null, assigneeId: null }).where(eq(tasks.id, theirs.id));

    const res = await ctx.app.request(`/api/v1/companies/${companyId}/events/stream`);
    const pending = readFrames(res, 1);
    await new Promise((r) => setTimeout(r, 50));
    const hidden = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: theirs.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.finish(hidden.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: null, effects: null, failureCode: "adapter_failed", failureMessage: "nope", result: {} });
    const shown = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: mine.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.finish(shown.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: null, effects: null, failureCode: "adapter_failed", failureMessage: "nope", result: {} });

    const frames = await pending;
    // Exactly one frame, and it is the one about the reader's own task — the other was filtered before the wire.
    expect(frames).toHaveLength(1);
    expect((frames[0]?.data as { data: { taskId: string } }).data.taskId).toBe(mine.id);
  });

  it("sends a failed run with no task to everybody, because there is no task to be left out of", async () => {
    await ctx.reset();
    const companyId = (await createCompany(ctx)).id;
    const agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })).id;
    const res = await ctx.app.request(`/api/v1/companies/${companyId}/events/stream`);
    const pending = readFrames(res, 1);
    await new Promise((r) => setTimeout(r, 50));
    const run = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.finish(run.id, { status: "failed", exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: null, effects: null, failureCode: "adapter_failed", failureMessage: "nope", result: {} });
    const frames = await pending;
    expect(frames).toHaveLength(1);
  });
});
