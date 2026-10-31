import { eq } from "drizzle-orm";
import { agentWakeupRequests, runs } from "@hindsight-os/db";
import { createBusinessFunction, createCompany, createTask, createTeam, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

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
    expect(wakes[0]?.idempotencyKey).toBe(`assigned:${agent.id}:${task.id}:${task.id}`);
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
    expect(wakes[1]?.idempotencyKey).toBe(`assigned:${agent.id}:${task.id}:${task.id}`);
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
});

/**
 * A closed task drops every wake on it except `task_closed_by_other`. So when that wake folds into an earlier one,
 * the survivor takes its reason. Otherwise admission drops the survivor and the filer never sends its cards on.
 */
describe("a closed-task wake that folds into an earlier wake", () => {
  /** The Writer's task, with an open card linked to it, so closing the task wakes the Writer. */
  async function aWriterWithACard() {
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", harness: { kind: "fake", config: {} } });
    const teamId = (await createTeam(ctx, companyId)).id;
    const fn = await createBusinessFunction(ctx, companyId, { teamId, name: "Battlecards", slug: "battlecards", traits: { reviewableOutput: true }, deliverableTypes: [{ key: "battlecard", label: "Battlecard", fields: [] }] });
    const task = await createTask(ctx, companyId, { title: "Write the cards", assignee: { kind: "agent", id: writer.id }, status: "todo" });
    const base = `/api/v1/companies/${companyId}`;
    const card = await (await ctx.request("POST", `${base}/cases`, { title: "Mem0 battlecard", businessFunctionId: fn.id, deliverableTypeId: fn.deliverableTypes[0]!.id })).json();
    await ctx.request("PUT", `${base}/cases/${card.id}/tasks`, { taskId: task.id, role: "output" });
    const close = () => ctx.request("PATCH", `${base}/tasks/${task.id}`, { status: "done" });
    return { writer, task, card, close };
  }

  it("a pending wake on the task takes the reason and the list, and admission lets it run", async () => {
    const { writer, task, card, close } = await aWriterWithACard();
    // The assignment wake is pending, so the closed-task wake folds into it.
    expect((await close()).status).toBe(200);
    const pending = (await wakesFor(writer.id)).filter((w) => w.status === "pending");
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ reason: "task_closed_by_other", taskId: task.id, coalescedCount: 1 });
    expect(pending[0]?.payload).toMatchObject({ openDeliverables: [{ identifier: card.identifier, title: card.title }] });

    await ctx.runtime.tick();
    const started = await ctx.db.select().from(runs).where(eq(runs.agentId, writer.id));
    expect(started.map((r) => r.invocationSource)).toEqual(["task_closed_by_other"]);
  });

  it("a paused Writer keeps the closed-task wake, and the done task gets no sentence", async () => {
    const { writer, task, close } = await aWriterWithACard();
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${writer.id}/pause`, {});
    // The assignment wake is gone with the pause. The close must still leave a wake for the Writer.
    expect((await close()).status).toBe(200);
    const kept = (await wakesFor(writer.id)).filter((w) => w.reason === "task_closed_by_other" && w.status !== "coalesced");
    expect(kept).toHaveLength(1);
    expect(kept[0]?.status).toBe("pending");
    await ctx.runtime.tick();
    const after = (await wakesFor(writer.id)).filter((w) => w.reason === "task_closed_by_other" && w.status !== "coalesced");
    expect(after[0]?.status).toBe("pending");
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(detail.status).toBe("done");
    expect(detail.blockedReason).toBeNull();
  });

  it("a wake deferred behind a run comes back with the reason when the run ends", async () => {
    const { writer, task, close } = await aWriterWithACard();
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick(); // the assignment wake becomes a running (fake, sleeping) run
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "One more thing" });
    expect((await close()).status).toBe(200);
    expect((await wakesFor(writer.id)).filter((w) => w.status === "deferred").map((w) => w.reason)).toEqual(["commented", "task_closed_by_other"]);

    ctx.fakeAdapter.releaseAll();
    await ctx.runtime.drain();
    const pending = (await wakesFor(writer.id)).filter((w) => w.status === "pending");
    expect(pending.map((w) => w.reason)).toEqual(["task_closed_by_other"]);
    await ctx.runtime.tick();
    const runsOf = await ctx.db.select().from(runs).where(eq(runs.agentId, writer.id));
    expect(runsOf.map((r) => r.invocationSource).sort()).toEqual(["assigned", "task_closed_by_other"]);
  });
});
