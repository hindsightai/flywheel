import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/** True while a process of the group lives. An agent runs in its own process group, and the group has the id of the agent's process. */
function groupLives(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until<T>(read: () => T | null | undefined | false, what: string): Promise<T> {
  for (let i = 0; i < 200; i += 1) {
    const value = read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out: ${what}`);
}

describe("the server stops while an agent runs", () => {
  let ctx: TestContext;
  let dir: string;
  let started: number[] = [];
  // A shutdown is the end of a server. So each test has its own server.
  beforeEach(async () => {
    ctx = await createTestContext({}, { databaseSuffix: "shutdown", runtime: "manual" });
    await ctx.reset();
    dir = mkdtempSync(join(tmpdir(), "flywheel-shutdown-"));
    started = [];
  }, 120_000);
  afterEach(async () => {
    for (const pid of started) {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        // The test already saw the group end.
      }
    }
    rmSync(dir, { recursive: true, force: true });
    await ctx.close();
  });

  /** An agent whose process writes its id to a file, starts a second process in its group, and waits. */
  async function aRunningAgent(script: string) {
    const pidFile = join(dir, "pid");
    const companyId = (await createCompany(ctx)).id;
    const harness = { kind: "process", config: { command: "/bin/sh", args: ["-c", `echo $$ > ${pidFile}; ${script}`] } };
    const agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness })).id;
    const task = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agentId }, status: "todo" });
    await ctx.runtime.tick();
    const pid = await until(() => existsSync(pidFile) && Number(readFileSync(pidFile, "utf8").trim()), "the agent's process started");
    started.push(pid);
    const runs = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${task.id}`)).json()) as { items: Array<{ id: string; status: string }> };
    expect(runs.items).toMatchObject([{ status: "running" }]);
    return { companyId, runId: runs.items[0]!.id, pid };
  }

  it("ends the process group of each run, leaves the run as running, and the next start retries the run once", async () => {
    const { companyId, runId, pid } = await aRunningAgent("sleep 300 & wait");
    expect(groupLives(pid)).toBe(true);

    await ctx.runtime.executor.stopForShutdown({ termMs: 2_000, killMs: 1_000 });

    expect(groupLives(pid)).toBe(false);
    expect(ctx.runtime.executor.isInflight(runId)).toBe(false);
    expect(await ctx.runtime.runs.get(companyId, runId)).toMatchObject({ status: "running", failureCode: null });
    expect(await ctx.runtime.recovery.reconcileOrphans()).toMatchObject({ orphaned: 1, retried: 1 });
    expect(await ctx.runtime.runs.get(companyId, runId)).toMatchObject({ status: "scheduled_retry", failureCode: "orphaned" });
  });

  it("kills a process group that does not end on the first signal, inside the time that the shutdown gives", async () => {
    const { companyId, runId, pid } = await aRunningAgent("trap '' TERM; sleep 300 & wait");
    const before = Date.now();

    await ctx.runtime.executor.stopForShutdown({ termMs: 300, killMs: 2_000 });

    expect(Date.now() - before).toBeLessThan(2_300);
    expect(groupLives(pid)).toBe(false);
    expect(await ctx.runtime.runs.get(companyId, runId)).toMatchObject({ status: "running" });
  });

  it("starts no run after the shutdown began", async () => {
    const companyId = (await createCompany(ctx)).id;
    const agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } })).id;
    await ctx.runtime.executor.stopForShutdown({ termMs: 100, killMs: 100 });
    const task = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agentId }, status: "todo" });
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const runs = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${task.id}`)).json()) as { items: Array<{ status: string }> };
    expect(runs.items.map((run) => run.status)).toEqual(["queued"]);
  });
});
