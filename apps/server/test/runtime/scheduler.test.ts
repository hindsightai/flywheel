import { eq } from "drizzle-orm";
import { agentWakeupRequests } from "@hindsightai/db";
import { countActionableTasksForAgent } from "../../src/repos/tasks";
import { claimDueWakes } from "../../src/repos/wakes";
import { boundAgent, createCompany, createTask, finishRun, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", claimLockTimeoutMs: 200 });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

/** The slot tests cap the agent at one run. A new agent runs five at a time. */
const oneRunAtATime = async (agentId: string) => {
  const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agentId}`, { heartbeat: { maxConcurrentRuns: 1 } });
  expect(res.status).toBe(200);
};

describe("scheduler tick", () => {
  it("resumes the runnable task when a legacy reminder points back to a task it blocks", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Coordinator", title: "Coordinator" });
    const current = await createTask(ctx, companyId, { title: "Draw the diagrams", assignee: { kind: "agent", id: agent.id } });
    const review = await createTask(ctx, companyId, { title: "Review the article", parentTaskId: null });
    await ctx.services.tasks.addRelation(companyId, current.id, { kind: "blocks", relatedTaskId: review.id }, { kind: "user", id: ctx.operator.id });
    await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, current.id));
    const outcome = await ctx.runtime.wakes.enqueue(null, { companyId, agentId: agent.id, taskId: current.id, reason: "scheduled",
      detail: "legacy", requestedBy: { kind: "agent", id: agent.id }, notBefore: new Date(Date.now() - 1), payload: { note: `Check ${review.identifier} for the feedback.` } });
    expect(outcome.kind).toBe("enqueued");
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    expect((await ctx.runtime.tick()).admitted).toBe(1);
    const [wake] = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, current.id));
    expect(wake).toMatchObject({ status: "claimed", payload: { circularWaitTasks: [review.identifier] } });
  });
  /**
   * UX fixes, Task 10: each agent ran one task at a time, and work waited 33 to 52 minutes for a busy agent. A new
   * agent runs several tasks at once. It never runs two on the same task.
   */
  it("runs one agent on three tasks at once, and never twice on the same task", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const me = { kind: "agent", id: agent.id };
    const made = [];
    for (const title of ["First", "Second", "Third"]) made.push(await createTask(ctx, companyId, { title, assignee: me, status: "todo" }));
    // A second wake on the first task, due now, in the same claim as the first.
    await ctx.runtime.wakes.enqueue(null, { companyId, agentId: agent.id, taskId: made[0]!.id, reason: "scheduled", detail: "again", requestedBy: { kind: "agent", id: agent.id }, notBefore: new Date(Date.now() - 1) });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    const result = await ctx.runtime.tick();
    expect(result.admitted).toBe(3);
    const live = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/live`)).json();
    const onTasks = live.items.map((i: { task: { id: string } }) => i.task.id).sort();
    expect(onTasks).toEqual(made.map((t) => t.id).sort());
    for (const t of made) expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${t.id}`)).json()).blockedReason, t.title).toBeNull();
    // Another tick admits nothing more: each task already has its run.
    expect((await ctx.runtime.tick()).admitted).toBe(0);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/live`)).json()).items).toHaveLength(3);
  });

  it("turns a pending wake into a running run and clears the task's reason", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    const result = await ctx.runtime.tick();
    expect(result).toMatchObject({ claimed: 1, admitted: 1 });
    const live = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/live`)).json();
    expect(live.items[0]).toMatchObject({ run: { status: "running", invocationSource: "assigned" }, task: { id: task.id } });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).status).toBe("in_progress");
  });

  /**
   * One company over its cap stopped every company on the instance.
   *
   * A budget refusal keeps its wake rather than killing it, so the work resumes when the Boss raises the cap.
   * With no time on it the wake stayed due for ever, and `claimDueWakes` takes the oldest due wakes on every
   * tick: the budget-blocked company's wakes sat at the head of the queue admitting nothing and hiding every
   * wake behind them. A company created hours later never ran its Chief at all, and nothing said why.
   */
  it("a company over its budget parks its own wakes and never starves another company's", async () => {
    const broke = await hireAgent(ctx, companyId, { name: "Spent", title: "Spent" });
    await createTask(ctx, companyId, { title: "Blocked", assignee: { kind: "agent", id: broke.id }, status: "todo" });
    // A hard stop before a penny is spent: every run reserves more than the whole cap, so none can be admitted.
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/budgets`, { scopeKind: "agent", scopeId: broke.id, amountCents: 1, reservationCents: 100 })).status).toBe(200);

    const first = await ctx.runtime.tick();
    expect(first).toMatchObject({ claimed: 1, admitted: 0, refused: 1 });
    // Kept, so a raise can still start it, but parked past now so it cannot sit due at the head of the queue.
    const [parked] = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, broke.id));
    expect(parked?.status).toBe("pending");
    expect(parked?.refusedCode).toMatch(/^budget_/);
    expect(parked?.notBefore && parked.notBefore.getTime()).toBeGreaterThan(Date.now());

    // A second company, created after the first went over, runs normally.
    const other = (await createCompany(ctx, { name: "Second", slug: "second" })).id;
    const fresh = await hireAgent(ctx, other, { name: "Writer", title: "Writer" });
    await createTask(ctx, other, { title: "Work", assignee: { kind: "agent", id: fresh.id }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    const second = await ctx.runtime.tick();
    expect(second).toMatchObject({ admitted: 1 });
    // And the parked wake is not even claimed again: it is no longer due.
    expect(second.claimed).toBe(1);
  });

  /**
   * A slot_full refusal keeps its wake with no time on it, because the finalizer's kick starts it. The claim took
   * the oldest due wakes, so one busy agent's parked wakes sat at the head of the queue on every tick. On a live
   * instance 50 of them hid 1,085 wakes, and a task its blocker had just cleared waited with no run at all.
   */
  it("claims each agent's oldest wake first and parked wakes last, so one busy agent never hides another agent's work", async () => {
    const busy = await hireAgent(ctx, companyId, { name: "Busy", title: "Busy" });
    const busyWakes = [];
    for (const title of ["One", "Two", "Three", "Four"]) {
      const task = await createTask(ctx, companyId, { title, assignee: { kind: "agent", id: busy.id }, status: "todo" });
      const [wake] = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, task.id));
      busyWakes.push(wake!);
    }
    // The two oldest are parked behind the agent's full slot.
    for (const wake of busyWakes.slice(0, 2)) await ctx.db.update(agentWakeupRequests).set({ refusedCode: "slot_full" }).where(eq(agentWakeupRequests.id, wake.id));
    const other = await hireAgent(ctx, companyId, { name: "Other", title: "Other" });
    const later = await createTask(ctx, companyId, { title: "Later", assignee: { kind: "agent", id: other.id }, status: "todo" });
    const [otherWake] = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, later.id));

    const claimed = await ctx.db.transaction((tx) => claimDueWakes(tx, 2, new Date()));
    expect(claimed.map((wake) => wake.id).sort()).toEqual([busyWakes[2]!.id, otherWake!.id].sort());
  });

  it("holds a second task behind a full slot with slot_full, then admits it when the first run ends", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    await oneRunAtATime(agent.id);
    const me = { kind: "agent", id: agent.id };
    const first = await createTask(ctx, companyId, { title: "First", assignee: me, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    const second = await createTask(ctx, companyId, { title: "Second", assignee: me, status: "todo" });
    await ctx.runtime.tick();
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${second.id}`)).json()).blockedReason).toMatchObject({ code: "slot_full" });
    await ctx.fakeAdapter.releaseAll(); // the first run completes
    await ctx.runtime.drain();
    await ctx.runtime.tick();
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${second.id}`)).json()).blockedReason).toBeNull();
    const runs = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs`)).json();
    expect(runs.items.map((r: { taskId: string; status: string }) => [r.taskId, r.status]).sort()).toEqual([[first.id, "completed"], [second.id, "running"]].sort());
  });

  it("two tasks for one agent claimed in the same tick: one run, the other waits with slot_full (a run admitted a moment ago is still queued)", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    await oneRunAtATime(agent.id);
    const me = { kind: "agent", id: agent.id };
    const first = await createTask(ctx, companyId, { title: "First", assignee: me, status: "todo" });
    const second = await createTask(ctx, companyId, { title: "Second", assignee: me, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    const result = await ctx.runtime.tick();
    expect(result).toMatchObject({ claimed: 2, admitted: 1, refused: 1 });
    const live = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/live`)).json();
    expect(live.items.map((i: { task: { id: string } }) => i.task.id)).toEqual([first.id]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${second.id}`)).json()).blockedReason).toMatchObject({ code: "slot_full" });
  });

  it("a comment on a task parked behind a full slot keeps the slot_full sentence (coalescing never overwrites an admission reason)", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    await oneRunAtATime(agent.id);
    const me = { kind: "agent", id: agent.id };
    await createTask(ctx, companyId, { title: "First", assignee: me, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    const second = await createTask(ctx, companyId, { title: "Second", assignee: me, status: "todo" });
    await ctx.runtime.tick();
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${second.id}/comments`, { body: "Any news?" });
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, second.id));
    expect(wakes.map((w) => w.status).sort()).toEqual(["coalesced", "pending"]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${second.id}`)).json()).blockedReason).toMatchObject({ code: "slot_full" });
  });

  it("fires a timer wake when the interval elapsed, skips it when nothing is actionable", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    // Skipping is the thing under test, and it is no longer what a hire starts on: a hire's timer runs whether or
    // not a task is already queued, because a team that skipped sat in review for good.
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}`, { heartbeat: { enabled: true, intervalSec: 60, skipTimerWhenNoActionableWork: true } });
    await ctx.runtime.tick(new Date(Date.now() + 120_000));
    const a = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agent.id}`)).json();
    expect(a.runtime.blockedReason.code).toBe("nothing_actionable");
    expect(await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id))).toHaveLength(1);
    await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    await ctx.runtime.drain();
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id));
    expect(wakes.map((w) => w.reason).sort()).toEqual(["assigned", "timer"]);
  });

  it("eight agents assigned at once each get exactly one run (pool-warmed, SKIP LOCKED claim)", async () => {
    const agents = await Promise.all(Array.from({ length: 8 }, (_, i) => hireAgent(ctx, companyId, { name: `A${i}`, title: "A" })));
    await Promise.all(Array.from({ length: 4 }, () => ctx.request("GET", `/api/v1/companies/${companyId}/agents`)));
    await Promise.all(agents.map((a) => createTask(ctx, companyId, { title: a.name, assignee: { kind: "agent", id: a.id }, status: "todo" })));
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    // Concurrent ticks share the in-flight promise (the second and third kick a follow-up tick instead of racing the claim).
    const results = await Promise.all([ctx.runtime.tick(), ctx.runtime.tick(), ctx.runtime.tick()]);
    expect(results[0]?.admitted).toBe(8);
    expect(results[1]).toBe(results[0]);
    expect(results[2]).toBe(results[0]);
    const live = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/live`)).json();
    expect(live.items).toHaveLength(8);
    expect(new Set(live.items.map((i: { agent: { id: string } }) => i.agent.id)).size).toBe(8);
  });

  it("a locked agent row makes the claim fail fast: the wake stays pending and silent, and only the third try refuses it with admission_lock", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } });
    const task = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    // Hold a row lock on the agent from a second connection; the tick's `SET LOCAL lock_timeout` (200 ms here) turns the wait into 55P03.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const holder = ctx.sql.begin(async (tx) => {
      await tx`select id from flywheel.agents where id = ${agent.id} for update`;
      await gate;
    });
    try {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const r = await ctx.runtime.tick();
        expect(r.lockContention).toBe(1);
        const [wake] = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id));
        expect(wake?.claimAttempts).toBe(attempt);
        expect(wake?.status).toBe(attempt < 3 ? "pending" : "refused");
        // Below the limit the next tick retries on its own, so the operator is shown nothing: a sentence here would ask for help the system does not need.
        const reason = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason;
        if (attempt < 3) expect(reason).toBeNull();
        else expect(reason).toMatchObject({ code: "admission_lock", params: { agent: "Writer", attempts: 3 } });
      }
      const inbox = await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json();
      expect(inbox.items.find((i: { task: { id: string } }) => i.task.id === task.id).reason).toBe("needs_you");
    } finally {
      release();
      await holder;
    }
  });

  it("a contended claim below the limit gets its run on a later tick, with no sentence and nothing in the inbox in between", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } });
    const task = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const holder = ctx.sql.begin(async (tx) => {
      await tx`select id from flywheel.agents where id = ${agent.id} for update`;
      await gate;
    });
    try {
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        expect((await ctx.runtime.tick()).lockContention).toBe(1);
      }
      const inbox = await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json();
      expect(inbox.items.filter((i: { task: { id: string } }) => i.task.id === task.id)).toEqual([]);
    } finally {
      release();
      await holder;
    }
    // The contention is over; the same pending wake is claimed and the work runs, without the operator having touched anything.
    expect(await ctx.runtime.tick()).toMatchObject({ claimed: 1, admitted: 1, lockContention: 0 });
    await ctx.runtime.drain();
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id));
    expect(wakes.find((w) => w.reason === "assigned")).toMatchObject({ status: "claimed", claimAttempts: 2 });
    const runs = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${task.id}`)).json();
    expect(runs.items.map((r: { status: string }) => r.status)).toEqual(["completed"]);
    // Nothing the contention did is left on the task. What is there is what any finished run leaves: the run moved
    // the work and stopped, so the agent is woken to carry on. The claim's own silence is asserted above, while it
    // was still retrying. That is the part this test is about, and it is unchanged.
    expect(wakes.find((w) => w.reason === "continuation")).toMatchObject({ status: "pending", payload: { carryOn: true } });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
  });

  /**
   * Run seven, fault N1: the Writer's run checked out a card and ended. The card moved to the Analyst's stage. The
   * Analyst's wake was refused with task_locked, because admission read the checkout row and not its run.
   */
  it("admits the next owner's wake when the checkout on the task belongs to a run that ended", async () => {
    const writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })) as { id: string; apiKey: { token: string } };
    const analyst = await hireAgent(ctx, companyId, { name: "Analyst", title: "Analyst" });
    const task = await createTask(ctx, companyId, { title: "Card", status: "todo" });
    const run = await startRun(ctx, companyId, writer.id, task.id);
    expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/checkout`, {}, boundAgent(writer.apiKey.token, run.id))).status).toBe(200);
    await finishRun(ctx, run.id);
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { assignee: { kind: "agent", id: analyst.id } })).status).toBe(200);
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    const result = await ctx.runtime.tick();
    expect(result).toMatchObject({ admitted: 1 });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
  });

  it("still refuses another agent's wake while the run that holds the checkout is live", async () => {
    const writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })) as { id: string; apiKey: { token: string } };
    const analyst = await hireAgent(ctx, companyId, { name: "Analyst", title: "Analyst" });
    const task = await createTask(ctx, companyId, { title: "Card", status: "todo" });
    const run = await startRun(ctx, companyId, writer.id, null);
    expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/checkout`, {}, boundAgent(writer.apiKey.token, run.id))).status).toBe(200);
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { assignee: { kind: "agent", id: analyst.id } })).status).toBe(200);
    const result = await ctx.runtime.tick();
    expect(result).toMatchObject({ admitted: 0 });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason).toMatchObject({ code: "task_locked" });
  });

  it("a timed wake that comes due while a run is still on its task waits for that run (no sentence, no second run) and is admitted once it ends", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    // schedule_wake past the enqueue-time deferral: a pending wake with its own time, already due.
    const outcome = await ctx.runtime.wakes.enqueue(null, { companyId, agentId: agent.id, taskId: task.id, reason: "scheduled", detail: "run-1", requestedBy: { kind: "agent", id: agent.id }, notBefore: new Date(Date.now() - 1) });
    expect(outcome.kind).toBe("enqueued");
    const r = await ctx.runtime.tick();
    expect(r).toMatchObject({ claimed: 1, admitted: 0, refused: 1 });
    const [, timed] = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id)).orderBy(agentWakeupRequests.createdAt);
    expect(timed).toMatchObject({ status: "pending", refusedCode: "deferred", reason: "scheduled" });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/live`)).json()).items).toHaveLength(1);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    ctx.fakeAdapter.behave({});
    await ctx.fakeAdapter.releaseAll();
    await ctx.runtime.drain();
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const runs = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${task.id}`)).json();
    expect(runs.items.map((x: { invocationSource: string; status: string }) => [x.invocationSource, x.status])).toEqual([["scheduled", "completed"], ["assigned", "completed"]]);
  });
});

describe("scheduler kick (runtime: auto)", () => {
  it("an assignment starts a run within a second without a manual tick, even though the wake is enqueued inside the assigning transaction", async () => {
    const auto = await createTestContext({}, { runtime: "auto" });
    try {
      await auto.reset();
      const cid = (await createCompany(auto)).id;
      const agent = await hireAgent(auto, cid, { name: "Writer", title: "Writer" });
      auto.fakeAdapter.behave({ sleepMs: 60_000 });
      const task = await createTask(auto, cid, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" });
      await vi.waitFor(
        async () => {
          const live = await (await auto.request("GET", `/api/v1/companies/${cid}/runs/live`)).json();
          expect(live.items.map((i: { task: { id: string }; run: { status: string } }) => [i.task.id, i.run.status])).toEqual([[task.id, "running"]]);
        },
        { timeout: 1000, interval: 25 },
      );
    } finally {
      await auto.close(); // releases the sleeping run and drains before the pool closes
    }
  });

  /**
   * An agent that skips its idle timer skipped it while its team's finished work sat in review. On a live company
   * the Chief of Staff had seven deliverables waiting on her, nothing assigned to her, and an hourly timer she
   * declined to use: every agent idle and the board at zero.
   */
  it("counts work in review by somebody who reports to the agent as actionable", async () => {
    const chief = await hireAgent(ctx, companyId, { name: "Chief", title: "Chief of Staff" });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${chief.id}`, { heartbeat: { enabled: true, intervalSec: 60, skipTimerWhenNoActionableWork: true } });
    const hire = await hireAgent(ctx, companyId, { name: "Dendrology Lead", title: "Dendrology Lead", reportsToAgentId: chief.id });

    // Nothing of her own, and nothing of theirs finished: she skips.
    await ctx.runtime.tick(new Date(Date.now() + 120_000));
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${chief.id}`)).json()).runtime.blockedReason?.code).toBe("nothing_actionable");

    // Their work lands in review: that is hers to read, so she runs.
    const theirs = await createTask(ctx, companyId, { title: "Forty species accounts", assignee: { kind: "agent", id: hire.id } });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${theirs.id}`, { status: "in_review" });
    expect(await countActionableTasksForAgent(ctx.db, companyId, chief.id)).toBe(1);
  });

  /**
   * Closing a task releases whatever it was blocking, but only what was waiting on it at that moment. A dependency
   * set on a task that has since finished leaves its dependant in `blocked` with nothing blocking it and no event
   * coming. On a live company three tasks in one ladder sat that way for twenty-five minutes.
   */
  it("counts a blocked task whose blockers have all finished as actionable", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Key Designer", title: "Key Designer" });
    const blocker = await createTask(ctx, companyId, { title: "The one it waits on" });
    const waiting = await createTask(ctx, companyId, { title: "The one that waits", assignee: { kind: "agent", id: agent.id } });
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${blocker.id}/relations`, { relatedTaskId: waiting.id, kind: "blocks" });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${waiting.id}`, { status: "blocked" });

    // While the blocker is open, it is not the agent's to act on.
    expect(await countActionableTasksForAgent(ctx.db, companyId, agent.id)).toBe(0);

    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${blocker.id}`, { status: "done" });
    expect(await countActionableTasksForAgent(ctx.db, companyId, agent.id)).toBe(1);
  });
});

describe("the USAGE slot and the claim transaction", () => {
  let beforeRun: typeof ctx.services.slots.USAGE.beforeRun;
  beforeEach(() => {
    beforeRun = ctx.services.slots.USAGE.beforeRun;
  });
  afterEach(() => {
    ctx.services.slots.USAGE.beforeRun = beforeRun;
  });

  it("asks the slot while no transaction holds the wake, so a slow slot locks nothing", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    const locked: boolean[] = [];
    ctx.services.slots.USAGE.beforeRun = async (run) => {
      // Another connection takes the wake's row lock with NOWAIT. It fails at once if the claim transaction holds it.
      try {
        await ctx.sql.begin(async (q) => {
          await q`select id from flywheel.agent_wakeup_requests where agent_id = ${run.agentId} for update nowait`;
        });
        locked.push(false);
      } catch {
        locked.push(true);
      }
      return { allow: true };
    };
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    const result = await ctx.runtime.tick();
    expect(locked).toEqual([false]);
    expect(result).toMatchObject({ claimed: 1, admitted: 1 });
  });

  it("does not admit a wake that something else claimed while the slot was answering", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    ctx.services.slots.USAGE.beforeRun = async (run) => {
      // A second server claims the wake between the two passes.
      await ctx.db.update(agentWakeupRequests).set({ status: "claimed", claimedAt: new Date() }).where(eq(agentWakeupRequests.agentId, run.agentId));
      return { allow: true };
    };
    const result = await ctx.runtime.tick();
    expect(result).toMatchObject({ claimed: 1, admitted: 0 });
    const live = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/live`)).json();
    expect(live.items).toEqual([]);
  });

  it("refuses the run with the slot's sentence when the slot says no on the second pass", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    ctx.services.slots.USAGE.beforeRun = async () => ({ allow: false, status: 402, message: "No credits left." });
    const result = await ctx.runtime.tick();
    expect(result).toMatchObject({ claimed: 1, admitted: 0, refused: 1 });
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(detail.blockedReason).toMatchObject({ code: "usage_refused", params: { status: 402, message: "No credits left." } });
  });
});

