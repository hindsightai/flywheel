import postgres from "postgres";
import { createDatabase, newId } from "@hindsightai/db";
import { DEFAULT_DATABASE_URL } from "@hindsightai/db/testing";
import { insertRunEvent, toRunEvent } from "../../src/repos/run-events";
import { Hono } from "hono";
import type { AppEnv } from "../../src/env";
import { RunEventBus } from "../../src/runtime/event-bus";
import { createCompany, hireAgent } from "../support/fixtures";
import { streamRunEvents } from "../../src/routes/runs";
import { createTestContext, silentLog, type TestContext } from "../support/harness";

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
  it("receives only committed events across independent connections and resumes with the browser cursor", async () => {
    await ctx.reset();
    const companyId = (await createCompany(ctx)).id;
    const agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })).id;
    const run = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.appendEvent(run.id, "system", { message: "seen" });
    const url = new URL(process.env.FLYWHEEL_DATABASE_URL ?? DEFAULT_DATABASE_URL);
    const [database] = await ctx.sql`select current_database() as name`;
    url.pathname = database!.name;
    const peer = postgres(url.href, { max: 2 });
    const peerDb = createDatabase(peer);
    const reader = new RunEventBus({ db: ctx.db, sql: ctx.sql, log: silentLog });
    const writer = new RunEventBus({ db: peerDb, sql: peer, log: silentLog });
    try {
      const app = new Hono<AppEnv>().get("/", c => streamRunEvents(c, reader, { channel: run.id, after: 1, replay: async after => (await ctx.runtime.runs.events(companyId, run.id, after, 1000)).items }));
      await reader.listen();
      const response = await app.request("/");
      const pending = readFrames(response, 1);
      const text = "large response ".repeat(1000);
      async function append(value: string, rollback = false) {
        await peerDb.transaction(async tx => {
          const row = await insertRunEvent(tx, newId(), companyId, run.id, "assistant", { text: value });
          await writer.publish(run.id, companyId, toRunEvent(row), tx);
          if (rollback) throw new Error("rollback");
        });
      }
      await expect(append("discarded", true)).rejects.toThrow("rollback");
      await append(text);
      expect(await pending).toEqual([{ event: "assistant", id: "2", data: expect.objectContaining({ data: { text } }) }]);
      await append("missed while disconnected");
      const resumed = await ctx.app.request(`/api/v1/companies/${companyId}/runs/${run.id}/events/stream?after=0`, { headers: { "Last-Event-ID": "2" } });
      expect((await readFrames(resumed, 1))[0]).toMatchObject({ id: "3", data: { data: { text: "missed while disconnected" } } });
    } finally {
      await reader.stop();
      await peer.end();
    }
  });

});

it("replays every page after a long disconnect without a new writer wakeup", async () => {
  const runId = newId();
  const durable = Array.from({ length: 1003 }, (_, index) => ({
    id: newId(), runId, seq: index + 1, kind: "system" as const, data: {}, createdAt: new Date(0).toISOString(),
  }));
  const replay = vi.fn(async (after: number) => durable.slice(after, after + 1000));
  const app = new Hono<AppEnv>().get("/", c => streamRunEvents(c, new RunEventBus(), { channel: runId, after: 1, replay }));
  const frames = await readFrames(await app.request("/"), 1002);
  expect(frames.map(f => Number(f.id))).toEqual(durable.slice(1).map(e => e.seq));
  expect(replay.mock.calls.map(call => call[0])).toEqual([1, 1001]);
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
