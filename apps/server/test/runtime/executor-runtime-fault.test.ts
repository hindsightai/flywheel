import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { agentWakeupRequests } from "@hindsight-os/db";
import { and, eq, sql } from "drizzle-orm";
import { isNeedsYou } from "@hindsight-os/shared";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Part E, Task E2. On 2026-11-21 a Codex run could not start its shell or write its files, and the agent asked the
 * person to restore its workspace. A fault in the agent's own runtime is the system's problem. The run records it,
 * the task waits on the system, and the organization sees one plain problem where the server shows its health.
 */
let ctx: TestContext;
let companyId: string;
let agentId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } })).id;
});
afterAll(() => ctx.close());

const me = () => ({ kind: "agent" as const, id: agentId });
const run = async (now?: Date) => {
  await ctx.runtime.tick(now);
  await ctx.runtime.drain();
};
const runsOf = async (taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${taskId}`)).json()).items;
const task = async (id: string) => (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${id}`)).json();
const health = async (company = companyId) => (await ctx.request("GET", `/api/v1/companies/${company}/runtime-health`)).json();

// The harness's own events, as the Codex parser names them. A tool's output is never read for a fault.
const WRITE_FAILED = { kind: "system" as const, data: { subtype: "write_failed", id: "c1", path: "/srv/hos/workspaces/a/_shared/.write-test", message: "Failed to write file /srv/hos/workspaces/a/_shared/.write-test: Operation not permitted" } };
const SHELL_FAILED = { kind: "system" as const, data: { subtype: "sandbox_failed", id: "c2", message: "bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted" } };