it("admits a continuation with a record-only child and leaves a future timer booked after a required return", async () => {
  const agent = await hireAgent(ctx, companyId, { name: "Coordinator", title: "Coordinator" });
  const parent = await createTask(ctx, companyId, { title: "Inventory", assignee: { kind: "agent", id: agent.id } });
  await createTask(ctx, companyId, { title: "Routine check", parentTaskId: parent.id, returnMode: "record" });
  await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, parent.id));
  const wake = { companyId, taskId: parent.id, agentId: agent.id, requestedBy: null };
  await ctx.runtime.wakes.enqueue(null, { ...wake, reason: "continuation", detail: "resume" });
  ctx.fakeAdapter.behave({ sleepMs: 60_000 });
  expect((await ctx.runtime.tick()).admitted).toBe(1);
  ctx.fakeAdapter.releaseAll();
  await ctx.runtime.drain();
  const required = await createTask(ctx, companyId, { title: "Count", parentTaskId: parent.id });
  const later = new Date(Date.now() + 60_000);
  await ctx.runtime.wakes.enqueue(null, { ...wake, reason: "scheduled", detail: "later", notBefore: later });
  expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${required.id}`, { status: "done" })).status).toBe(200);
  const rows = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, parent.id));
  expect(rows.find(w => w.reason === "scheduled")).toMatchObject({ status: "pending", notBefore: later });
  expect(rows.filter(w => w.reason === "children_completed")).toHaveLength(1);
});

it.each(["pending", "claimed"])("recovers a %s delegation after a crash without losing a sibling or running a timer early", async (phase) => {
  const { id: agentId } = await hireAgent(ctx, companyId, { name: "Coordinator", title: "Coordinator" });
  const parent = await createTask(ctx, companyId, { title: "Reconcile inventory", assignee: { kind: "agent", id: agentId } });
  const taskId = parent.id;
  await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, taskId));
  const later = new Date(Date.now() + 3_600_000);
  await ctx.runtime.wakes.enqueue(null, { companyId, agentId, taskId, reason: "scheduled", detail: "audit", requestedBy: null, notBefore: later });
  const children = [];
  for (const title of ["Count stock", "Check sales"]) children.push(await createTask(ctx, companyId, { title, parentTaskId: taskId }));
  for (const child of children) {
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${child.id}`, { status: "done" })).status).toBe(200);
  }
  const rows = () => ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.taskId, taskId));
  const returned = (await rows()).find(w => w.reason === "children_completed")!;
  expect(returned).toMatchObject({ status: "pending" });
  if (phase === "claimed") {
    const run = await ctx.runtime.runs.create(null, { companyId, agentId, taskId, wakeId: returned.id, invocationSource: "children_completed", harness: "fake" });
    await ctx.db.update(agentWakeupRequests).set({ status: "claimed", runId: run.id, claimedAt: new Date() }).where(eq(agentWakeupRequests.id, returned.id));
    await ctx.runtime.runs.start(run.id);
  }
  expect((await ctx.runtime.recovery.reconcileOrphans()).retried).toBe(phase === "claimed" ? 1 : 0);
  expect((await ctx.runtime.recovery.reconcileOrphans()).retried).toBe(0);
  const now = new Date(Date.now() + 31_000);
  ctx.fakeAdapter.behave({ sleepMs: 60_000 });
  expect((await ctx.runtime.tick(now)).admitted).toBe(1);
  expect((await ctx.runtime.tick(now)).admitted).toBe(0);
  await vi.waitFor(() => expect(ctx.fakeAdapter.calls).toHaveLength(1));
  const call = ctx.fakeAdapter.calls[0]!;
  expect(call.env.FLYWHEEL_TASK_ID).toBe(taskId);
  expect(call.prompt).toContain("Count stock");
  expect(call.prompt).toContain("Check sales");
  expect((await rows()).find(w => w.reason === "scheduled")).toMatchObject({ status: "pending", notBefore: later });
});
