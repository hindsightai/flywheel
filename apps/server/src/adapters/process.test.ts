import { createProcessAdapter } from "./process";
import { makeContext } from "./test-support";

describe("process adapter", () => {
  it("sends the prompt on stdin, captures stdout as the summary, and passes HOS_* env", async () => {
    const script = `const chunks=[];process.stdin.on('data',c=>chunks.push(c));process.stdin.on('end',()=>{process.stdout.write('echo:'+chunks.join('')+' run='+process.env.HOS_RUN_ID)})`;
    const ctx = makeContext({ prompt: "hello", config: { command: process.execPath, args: ["-e", script] } });
    const r = await createProcessAdapter().execute(ctx);
    expect(r).toMatchObject({ exitCode: 0, failureCode: null, summary: `echo:hello run=${ctx.runId}` });
    expect(ctx.logs.stdout.join("")).toContain("echo:hello");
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
});
