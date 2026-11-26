import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { definePlugin, runWorker } from "../src/worker.ts";
import { encode, parseLine, type RpcMessage } from "../src/protocol.ts";

const manifest = { id: "acme.hello", apiVersion: 1, version: "1.0.0", displayName: "Hello", entrypoints: { worker: "w.js" }, capabilities: ["state:read-write"] };

/** A host end of the wire: writes requests into the worker's stdin, reads its stdout, answers its calls. */
function hostEnd(answer: (method: string, params: unknown) => unknown = () => null) {
  const input = new PassThrough();
  const output = new PassThrough();
  const received: RpcMessage[] = [];
  const waiting = new Map<number, (message: RpcMessage) => void>();
  let buffer = "";
  output.on("data", (chunk: Buffer) => {
    buffer += chunk.toString();
    let index: number;
    while ((index = buffer.indexOf("\n")) !== -1) {
      const message = parseLine(buffer.slice(0, index));
      buffer = buffer.slice(index + 1);
      if (!message) continue;
      received.push(message);
      if ("id" in message && "method" in message) {
        // The worker is calling the host.
        input.write(encode({ jsonrpc: "2.0", id: message.id, result: answer(message.method, message.params) }));
      } else if ("id" in message) {
        waiting.get(message.id as number)?.(message);
      }
    }
  });
  let nextId = 1;
  const call = (method: string, params?: unknown) =>
    new Promise<RpcMessage>((resolve) => {
      const id = nextId++;
      waiting.set(id, resolve);
      input.write(encode({ jsonrpc: "2.0", id, method, params }));
    });
  return { io: { input, output }, call, received };
}

describe("a worker", () => {
  it("sets up, reports what it registered, and dispatches a job to its handler", async () => {
    const plugin = definePlugin({
      async setup(ctx) {
        ctx.jobs.register("sync", async (job) => ({ ran: job.jobKey, company: job.companyId }));
      },
    });
    const host = hostEnd();
    runWorker(plugin, host.io);
    const setup = await host.call("setup", { manifest, pluginDir: "/p", hostVersion: "1" });
    expect(setup).toMatchObject({ result: { ok: true, jobs: ["sync"] } });
    const run = await host.call("job.run", { jobKey: "sync", runId: "r1", companyId: "c1", triggeredBy: "manual" });
    expect(run).toMatchObject({ result: { ran: "sync", company: "c1" } });
  });

  /** A handler that throws answers its request with an error and the worker stays up for the next one. */
  it("answers a throwing handler with an error and keeps serving", async () => {
    const plugin = definePlugin({
      async setup(ctx) {
        ctx.jobs.register("bad", async () => {
          throw new Error("the API said no");
        });
        ctx.jobs.register("good", async () => "fine");
      },
    });
    const host = hostEnd();
    runWorker(plugin, host.io);
    await host.call("setup", { manifest, pluginDir: "/p", hostVersion: "1" });
    const bad = await host.call("job.run", { jobKey: "bad", runId: "r1", companyId: null, triggeredBy: "manual" });
    expect(bad).toMatchObject({ error: { message: "the API said no" } });
    const good = await host.call("job.run", { jobKey: "good", runId: "r2", companyId: null, triggeredBy: "manual" });
    expect(good).toMatchObject({ result: "fine" });
  });

  it("names a job, webhook or tool it does not have", async () => {
    const host = hostEnd();
    runWorker(definePlugin({ setup() {} }), host.io);
    await host.call("setup", { manifest, pluginDir: "/p", hostVersion: "1" });
    expect(await host.call("job.run", { jobKey: "nope", runId: "r", companyId: null, triggeredBy: "manual" })).toMatchObject({ error: { code: -32601, message: "This plugin has no job called nope" } });
    expect(await host.call("tool.execute", { toolKey: "nope", companyId: "c", agentId: "a", runId: null, args: {} })).toMatchObject({ error: { message: "This plugin has no tool called nope" } });
  });

  it("refuses a method that is not on the wire", async () => {
    const host = hostEnd();
    runWorker(definePlugin({ setup() {} }), host.io);
    expect(await host.call("fs.read", { path: "/etc/passwd" })).toMatchObject({ error: { code: -32601 } });
  });

  /** The worker's stdout is the wire, so `console.log` has to become a log notification rather than a stray line. */
  it("turns console output into log notifications rather than corrupting the stream", async () => {
    const plugin = definePlugin({
      async setup() {
        console.log("hello from the plugin");
        console.error("something", { went: "wrong" });
      },
    });
    const host = hostEnd();
    runWorker(plugin, host.io);
    await host.call("setup", { manifest, pluginDir: "/p", hostVersion: "1" });
    const logs = host.received.filter((message) => "method" in message && message.method === "log");
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({ params: { level: "info", message: "hello from the plugin" } });
    expect(logs[1]).toMatchObject({ params: { level: "error", message: 'something {"went":"wrong"}' } });
  });

  it("calls the host for state and gets the answer back", async () => {
    const plugin = definePlugin({
      async setup(ctx) {
        ctx.data.register("counter", async ({ companyId }) => {
          const current = (await ctx.state.get<number>("n", companyId)) ?? 0;
          await ctx.state.set("n", current + 1, companyId);
          return { n: current + 1 };
        });
      },
    });
    const store = new Map<string, unknown>();
    const host = hostEnd((method, params) => {
      const p = params as { key: string; value?: unknown };
      if (method === "state.get") return store.get(p.key) ?? null;
      if (method === "state.set") store.set(p.key, p.value);
      return null;
    });
    runWorker(plugin, host.io);
    await host.call("setup", { manifest, pluginDir: "/p", hostVersion: "1" });
    expect(await host.call("data.get", { key: "counter", companyId: "c", userId: null, params: {} })).toMatchObject({ result: { n: 1 } });
    expect(await host.call("data.get", { key: "counter", companyId: "c", userId: null, params: {} })).toMatchObject({ result: { n: 2 } });
  });

  it("answers health and config tests, with defaults when the plugin sets none", async () => {
    const host = hostEnd();
    runWorker(definePlugin({ setup(ctx) { ctx.configTest.set(async (config) => (config.token ? { ok: true } : { ok: false, message: "token is missing" })); } }), host.io);
    await host.call("setup", { manifest, pluginDir: "/p", hostVersion: "1" });
    expect(await host.call("health", {})).toMatchObject({ result: { status: "ok" } });
    expect(await host.call("config.test", { config: {}, companyId: null })).toMatchObject({ result: { ok: false, message: "token is missing" } });
  });
});