describe("a fault in the agent's own runtime", () => {
  it("waits for the worker shell and resumes the original task once when the shell becomes healthy", async () => {
    const dir = await mkdtemp(join(tmpdir(), "hos-recovery-"));
    const command = join(dir, "codex");
    const adapter = vi.spyOn(ctx.services.registry.get("codex_local")!, "execute").mockImplementation(ctx.fakeAdapter.execute);
    try {
      await writeFile(command, "#!/bin/sh\nexit 1\n", { mode: 0o700 });
      const analyst = await hireAgent(ctx, companyId, { name: "Analyst", title: "Analyst", harness: { kind: "codex_local", config: { command, cwd: dir } } });
      const t = await createTask(ctx, companyId, { title: "Generate forecast figures", assignee: { kind: "agent", id: analyst.id }, status: "todo" });
      ctx.fakeAdapter.behave({ events: [{ kind: "system", data: { subtype: "sandbox_failed", message: "bwrap: setting up uid map: Permission denied" } }] });
      await run();
      expect((await runsOf(t.id))[0]).toMatchObject({ status: "failed", failureCode: "runtime_fault", retryAt: null });
      expect((await task(t.id)).blockedReason.code).toBe("shell_unavailable");
      expect(await health()).toEqual({ ok: false, problem: "shell_unavailable" });
      await ctx.services.supervisor.recoverShellTasks();
      expect(adapter).toHaveBeenCalledTimes(1);
      await writeFile(command, '#!/bin/sh\n[ "$1" = sandbox ] && exec /bin/pwd\n');
      ctx.fakeAdapter.behave({});
      await Promise.all([ctx.services.supervisor.recoverShellTasks(), ctx.services.supervisor.recoverShellTasks()]);
      await run();
      expect(adapter).toHaveBeenCalledTimes(2);
      expect((await runsOf(t.id))[0].status).toBe("completed");
      expect(await health()).toEqual({ ok: true, problem: null });
    } finally {
      adapter.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("is recorded on the run, keeps the task off the person, and shows one problem in the server's health", async () => {
    const t = await createTask(ctx, companyId, { title: "Export the images", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ events: [WRITE_FAILED] });
    await run();

    const [first] = await runsOf(t.id);
    expect(first).toMatchObject({ status: "scheduled_retry", failureCode: "runtime_fault", attempt: 1 });
    expect(first.marks.runtimeFault).toMatchObject({ kind: "file_write", path: "/srv/hos/workspaces/a/_shared/.write-test", error: expect.stringContaining("Failed to write file") });
    expect(first.failureMessage).toContain("Failed to write file");

    const reason = (await task(t.id)).blockedReason;
    expect(reason).toMatchObject({ code: "runtime_fault", params: { agent: "Writer" } });
    expect(isNeedsYou(reason)).toBe(false);
    // Nothing waits on the person: no card in Waiting on you.
    const cards = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${t.id}/interactions`)).json();
    expect(cards.items).toHaveLength(0);

    expect((await health())).toEqual({ ok: false, problem: "cannot_save_files" });
    // The fault is this organization's. Another organization reads no problem, and the public health check names none.
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect(await health(other)).toEqual({ ok: true, problem: null });
    expect((await (await ctx.request("GET", "/api/v1/health")).json()).runtime).toBeUndefined();
  });

  it("retries once in a fresh run, stops after the second fault, and the problem closes when a run works again", async () => {
    const t = await createTask(ctx, companyId, { title: "Export the images", assignee: me(), status: "todo" });
    const other = await createTask(ctx, companyId, { title: "Attach the images", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ events: [SHELL_FAILED] });
    await run();
    const first = (await runsOf(t.id))[0] ?? (await runsOf(other.id))[0];
    expect(first.failureCode).toBe("runtime_fault");

    // The retry runs in a fresh session, and the same fault ends the chain.
    await run(new Date(Date.parse(first.retryAt) + 1_000));
    await run(new Date(Date.parse(first.retryAt) + 2_000));
    const stoppedTask = first.taskId as string;
    const [second] = await runsOf(stoppedTask);
    expect(second).toMatchObject({ status: "failed", failureCode: "runtime_fault", attempt: 2, retryOfRunId: first.id });
    expect(second.retryAt).toBeNull();
    expect(ctx.fakeAdapter.calls.find((call) => call.runId === second.id)?.session).toBeNull();
    const reason = (await task(stoppedTask)).blockedReason;
    expect(reason).toMatchObject({ code: "runtime_fault" });
    expect(isNeedsYou(reason)).toBe(false);
    expect((await health()).ok).toBe(false);

    // A run of the agent that works again closes the problem and starts the stopped task again.
    ctx.fakeAdapter.behave({});
    const fresh = await createTask(ctx, companyId, { title: "Write the caption", assignee: me(), status: "todo" });
    for (let i = 0; i < 6 && (await runsOf(fresh.id)).length === 0; i++) await run(new Date(Date.now() + 120_000 * (i + 1)));
    expect((await runsOf(fresh.id))[0]).toMatchObject({ status: "completed" });
    expect((await health())).toEqual({ ok: true, problem: null });
    for (let i = 0; i < 6 && (await runsOf(stoppedTask)).length < 3; i++) await run(new Date(Date.now() + 240_000 * (i + 1)));
    expect((await runsOf(stoppedTask))[0]).toMatchObject({ invocationSource: "retry", status: "completed" });
  });

  it("never reads a fault from a tool's output, such as a file that holds the text of one", async () => {
    const t = await createTask(ctx, companyId, { title: "Read the notes", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ events: [{ kind: "tool_result", data: { id: "c1", content: "notes.md: Failed to write file /tmp/x\nbwrap: loopback: Failed RTM_NEWADDR: Operation not permitted", isError: false } }] });
    await run();
    const [done] = await runsOf(t.id);
    expect(done).toMatchObject({ status: "completed", failureCode: null });
    expect(done.marks.runtimeFault).toBeUndefined();
  });

  it("starts a stopped task again exactly once, however many later runs of the agent work", async () => {
    const t = await createTask(ctx, companyId, { title: "Export the images", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ events: [SHELL_FAILED] });
    await run();
    const [first] = await runsOf(t.id);
    await run(new Date(Date.parse(first.retryAt) + 1_000));
    await run(new Date(Date.parse(first.retryAt) + 2_000));
    expect((await runsOf(t.id))[0]).toMatchObject({ status: "failed", failureCode: "runtime_fault", attempt: 2 });

    // The runtime still fails for the stopped task only. Three other runs of the agent work.
    for (let n = 1; n <= 3; n++) {
      ctx.fakeAdapter.behave({});
      const fresh = await createTask(ctx, companyId, { title: `Write caption ${n}`, assignee: me(), status: "todo" });
      for (let i = 0; i < 6 && (await runsOf(fresh.id)).length === 0; i++) await run(new Date(Date.now() + 120_000 * (n * 10 + i)));
      ctx.fakeAdapter.behave({ events: [SHELL_FAILED] });
      for (let i = 0; i < 4; i++) await run(new Date(Date.now() + 120_000 * (n * 10 + 6 + i)));
    }
    const restarts = (await runsOf(t.id)).filter((r: { invocationSource: string; attempt: number }) => r.attempt === 1 && r.invocationSource === "retry");
    expect(restarts).toHaveLength(1);
    // About 30 scheduler ticks. They take 4 s on a laptop, and CI went over the default 5 s limit on 2026-11-23.
  }, 20_000);

  it("a run with no fault shows no problem", async () => {
    await createTask(ctx, companyId, { title: "T", assignee: me(), status: "todo" });
    await run();
    expect((await health())).toEqual({ ok: true, problem: null });
  });
});

/**
 * Part E, Task E5. On 2026-11-21 a fetched PDF put raw bytes in a tool result. Postgres refused the NUL in jsonb, nothing
 * caught the error, and the whole server stopped. One bad tool result must not do that.
 */
describe("a tool result that holds a NUL byte", () => {
  it("is written without the NUL, and the run goes on", async () => {
    const t = await createTask(ctx, companyId, { title: "Read the PDF", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ events: [{ kind: "tool_result", data: { id: "c1", content: "%PDF-1.7\u0000\u0001binary", isError: false, ["key\u0000"]: "v" } }] });
    await run();
    const [done] = await runsOf(t.id);
    expect(done.status).toBe("completed");
    const events = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${done.id}/events`)).json();
    const result = events.items.find((event: { kind: string }) => event.kind === "tool_result");
    expect(result.data).toEqual({ id: "c1", content: "%PDF-1.7\u0001binary", isError: false, key: "v" });
  });

  it("a run whose last event cannot be written still reaches its final state", async () => {
    const t = await createTask(ctx, companyId, { title: "Read the PDF", assignee: me(), status: "todo" });
    // Another task of the agent that a runtime fault stopped. A run that works starts it again after its row is final.
    const stopped = await createTask(ctx, companyId, { title: "Export the images", status: "todo" });
    await ctx.db.execute(sql`update hindsight_os.tasks set assignee_kind = 'agent', assignee_id = ${agentId}, blocked_reason_code = 'runtime_fault', blocked_reason_params = '{"agent":"Writer"}'::jsonb, blocked_since = now() where id = ${stopped.id}`);
    // The database refuses the run's final status event, as it refused the NUL on 2026-11-21.
    await ctx.db.execute(sql`create or replace function hindsight_os.refuse_status_event() returns trigger language plpgsql as $$ begin if new.kind = 'status' and new.data->>'status' = 'completed' then raise exception 'refused for the test'; end if; return new; end $$`);
    await ctx.db.execute(sql`create trigger refuse_status_event before insert on hindsight_os.run_events for each row execute function hindsight_os.refuse_status_event()`);
    try {
      await run();
    } finally {
      await ctx.db.execute(sql`drop trigger if exists refuse_status_event on hindsight_os.run_events`);
      await ctx.db.execute(sql`drop function if exists hindsight_os.refuse_status_event()`);
    }
    const [done] = await runsOf(t.id);
    expect(done.status).toBe("completed");
    const restarts = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.taskId, stopped.id), eq(agentWakeupRequests.reason, "retry")));
    expect(restarts).toHaveLength(1);
  });
});
