import { eq, inArray } from "drizzle-orm";
import { agentWakeupRequests, runs, tasks } from "@hindsightai/db";
import { countActionableTasksForAgent, listAssignedTasksForAgent } from "../../src/repos/tasks";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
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

const wakesFor = (agentId: string) => ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agentId)).orderBy(agentWakeupRequests.createdAt);

describe("wake enqueue", () => {
  it("assigning a task to an agent enqueues an `assigned` wake with an idempotent key; re-saving the same assignment adds nothing", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "Write" });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { assignee: { kind: "agent", id: agent.id } });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { assignee: { kind: "agent", id: agent.id } });
    const wakes = await wakesFor(agent.id);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({ reason: "assigned", status: "pending", taskId: task.id, requestedByKind: "user" });
    expect(wakes[0]?.idempotencyKey).toMatch(new RegExp(`^assigned:${agent.id}:${task.id}:${task.id}@`));
  });

  it("parks a production run through finalization, deferred wake admission and a new comment", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } });
    const task = await createTask(ctx, companyId, { title: "Produce", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Queued before the hold" });
    const params = { capacityFunctionId: companyId, waiting: 1, cap: 1 };
    await ctx.services.blockers.block(null, { companyId, taskId: task.id, cause: "wip_cap", params });
    expect(await countActionableTasksForAgent(ctx.db, companyId, agent.id)).toBe(0);
    expect(await listAssignedTasksForAgent(ctx.db, companyId, agent.id, ["in_progress", "todo"])).toEqual([]);
    await ctx.services.blockers.blockAgent(null, { companyId, agentId: agent.id, cause: "slot_full", params: {}, mirrorToTasks: true });
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Arrived during the hold" });
    ctx.fakeAdapter.releaseAll();
    await ctx.runtime.drain();
    expect(await ctx.runtime.tick()).toMatchObject({ admitted: 0 });
    const history = await ctx.db.select().from(runs).where(eq(runs.taskId, task.id));
    expect(history.map(run => run.outcome)).toEqual(["blocked"]);
    const receipts = await wakesFor(agent.id);
    const parked = receipts.filter(wake => wake.status === "pending");
    expect(parked).toHaveLength(1);
    expect(parked[0]?.payload.commentIds).toHaveLength(2);
    expect(receipts.some(wake => wake.reason === "continuation")).toBe(false);
    const [held] = await ctx.db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(held).toMatchObject({ blockedReasonCode: "wip_cap", blockedReasonParams: params });

    await ctx.db.transaction(async tx => {
      await ctx.services.blockers.clear(tx, { companyId, taskId: task.id, resolvedBy: "superseded" });
      await ctx.services.wakes.enqueue(tx, { companyId, agentId: agent.id, taskId: task.id, reason: "continuation", detail: "capacity", requestedBy: null, payload: { capacityFunctionId: companyId } });
    });
    const ready = (await wakesFor(agent.id)).filter(wake => wake.status === "pending");
    expect(ready).toHaveLength(1);
    expect(ready[0]?.payload).toMatchObject({ capacityFunctionId: companyId, commentIds: parked[0]?.payload.commentIds });
  });

  it("clears the production wait when an operator unassigns its task", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "Produce", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    await ctx.services.blockers.block(null, { companyId, taskId: task.id, cause: "wip_cap", params: { capacityFunctionId: companyId, waiting: 1, cap: 1 } });
    const moved = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { assignee: null });
    expect(moved.status).toBe(200);
    expect((await moved.json()).blockedReason).toBeNull();
  });

  it("a second comment while the first wake is pending is coalesced into it, and the task says so", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "Write", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "First" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Second" });
    // The assignment wake is already pending, so both comments coalesce into it.
    const wakes = await wakesFor(agent.id);
    const pending = wakes.filter((w) => w.status === "pending");
    const coalesced = wakes.filter((w) => w.status === "coalesced");
    expect(pending).toHaveLength(1);
    expect(pending[0]?.reason).toBe("assigned");
    expect(coalesced).toHaveLength(2);
    expect(pending[0]?.coalescedCount).toBe(2);
    expect(coalesced.every((w) => w.coalescedIntoId === pending[0]?.id)).toBe(true);
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(detail.blockedReason.code).toBe("coalesced");
  });

  it("a comment while a run is running on the task is deferred", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } });
    const task = await createTask(ctx, companyId, { title: "Write", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick(); // the assignment wake becomes a running (fake, sleeping) run
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Mid-run" });
    const wakes = await wakesFor(agent.id);
    expect(wakes.map((w) => w.status)).toEqual(["claimed", "deferred"]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason.code).toBe("deferred");
  });

  /** CI caught it: a deferred wake wrote over the pending question, and the page hides "deferred", so the task said nothing. */
  it("a wake deferred behind a run leaves the sentence of a question the person owes", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } });
    const task = await createTask(ctx, companyId, { title: "Write", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    await ctx.services.interactions.ask(companyId, agent.id, task.id, null, {
      kind: "questions",
      title: "Which headline?",
      payload: { questions: [{ id: "q1", prompt: "Which headline?", options: [{ id: "a", label: "We are live" }, { id: "b", label: "Hello world" }] }] },
    } as never);
    const reason = async () => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason.code;
    expect(await reason()).toBe("question_pending");
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Mid-run" });
    expect((await wakesFor(agent.id)).map((w) => w.status)).toEqual(["claimed", "deferred"]);
    expect(await reason()).toBe("question_pending");
  });

  /**
   * Several things happening while a run is in flight must add up to one more run, not one each.
   *
   * A real company approved three hires within two seconds. The first wake started a run, the other two were
   * deferred behind it, and the task then ran three times in twenty-six seconds. Every run resumes the same
   * coding-tool session, so each one replayed the whole conversation — the cached input went 363k, 440k, 522k —
   * and the next wake came back `429 Too Many Requests`. One run would have done the same work for the first of
   * those three bills.
   */
  it("everything deferred behind a run comes back as one wake, not one each", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } });
    const task = await createTask(ctx, companyId, { title: "Write", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick(); // the assignment wake becomes a running (fake, sleeping) run
    for (const body of ["First", "Second", "Third"]) {
      await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body });
    }
    expect((await wakesFor(agent.id)).filter((w) => w.status === "deferred")).toHaveLength(3);

    ctx.fakeAdapter.releaseAll();
    await ctx.runtime.drain();

    const after = await wakesFor(agent.id);
    const pending = after.filter((w) => w.status === "pending");
    const folded = after.filter((w) => w.status === "coalesced");
    expect(pending).toHaveLength(1);
    expect(folded).toHaveLength(2);
    expect(folded.every((w) => w.coalescedIntoId === pending[0]?.id)).toBe(true);
    // The oldest survives, so nothing that was waiting loses its place.
    expect(pending[0]?.reason).toBe("commented");
    expect(pending[0]?.coalescedCount).toBe(2);
    // Every comment that waited is still named, so the run's prompt can show all three.
    expect((pending[0]?.payload as { commentIds?: string[] }).commentIds).toHaveLength(3);
  });

  it("a mention of a non-assignee is recorded and refused; a comment by the agent itself wakes nobody", async () => {
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const editor = await hireAgent(ctx, companyId, { name: "Editor", title: "Editor" });
    const task = await createTask(ctx, companyId, { title: "Write", assignee: { kind: "agent", id: writer.id }, status: "todo" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Hey @editor take a look" });
    const editorWakes = await wakesFor(editor.id);
    expect(editorWakes).toHaveLength(1);
    expect(editorWakes[0]).toMatchObject({ reason: "mentioned", status: "refused", refusedCode: "mention_only" });
    const before = (await wakesFor(writer.id)).length;
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Working" }, { authorization: `Bearer ${writer.apiKey.token}` });
    expect((await wakesFor(writer.id)).length).toBe(before);
  });

  it("a refused receipt does not hold the cause's key: once the harness is set, reassigning the task wakes the agent", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "process", config: {} } }); // no command: not configured
    const task = await createTask(ctx, companyId, { title: "Write", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    let wakes = await wakesFor(agent.id);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({ status: "refused", refusedCode: "no_harness" });
    expect(wakes[0]?.idempotencyKey).toBe(`assigned:${agent.id}:${task.id}:${task.id}#refused:${wakes[0]?.id}`);
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}`, { harness: { kind: "fake", config: {} } })).status).toBe(200);
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { assignee: null });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { assignee: { kind: "agent", id: agent.id } });
    wakes = await wakesFor(agent.id);
    expect(wakes.map((w) => w.status)).toEqual(["refused", "pending"]);
    expect(wakes[1]?.idempotencyKey).toMatch(new RegExp(`^assigned:${agent.id}:${task.id}:${task.id}@`));
  });

  it("closing the last child wakes the parent's agent once; closing a blocker wakes the blocked task's agent", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Lead", title: "Lead" });
    const parent = await createTask(ctx, companyId, { title: "Parent", assignee: { kind: "agent", id: agent.id }, status: "in_progress" });
    const c1 = await createTask(ctx, companyId, { title: "C1", parentTaskId: parent.id });
    const c2 = await createTask(ctx, companyId, { title: "C2", parentTaskId: parent.id });
    const blocked = await createTask(ctx, companyId, { title: "Blocked", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    const blocker = await createTask(ctx, companyId, { title: "Blocker" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${blocker.id}/relations`, { relatedTaskId: blocked.id, kind: "blocks" });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${c1.id}`, { status: "done" });
    expect((await wakesFor(agent.id)).filter((w) => w.reason === "children_completed")).toHaveLength(0);
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${c2.id}`, { status: "done" });
    expect((await wakesFor(agent.id)).filter((w) => w.reason === "children_completed")).toHaveLength(1);
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${blocker.id}`, { status: "done" });
    expect((await wakesFor(agent.id)).filter((w) => w.reason === "dependency_cleared" && w.taskId === blocked.id)).toHaveLength(1);
  });

  /**
   * The speed check of 2026-11-02, F1. A reviewer reopened a child, the child finished again, and the parent got no
   * wake: the second finish had the same key as the first. The team stalled with open work and nothing queued.
   */
  it("a reopened child that finishes again wakes the parent and the blocked task again", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Lead", title: "Lead" });
    const parent = await createTask(ctx, companyId, { title: "Parent", assignee: { kind: "agent", id: agent.id }, status: "in_progress" });
    const child = await createTask(ctx, companyId, { title: "Child", parentTaskId: parent.id });
    const blocked = await createTask(ctx, companyId, { title: "Blocked", assignee: { kind: "agent", id: agent.id }, status: "todo" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${child.id}/relations`, { relatedTaskId: blocked.id, kind: "blocks" });
    const finish = () => ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${child.id}`, { status: "done" });
    const keys = async (reason: string, taskId: string) => (await wakesFor(agent.id)).filter((w) => w.reason === reason && w.taskId === taskId).map((w) => w.idempotencyKey);

    await finish();
    expect(await keys("children_completed", parent.id)).toHaveLength(1);
    expect(await keys("dependency_cleared", blocked.id)).toHaveLength(1);
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${child.id}`, { status: "in_progress" })).status).toBe(200);
    await finish();

    const parentKeys = await keys("children_completed", parent.id);
    const blockedKeys = await keys("dependency_cleared", blocked.id);
    expect(parentKeys).toHaveLength(2);
    expect(new Set(parentKeys).size).toBe(2);
    expect(blockedKeys).toHaveLength(2);
    expect(new Set(blockedKeys).size).toBe(2);
  });

  /**
   * The Video Production team of 2026-11-18. The Producer filed a topic list for the Researcher with no parent, then
   * closed its own plan task. The Researcher finished the list, and nothing woke the Producer. The team slept.
   */
  it("a task an agent filed for another agent wakes the filer when it closes, with no task bound", async () => {
    const lead = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const researcher = await hireAgent(ctx, companyId, { name: "Researcher", title: "Researcher" });
    const filed = await createTask(ctx, companyId, { title: "Topic list", assignee: { kind: "agent", id: researcher.id }, status: "todo" });
    const own = await createTask(ctx, companyId, { title: "Own note", assignee: { kind: "agent", id: lead.id }, status: "todo" });
    const request = await createTask(ctx, companyId, { title: "Producer wants to run a tool" });
    await ctx.db.update(tasks).set({ createdByKind: "agent", createdById: lead.id }).where(inArray(tasks.id, [filed.id, own.id, request.id]));

    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${filed.id}`, { status: "done" });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${own.id}`, { status: "done" });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${request.id}`, { status: "done" });

    const told = (await wakesFor(lead.id)).filter((w) => w.reason === "children_completed");
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ taskId: null, status: "pending" });
    expect(told[0]?.payload).toMatchObject({ filedTask: { id: filed.id, identifier: filed.identifier, title: "Topic list", status: "done" } });
  });

  /** 2026-11-21, MYORGA-658: two Reviewer runs judged draft 8 at once, one woken by the review task, one by the finished fix. */
  it("a filed task whose run handed the filer a new task wakes the filer through that task only", async () => {
    const reviewer = await hireAgent(ctx, companyId, { name: "Reviewer", title: "Reviewer" });
    const editor = await hireAgent(ctx, companyId, { name: "Editor", title: "Editor" });
    const fix = await createTask(ctx, companyId, { title: "Draft 8", assignee: { kind: "agent", id: editor.id }, status: "in_progress" });
    await ctx.db.update(tasks).set({ createdByKind: "agent", createdById: reviewer.id }).where(eq(tasks.id, fix.id));
    const run = await ctx.runtime.runs.create(null, { companyId, agentId: editor.id, taskId: fix.id, wakeId: null, invocationSource: "assigned", harness: "fake" });
    const review = await createTask(ctx, companyId, { title: "Review draft 8", assignee: { kind: "agent", id: reviewer.id }, status: "todo" });
    await ctx.db.update(tasks).set({ createdByKind: "agent", createdById: editor.id, createdByRunId: run.id }).where(eq(tasks.id, review.id));

    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${fix.id}`, { status: "done" });
    expect((await wakesFor(reviewer.id)).filter((w) => w.reason === "children_completed")).toHaveLength(0);
  });

  it("returns a delegated group once after setup closes, including simultaneous finishes", async () => {
    const lead = await hireAgent(ctx, companyId, { name: "Lead", title: "Lead" });
    const worker = await hireAgent(ctx, companyId, { name: "Author", title: "Author" });
    const parent = await createTask(ctx, companyId, { title: "Setup", assignee: { kind: "agent", id: lead.id }, status: "in_progress" });
    const children = [];
    for (const title of ["Inventory", "Forecast", "Reorder"]) {
      children.push(await createTask(ctx, companyId, { title, parentTaskId: parent.id, assignee: { kind: "agent", id: worker.id }, status: "todo" }));
    }
    await ctx.db.update(tasks).set({ createdByKind: "agent", createdById: lead.id }).where(eq(tasks.parentTaskId, parent.id));
    const finish = async (id: string) => {
      const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${id}`, { status: "done" });
      expect(res.status).toBe(200);
    };
    const replies = async () => (await wakesFor(lead.id)).filter(w => w.reason === "children_completed");
    await finish(parent.id);
    await finish(children[0]!.id);
    expect(await replies()).toHaveLength(0);
    await Promise.all(children.slice(1).map(child => finish(child.id)));
    const told = await replies();
    expect(told).toHaveLength(1);
    expect(told[0]?.payload).toMatchObject({ filedTasks: expect.arrayContaining(children.map(c => expect.objectContaining({ id: c.id }))) });
  });

  it("returns delegated work to the current parent owner without restarting its former owner", async () => {
    const [original, current, worker] = await Promise.all(["Planner", "Coordinator", "Analyst"].map(name =>
      hireAgent(ctx, companyId, { name, title: name })));
    const parent = await createTask(ctx, companyId, { title: "Reconcile inventory", assignee: { kind: "agent", id: original!.id }, status: "in_progress" });
    const child = await createTask(ctx, companyId, { title: "Count", parentTaskId: parent.id, assignee: { kind: "agent", id: worker!.id }, status: "todo" });
    await ctx.db.update(tasks).set({ createdByKind: "agent", createdById: original!.id }).where(eq(tasks.id, child.id));
    const route = `/api/v1/companies/${companyId}/tasks/`;
    expect((await ctx.request("PATCH", route + parent.id, { assignee: { kind: "agent", id: current!.id } })).status).toBe(200);
    expect((await ctx.request("PATCH", route + child.id, { status: "done" })).status).toBe(200);
    const returns = async (id: string) => (await wakesFor(id)).filter(w => w.reason === "children_completed").map(w => w.taskId);
    expect(await returns(current!.id)).toEqual([parent.id]);
    expect(await returns(original!.id)).toEqual([]);
  });

  it("a filed task under the filer's own open parent wakes the filer through the parent only", async () => {
    const lead = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const researcher = await hireAgent(ctx, companyId, { name: "Researcher", title: "Researcher" });
    const parent = await createTask(ctx, companyId, { title: "Parent", assignee: { kind: "agent", id: lead.id }, status: "in_progress" });
    const child = await createTask(ctx, companyId, { title: "Child", parentTaskId: parent.id, assignee: { kind: "agent", id: researcher.id }, status: "todo" });
    await ctx.db.update(tasks).set({ createdByKind: "agent", createdById: lead.id }).where(eq(tasks.id, child.id));
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${child.id}`, { status: "done" });
    const told = (await wakesFor(lead.id)).filter((w) => w.reason === "children_completed");
    expect(told.map((w) => w.taskId)).toEqual([parent.id]);
  });

  /**
   * 2026-11-30: a lead waited for the boss and booked a wake for the next day. The boss's answer, a comment and the
   * Wake button were each folded into that wake, so nothing ran until the next day.
   */
  describe("a wake the agent booked for a later time", () => {
    const tomorrow = () => new Date(Date.now() + 24 * 3600_000);
    async function waiting() {
      const agent = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer", harness: { kind: "fake", config: {} } });
      const task = await createTask(ctx, companyId, { title: "Write the plan", assignee: { kind: "agent", id: agent.id }, status: "in_progress" });
      await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id));
      const booked = await ctx.services.wakes.enqueue(null, { companyId, agentId: agent.id, taskId: task.id, reason: "scheduled", detail: "run-1", requestedBy: { kind: "agent", id: agent.id }, payload: { note: "Look again." }, notBefore: tomorrow() });
      if (booked.kind !== "enqueued") throw new Error(`the booked wake was ${booked.kind}`);
      return { agent, task, booked: booked.wake };
    }
    const reasonOf = async (taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}`)).json()).blockedReason;

    it("does not hold a person's comment: the comment's wake is due now, the booked wake is folded into it, and a run starts", async () => {
      const { agent, task, booked } = await waiting();
      await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "I approve it." });
      const wakes = await wakesFor(agent.id);
      const comment = wakes.find((w) => w.reason === "commented");
      expect(comment).toMatchObject({ status: "pending", notBefore: null });
      expect(wakes.find((w) => w.id === booked.id)).toMatchObject({ status: "coalesced", coalescedIntoId: comment?.id });
      // "Your update was folded into the next run" is not said: the comment has its own run.
      expect(await reasonOf(task.id)).toBeNull();
      expect(await ctx.runtime.tick()).toMatchObject({ admitted: 1 });
      const runsOfTask = await ctx.db.select().from(runs).where(eq(runs.taskId, task.id));
      expect(runsOfTask.map((r) => r.invocationSource)).toEqual(["commented"]);
    });

    it("does not hold the Wake button", async () => {
      const { agent, task, booked } = await waiting();
      const woken = await (await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/wakeup`, { reason: "manual", taskId: task.id })).json();
      expect(woken.wake).toMatchObject({ reason: "manual", status: "pending", notBefore: null });
      expect((await wakesFor(agent.id)).find((w) => w.id === booked.id)).toMatchObject({ status: "coalesced", coalescedIntoId: woken.wake.id });
      expect(await ctx.runtime.tick()).toMatchObject({ admitted: 1 });
    });

    it("does not hold the boss's answer or work another agent hands back", async () => {
      for (const reason of ["question_answered", "children_completed"] as const) {
        const { agent, task, booked } = await waiting();
        const outcome = await ctx.services.wakes.enqueue(null, { companyId, agentId: agent.id, taskId: task.id, reason, detail: "new", requestedBy: null });
        expect(outcome).toMatchObject({ kind: "enqueued", wake: { reason, status: "pending", notBefore: null } });
        expect((await wakesFor(agent.id)).find((w) => w.id === booked.id)?.status).toBe("coalesced");
      }
    });

    it("tells the run which booked wake it replaced, and the booked wake does not run at its time", async () => {
      const { agent, task, booked } = await waiting();
      await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Go on." });
      const [comment] = (await wakesFor(agent.id)).filter((w) => w.reason === "commented");
      expect(comment?.payload).toMatchObject({ bookedWakes: [{ at: booked.notBefore, note: "Look again." }] });
      await ctx.runtime.tick();
      await ctx.runtime.drain();
      // The run of the comment ended, and the server's own nudge to carry on is not what this test reads.
      await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.reason, "continuation"));
      expect(await ctx.runtime.tick(new Date(Date.now() + 25 * 3600_000))).toMatchObject({ admitted: 0 });
    });

    it("a second update folds into the first one's wake, and a booked wake beside a wake that is due is folded too", async () => {
      const { agent, task } = await waiting();
      await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "First" });
      // The run of the first comment has not started. The agent's earlier run books one more wake.
      const again = await ctx.services.wakes.enqueue(null, { companyId, agentId: agent.id, taskId: task.id, reason: "scheduled", detail: "run-2", requestedBy: { kind: "agent", id: agent.id }, notBefore: tomorrow() });
      expect(again.kind).toBe("enqueued");
      await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Second" });
      const wakes = await wakesFor(agent.id);
      const pending = wakes.filter((w) => w.status === "pending");
      expect(pending.map((w) => [w.reason, w.notBefore])).toEqual([["commented", null]]);
      expect(wakes.filter((w) => w.status === "coalesced").every((w) => w.coalescedIntoId === pending[0]?.id)).toBe(true);
      expect((await reasonOf(task.id)).code).toBe("coalesced");
    });

    it("still takes a second booked wake beside the first, and a booked wake that is due takes an update as any pending wake does", async () => {
      const { agent, task } = await waiting();
      const second = await ctx.services.wakes.enqueue(null, { companyId, agentId: agent.id, taskId: task.id, reason: "scheduled", detail: "run-1", requestedBy: { kind: "agent", id: agent.id }, notBefore: new Date(Date.now() - 1) });
      expect(second.kind).toBe("enqueued");
      await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Now" });
      const wakes = await wakesFor(agent.id);
      const due = wakes.find((w) => w.reason === "scheduled" && w.status === "pending");
      expect(due?.id).toBe(second.kind === "enqueued" ? second.wake.id : null);
      expect(wakes.filter((w) => w.status === "coalesced").map((w) => [w.reason, w.coalescedIntoId]).sort()).toEqual([["commented", due?.id], ["scheduled", due?.id]]);
    });
  });

  it("a duplicate event for the same finish makes one wake", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Lead", title: "Lead" });
    const parent = await createTask(ctx, companyId, { title: "Parent", assignee: { kind: "agent", id: agent.id }, status: "in_progress" });
    const child = await createTask(ctx, companyId, { title: "Child", parentTaskId: parent.id });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${child.id}`, { status: "done" });
    const [first] = (await wakesFor(agent.id)).filter((w) => w.reason === "children_completed");
    const detail = first?.idempotencyKey.split(":").slice(3).join(":") ?? "";
    expect(detail.startsWith(child.id)).toBe(true);
    const again = await ctx.services.wakes.enqueue(null, { companyId, agentId: agent.id, taskId: parent.id, reason: "children_completed", detail, requestedBy: null, payload: { childTaskId: child.id } });
    expect(again.kind).not.toBe("enqueued");
    expect((await wakesFor(agent.id)).filter((w) => w.reason === "children_completed")).toHaveLength(1);
  });
});

