import { createProcessAdapter } from "../../src/adapters/process";
import { makeContext } from "../../src/adapters/test-support";

describe("process adapter", () => {
  it("sends the prompt on stdin, captures stdout as the summary, and passes FLYWHEEL_* env", async () => {
    const script = `const chunks=[];process.stdin.on('data',c=>chunks.push(c));process.stdin.on('end',()=>{process.stdout.write('echo:'+chunks.join('')+' run='+process.env.FLYWHEEL_RUN_ID)})`;
    const ctx = makeContext({ prompt: "hello", config: { command: process.execPath, args: ["-e", script] } });
    const r = await createProcessAdapter().execute(ctx);
    expect(r).toMatchObject({ exitCode: 0, failureCode: null, summary: `echo:hello run=${ctx.runId}` });
    expect(ctx.logs.stdout.join("")).toContain("echo:hello");
  });
  it("the child sees an allowlisted environment plus its FLYWHEEL_* identity, never the server's own variables", async () => {
    const before = { FLYWHEEL_DATABASE_URL: process.env.FLYWHEEL_DATABASE_URL, SERVER_SECRET: process.env.SERVER_SECRET };
    process.env.FLYWHEEL_DATABASE_URL = "postgresql://secret";
    process.env.SERVER_SECRET = "s3cret";
    try {
      const ctx = makeContext({ prompt: "", config: { command: process.execPath, args: ["-e", "const e=process.env;process.stdout.write(JSON.stringify({FLYWHEEL_RUN_ID:e.FLYWHEEL_RUN_ID,PATH:e.PATH,FLYWHEEL_DATABASE_URL:e.FLYWHEEL_DATABASE_URL,SERVER_SECRET:e.SERVER_SECRET}))"] } });
      await createProcessAdapter().execute(ctx);
      // The streamed log, not the summary: the summary keeps only the last 2000 characters, and a long PATH (pnpm
      // prepends a bin directory per nesting level, so `pnpm check` has a longer one than a direct run) overruns it.
      const env = JSON.parse(ctx.logs.stdout.join("") || "{}") as Record<string, string>;
      expect(env.FLYWHEEL_RUN_ID).toBe(ctx.runId);
      expect(env.PATH).toBe(process.env.PATH);
      expect(env.FLYWHEEL_DATABASE_URL).toBeUndefined();
      expect(env.SERVER_SECRET).toBeUndefined();
    } finally {
      for (const [k, v] of Object.entries(before)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
  it("reports a missing command as configuration and a non-zero exit as adapter_failed", async () => {
    expect((await createProcessAdapter().execute(makeContext({ config: {} }))).failureCode).toBe("configuration");
    expect((await createProcessAdapter().execute(makeContext({ config: { command: process.execPath, args: ["-e", "process.exit(2)"] } }))).failureCode).toBe("adapter_failed");
  });
  it("testEnvironment checks the command resolves and the cwd exists", async () => {
    const ok = await createProcessAdapter().testEnvironment({ config: { command: process.execPath }, timeoutMs: 1000 });
    expect(ok.status).toBe("pass");
    const bad = await createProcessAdapter().testEnvironment({ config: { command: "nope-not-a-binary", cwd: "/nope" }, timeoutMs: 1000 });
    expect(bad.status).toBe("fail");
    expect(bad.checks.map((c) => c.code)).toEqual(["command_unresolvable", "cwd_invalid"]);
  });
  it("ends the child at once as cancelled when the run's signal was aborted before the adapter was called", async () => {
    const controller = new AbortController();
    controller.abort();
    const started = Date.now();
    const r = await createProcessAdapter().execute(makeContext({ signal: controller.signal, config: { command: process.execPath, args: ["-e", "setTimeout(() => {}, 60000)"] } }));
    expect(r.failureCode).toBe("cancelled");
    expect(Date.now() - started).toBeLessThan(4_000);
  });
});
