import { asc, eq } from "drizzle-orm";
import { agents as agentsTable, businessFunctions, taskActivity, tasks as tasksTable } from "@hindsight-os/db";
import { MeasureDefine } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunction, createCompany, createProject, createTask, createTeam, hireAgent, startRun, UNKNOWN_ID, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string; // task key ACME
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}/tasks`;

async function post(body: Record<string, unknown>, company = companyId) {
  const res = await ctx.request("POST", `/api/v1/companies/${company}/tasks`, body);
  return { res, body: await res.json() };
}

async function patch(id: string, body: Record<string, unknown>) {
  const res = await ctx.request("PATCH", `${base()}/${id}`, body);
  return { res, body: await res.json() };
}

/** Activity rows for a task, oldest first, as [kind, data] pairs. */
async function activity(taskId: string) {
  const rows = await ctx.db.select().from(taskActivity).where(eq(taskActivity.taskId, taskId)).orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));
  return rows.map((row) => [row.kind, row.data]);
}

const identifiers = (body: { items: { identifier: string }[] }) => body.items.map((t) => t.identifier);

describe("POST .../tasks", () => {
  it("allocates ACME-1 from the company counter, applies defaults (todo), records the creator, and writes a created row", async () => {
    const { res, body } = await post({ title: "Write the script" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      companyId,
      projectId: null,
      identifier: "ACME-1",
      title: "Write the script",
      description: "",
      status: "todo",
      priority: 0,
      assignee: null,
      parentTaskId: null,
      dueDate: null,
      createdBy: { kind: "user", id: ctx.operator.id },
      completedAt: null,
    });
    expect((await post({ title: "Second" })).body.identifier).toBe("ACME-2");
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}`)).json()).nextTaskNumber).toBe(3);
    expect(await activity(body.id)).toEqual([["created", { identifier: "ACME-1", status: "todo", priority: 0, assignee: null, projectId: null }]]);
  });

  it("allocates from the project counter, independent of the company counter", async () => {
    const ops = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    expect((await post({ title: "a", projectId: ops.id })).body.identifier).toBe("OPS-1");
    expect((await post({ title: "b", projectId: ops.id })).body.identifier).toBe("OPS-2");
    expect((await post({ title: "c" })).body.identifier).toBe("ACME-1");
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/projects/${ops.id}`)).json()).nextTaskNumber).toBe(3);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}`)).json()).nextTaskNumber).toBe(2);
  });

  it("allocates unique sequential identifiers under concurrent creates", async () => {
    const ops = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    // Warm the connection pool so the writes start together instead of the later ones paying a connect.
    await Promise.all(Array.from({ length: 4 }, () => ctx.request("GET", base())));
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => post({ title: `t${i}`, projectId: ops.id })));
    expect(results.map((r) => r.res.status)).toEqual(Array(8).fill(201));
    const numbers = results.map((r) => Number(r.body.identifier.replace("OPS-", ""))).sort((a, b) => a - b);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/projects/${ops.id}`)).json()).nextTaskNumber).toBe(9);
  });

  it("accepts status, priority, assignee, parent, and due date, and sets completed_at when created done", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const parent = await createTask(ctx, companyId, { title: "Parent" });
    const { res, body } = await post({
      title: "Child",
      status: "done",
      priority: 1,
      assignee: { kind: "agent", id: agent.id },
      parentTaskId: parent.id,
      dueDate: "2026-11-01",
    });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ status: "done", priority: 1, assignee: { kind: "agent", id: agent.id }, parentTaskId: parent.id, dueDate: "2026-11-01" });
    expect(typeof body.completedAt).toBe("string");
  });

  it("404s for an unknown company, project, parent, or assignee, 400s on bad input, and burns no identifier", async () => {
    expect((await post({ title: "x" }, UNKNOWN_ID)).res.status).toBe(404);
    const project = await post({ title: "x", projectId: UNKNOWN_ID });
    expect(project.res.status).toBe(404);
    expect(project.body.error.details.field).toBe("projectId");
    expect((await post({ title: "x", parentTaskId: UNKNOWN_ID })).body.error.details.field).toBe("parentTaskId");
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await hireAgent(ctx, other.id, { name: "Foreign", title: "T" });
    const assignee = await post({ title: "x", assignee: { kind: "agent", id: foreign.id } });
    expect(assignee.res.status).toBe(404);
    expect(assignee.body.error.details.field).toBe("assignee");
    const foreignParent = await createTask(ctx, other.id, { title: "Foreign parent" });
    expect((await post({ title: "x", parentTaskId: foreignParent.id })).res.status).toBe(404);
    const foreignProject = await createProject(ctx, other.id, { key: "OPS", name: "Foreign ops" });
    expect((await post({ title: "x", projectId: foreignProject.id })).res.status).toBe(404);
    expect((await post({ title: "", priority: 9 })).res.status).toBe(400);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}`)).json()).nextTaskNumber).toBe(1);
  });
});

describe("GET .../tasks/{id} and .../tasks/by-identifier/{identifier}", () => {
  it("returns the detail with parent, children, and relations, by id and by identifier", async () => {
    const parent = await createTask(ctx, companyId, { title: "Parent" });
    const child1 = await createTask(ctx, companyId, { title: "Child 1", parentTaskId: parent.id });
    const child2 = await createTask(ctx, companyId, { title: "Child 2", parentTaskId: parent.id });
    const res = await ctx.request("GET", `${base()}/${parent.id}`);
    expect(res.status).toBe(200);
    const detail = await res.json();
    expect(detail).toMatchObject({ ...parent, parent: null, relations: [] });
    expect(detail.children.map((t: { identifier: string }) => t.identifier)).toEqual([child1.identifier, child2.identifier]);
    const childDetail = await (await ctx.request("GET", `${base()}/by-identifier/${child1.identifier}`)).json();
    expect(childDetail.parent).toEqual({ id: parent.id, identifier: "ACME-1", title: "Parent", status: "todo", priority: 0, assignee: null, blockedReason: null });
    expect(childDetail.children).toEqual([]);
  });

  it("gives each child the open tasks it waits for", async () => {
    const parent = await createTask(ctx, companyId, { title: "Parent" });
    const first = await createTask(ctx, companyId, { title: "First", parentTaskId: parent.id });
    const second = await createTask(ctx, companyId, { title: "Second", parentTaskId: parent.id });
    const finished = await createTask(ctx, companyId, { title: "Finished", status: "done" });
    await ctx.request("POST", `${base()}/${first.id}/relations`, { relatedTaskId: second.id, kind: "blocks" });
    await ctx.request("POST", `${base()}/${finished.id}/relations`, { relatedTaskId: first.id, kind: "blocks" });
    const detail = await (await ctx.request("GET", `${base()}/${parent.id}`)).json();
    expect(detail.children.map((t: { identifier: string; waitsFor: string[] }) => [t.identifier, t.waitsFor])).toEqual([
      [first.identifier, []],
      [second.identifier, [first.id]],
    ]);
  });

  it("404s across companies and for unknown ids or identifiers, and 400s on a malformed id", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/tasks/${task.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/tasks/by-identifier/ACME-1`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/by-identifier/ACME-99`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/nope`)).status).toBe(400);
  });
});

describe("GET .../tasks", () => {
  it("filters by repeated status, assignee, project, parent, and q", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const ops = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    await createTask(ctx, companyId, { title: "Thumbnail", status: "todo", assignee: { kind: "agent", id: agent.id }, projectId: ops.id }); // OPS-1
    const script = await createTask(ctx, companyId, { title: "Script", status: "in_progress", assignee: { kind: "user", id: ctx.operator.id } }); // ACME-1
    await createTask(ctx, companyId, { title: "Review", status: "done", parentTaskId: script.id }); // ACME-2
    const ids = async (qs: string) => identifiers(await (await ctx.request("GET", `${base()}${qs}`)).json());
    expect(await ids("")).toEqual(["ACME-2", "ACME-1", "OPS-1"]);
    expect(await ids("?status=todo&status=in_progress")).toEqual(["ACME-1", "OPS-1"]);
    expect(await ids(`?assignee=agent:${agent.id}`)).toEqual(["OPS-1"]);
    expect(await ids(`?assignee=user:${ctx.operator.id}`)).toEqual(["ACME-1"]);
    expect(await ids(`?projectId=${ops.id}`)).toEqual(["OPS-1"]);
    expect(await ids(`?parentTaskId=${script.id}`)).toEqual(["ACME-2"]);
    expect(await ids("?q=scr")).toEqual(["ACME-1"]);
    expect(await ids("?q=acme-")).toEqual(["ACME-2", "ACME-1"]);
    expect(await ids("?q=100%25")).toEqual([]);
    expect((await ctx.request("GET", `${base()}?status=nope`)).status).toBe(400);
    expect((await ctx.request("GET", `${base()}?assignee=${agent.id}`)).status).toBe(400);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/tasks`)).status).toBe(404);
  });

  it("paginates newest first with an opaque cursor and rejects a malformed one", async () => {
    for (let i = 1; i <= 5; i++) await createTask(ctx, companyId, { title: `t${i}` });
    const first = await (await ctx.request("GET", `${base()}?limit=2`)).json();
    expect(identifiers(first)).toEqual(["ACME-5", "ACME-4"]);
    expect(typeof first.nextCursor).toBe("string");
    const second = await (await ctx.request("GET", `${base()}?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`)).json();
    expect(identifiers(second)).toEqual(["ACME-3", "ACME-2"]);
    const third = await (await ctx.request("GET", `${base()}?limit=2&cursor=${encodeURIComponent(second.nextCursor)}`)).json();
    expect(identifiers(third)).toEqual(["ACME-1"]);
    expect(third.nextCursor).toBeNull();
    const bad = await ctx.request("GET", `${base()}?cursor=garbage`);
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.details.fields[0].path).toBe("cursor");
    expect((await ctx.request("GET", `${base()}?limit=0`)).status).toBe(400);
  });
});

describe("PATCH .../tasks/{id}", () => {
  it("changes status with a status_changed row and sets or clears completed_at", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    const done = await patch(task.id, { status: "done" });
    expect(done.res.status).toBe(200);
    expect(done.body.status).toBe("done");
    expect(typeof done.body.completedAt).toBe("string");
    const reopened = await patch(task.id, { status: "in_review" });
    expect(reopened.body.completedAt).toBeNull();
    expect((await patch(task.id, { status: "in_review" })).res.status).toBe(200);
    expect((await activity(task.id)).slice(1)).toEqual([
      ["status_changed", { before: "todo", after: "done" }],
      ["status_changed", { before: "done", after: "in_review" }],
    ]);
  });

  it("records priority and assignee changes and nothing for title, description, or due date", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "t" });
    const { res, body } = await patch(task.id, { title: "T2", description: "d", dueDate: "2026-11-05", priority: 2, assignee: { kind: "agent", id: agent.id } });
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ title: "T2", description: "d", dueDate: "2026-11-05", priority: 2, assignee: { kind: "agent", id: agent.id } });
    const cleared = await patch(task.id, { assignee: null });
    expect(cleared.body).toMatchObject({ assignee: null });
    expect((await activity(task.id)).slice(1)).toEqual([
      ["priority_changed", { before: 0, after: 2 }],
      ["assigned", { before: null, after: { kind: "agent", id: agent.id } }],
      ["assigned", { before: { kind: "agent", id: agent.id }, after: null }],
    ]);
  });

  it("moves a task between projects keeping its identifier and records project_changed", async () => {
    const ops = await createProject(ctx, companyId, { key: "OPS", name: "Operations" });
    const vid = await createProject(ctx, companyId, { key: "VID", name: "Videos" });
    const task = await createTask(ctx, companyId, { title: "t", projectId: ops.id });
    expect(task.identifier).toBe("OPS-1");
    const moved = await patch(task.id, { projectId: vid.id });
    expect(moved.body).toMatchObject({ identifier: "OPS-1", projectId: vid.id });
    expect((await createTask(ctx, companyId, { title: "n", projectId: vid.id })).identifier).toBe("VID-1");
    const unprojected = await patch(task.id, { projectId: null });
    expect(unprojected.body).toMatchObject({ identifier: "OPS-1", projectId: null });
    expect((await patch(task.id, { projectId: UNKNOWN_ID })).res.status).toBe(404);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreignProject = await createProject(ctx, other.id, { key: "FOR", name: "Foreign" });
    expect((await patch(task.id, { projectId: foreignProject.id })).res.status).toBe(404);
    expect((await activity(task.id)).slice(1)).toEqual([
      ["project_changed", { before: ops.id, after: vid.id }],
      ["project_changed", { before: vid.id, after: null }],
    ]);
  });

  it("re-parents with parent_changed and rejects self, cycles, and a parent from another company", async () => {
    const a = await createTask(ctx, companyId, { title: "a" });
    const b = await createTask(ctx, companyId, { title: "b", parentTaskId: a.id });
    const c = await createTask(ctx, companyId, { title: "c", parentTaskId: b.id });
    expect((await patch(a.id, { parentTaskId: a.id })).res.status).toBe(409);
    const cycle = await patch(a.id, { parentTaskId: c.id });
    expect(cycle.res.status).toBe(409);
    expect(cycle.body.error.message).toMatch(/ancestor/);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await createTask(ctx, other.id, { title: "f" });
    expect((await patch(a.id, { parentTaskId: foreign.id })).res.status).toBe(404);
    const moved = await patch(c.id, { parentTaskId: a.id });
    expect(moved.body.parentTaskId).toBe(a.id);
    expect((await activity(c.id)).slice(1)).toEqual([["parent_changed", { before: b.id, after: a.id }]]);
    const detail = await (await ctx.request("GET", `${base()}/${a.id}`)).json();
    expect(detail.children.map((t: { identifier: string }) => t.identifier)).toEqual([b.identifier, c.identifier]);
  });

  it("skips the write when nothing changes: updated_at stays put and no activity is recorded", async () => {
    const task = await createTask(ctx, companyId, { title: "t", description: "d", dueDate: "2026-11-05" });
    const { res, body } = await patch(task.id, {
      title: "t",
      description: "d",
      dueDate: "2026-11-05",
      status: "todo",
      priority: 0,
      assignee: null,
      projectId: null,
      parentTaskId: null,
    });
    expect(res.status).toBe(200);
    expect(body).toEqual(task);
    expect(await activity(task.id)).toHaveLength(1);
  });

  it("rejects an empty patch, the identifier, an unknown task, and a task of another company", async () => {
    const task = await createTask(ctx, companyId, { title: "t" });
    expect((await patch(task.id, {})).res.status).toBe(400);
    expect((await patch(task.id, { identifier: "ACME-9" })).res.status).toBe(400);
    expect((await patch(UNKNOWN_ID, { title: "x" })).res.status).toBe(404);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("PATCH", `/api/v1/companies/${other.id}/tasks/${task.id}`, { title: "x" })).status).toBe(404);
  });
});

/**
 * A chat is held as a task because everything here is, and it is created in_review because the work is with a
 * person. The board then showed every conversation as a card in the IN REVIEW lane, for the life of the company.
 */
describe("the task list", () => {
  it("leaves a conversation off the board and keeps every other task", async () => {
    const company = (await createCompany(ctx, { name: "Board Scope", slug: "board-scope" })) as { id: string };
    await ctx.request("PATCH", "/api/v1/instance/settings/experimental", { enableAgentChat: true });
    const agent = (await hireAgent(ctx, company.id, { role: "general", name: "Ada Vance" })) as { slug: string };
    const chat = await (await ctx.request("POST", `/api/v1/companies/${company.id}/chats/${agent.slug}`)).json();
    const work = await (await ctx.request("POST", `/api/v1/companies/${company.id}/tasks`, { title: "Real work" })).json();

    const listed = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()).items as { id: string }[];
    expect(listed.map((t) => t.id)).toContain(work.id);
    expect(listed.map((t) => t.id)).not.toContain(chat.id);
    // It is still a task, and still readable on its own page.
    expect((await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${chat.id}`)).status).toBe(200);
  });
});
/**
 * The blocked sentence is written when admission refuses a task, and a blocked task is not actionable, so nothing
 * runs admission on it again and the sentence never changes. On a live company a task read "Waiting on STRK-3"
 * for thirty-eight minutes while STRK-3 had been done for half an hour and it was really waiting on SWTT-5.
 */
/**
 * The whole chain a task is waiting on, not only the first hop.
 *
 * A blocked task said "Blocked by SMFLOR-5" and stopped there. SMFLOR-5 was itself blocked, and so was the one
 * behind it, so finding the task anybody was actually working on meant opening three pages. On a live company I
 * worked it out with recursive SQL four times in one morning, which the Boss cannot do.
 */
describe("the chain a blocked task is waiting on", () => {
  it("walks both edges a dependency travels, deepest last, and marks which steps are themselves stopped", async () => {
    const c = (await createCompany(ctx, { name: "Ladder Deep", slug: "ladder-deep" })) as { id: string };
    const agent = (await hireAgent(ctx, c.id, { role: "researcher", name: "Cartographer" })) as { id: string };
    const working = await createTask(ctx, c.id, { title: "The one being worked on", assignee: { kind: "agent", id: agent.id } });
    const middle = await createTask(ctx, c.id, { title: "The middle rung", assignee: { kind: "agent", id: agent.id } });
    const waiting = await createTask(ctx, c.id, { title: "The one that waits", assignee: { kind: "agent", id: agent.id } });
    const finished = await createTask(ctx, c.id, { title: "Already done" });

    // The near edge is a relation somebody drew; the far one is the identifier an agent wrote when it stopped.
    await ctx.request("POST", `/api/v1/companies/${c.id}/tasks/${middle.id}/relations`, { relatedTaskId: waiting.id, kind: "blocks" });
    await ctx.request("POST", `/api/v1/companies/${c.id}/tasks/${finished.id}/relations`, { relatedTaskId: waiting.id, kind: "blocks" });
    await ctx.request("PATCH", `/api/v1/companies/${c.id}/tasks/${finished.id}`, { status: "done" });
    await ctx.services.blockers.block(null, { companyId: c.id, taskId: middle.id, cause: "dependency", params: { agent: "Cartographer", blocker: working.identifier } });
    await ctx.services.blockers.block(null, { companyId: c.id, taskId: waiting.id, cause: "dependency", params: { agent: "Cartographer", blocker: middle.identifier } });

    const detail = await (await ctx.request("GET", `/api/v1/companies/${c.id}/tasks/${waiting.id}`)).json();
    expect(detail.blockingChain.map((s: { identifier: string; depth: number; blocked: boolean }) => [s.identifier, s.depth, s.blocked])).toEqual([
      [middle.identifier, 1, true],
      // The last one is not blocked itself, so it is the only task anybody can do anything about.
      [working.identifier, 2, false],
    ]);
    // A blocker that already closed is not in anybody's way.
    expect(detail.blockingChain.map((s: { identifier: string }) => s.identifier)).not.toContain(finished.identifier);
  });

  it("is empty for a task that is not blocked, and for one blocked by nothing open", async () => {
    const c = (await createCompany(ctx, { name: "No Ladder", slug: "no-ladder" })) as { id: string };
    const agent = (await hireAgent(ctx, c.id, { role: "researcher", name: "Reader" })) as { id: string };
    const open = await createTask(ctx, c.id, { title: "Nothing in the way", assignee: { kind: "agent", id: agent.id } });
    expect((await (await ctx.request("GET", `/api/v1/companies/${c.id}/tasks/${open.id}`)).json()).blockingChain).toEqual([]);

    // Stopped on a person, not on work: there is no chain to draw, and the sentence already says who.
    await ctx.services.blockers.block(null, { companyId: c.id, taskId: open.id, cause: "question_pending", params: { agent: "Reader" } });
    expect((await (await ctx.request("GET", `/api/v1/companies/${c.id}/tasks/${open.id}`)).json()).blockingChain).toEqual([]);
  });
});

describe("a task blocked by more than one task", () => {
  it("names the blockers that are still open when one of them closes", async () => {
    const c = (await createCompany(ctx, { name: "Two Blockers", slug: "two-blockers" })) as { id: string };
    const agent = (await hireAgent(ctx, c.id, { role: "researcher", name: "Key Designer" })) as { id: string };
    const first = await createTask(ctx, c.id, { title: "The first blocker" });
    const second = await createTask(ctx, c.id, { title: "The second blocker" });
    const waiting = await createTask(ctx, c.id, { title: "The one that waits", assignee: { kind: "agent", id: agent.id } });
    for (const blocker of [first, second]) {
      await ctx.request("POST", `/api/v1/companies/${c.id}/tasks/${blocker.id}/relations`, { relatedTaskId: waiting.id, kind: "blocks" });
    }
    await ctx.services.blockers.block(null, { companyId: c.id, taskId: waiting.id, cause: "dependency", params: { agent: "Key Designer", blocker: `${first.identifier}, ${second.identifier}` } });

    await ctx.request("PATCH", `/api/v1/companies/${c.id}/tasks/${first.id}`, { status: "done" });
    const after = await (await ctx.request("GET", `/api/v1/companies/${c.id}/tasks/${waiting.id}`)).json();
    expect(after.blockedReason).toMatchObject({ code: "dependency", params: { blocker: second.identifier } });
  });
});
/**
 * An agent wrote a task for the Boss, assigned it to him, and blocked its own work behind it. The Boss answered
 * on that task. Nobody was woken, because the assignee is a person, so four tasks stayed blocked with nothing
 * running until somebody noticed.
 */
describe("a comment on a task that belongs to a person", () => {
  it("wakes the agent that wrote the task", async () => {
    const c = (await createCompany(ctx, { name: "Answer Reaches", slug: "answer-reaches" })) as { id: string };
    const agent = (await hireAgent(ctx, c.id, { role: "general", name: "Print Production" })) as { id: string; apiKey: { token: string } };
    const run = await startRun(ctx, c.id, agent.id, null);
    const asked = await (await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Print and fold the proof", description: "A person has to do this one.", parentTaskId: null }, boundAgent(agent.apiKey.token, run.id))).json();
    await ctx.request("PATCH", `/api/v1/companies/${c.id}/tasks/${asked.id}`, { assignee: null });

    const before = (await wakesFor(ctx, c.id, agent.id)).length;
    await ctx.request("POST", `/api/v1/companies/${c.id}/tasks/${asked.id}/comments`, { body: "I cannot print it tonight. Publish as a release candidate." });
    expect((await wakesFor(ctx, c.id, agent.id)).length).toBeGreaterThan(before);
  });
});



/**
 * Recommendation 2: a task says who asked for it and through whom. The server walks the creating run back to the
 * task that run worked on, and stops at a person, a routine or a catalog entry.
 */
describe("the origin of a task", () => {
  const detailOf = async (id: string) => (await ctx.request("GET", `${base()}/${id}`)).json();

  it("names the operator for a task the operator files", async () => {
    const task = await createTask(ctx, companyId, { title: "Filed by hand" });
    expect((await detailOf(task.id)).origin).toEqual({ kind: "person", by: { kind: "user", id: ctx.operator.id }, via: [], run: null });
  });

  it("names the operator and the agent for a task the agent creates while it works on the operator's task", async () => {
    const producer = (await hireAgent(ctx, companyId, { role: "general", name: "Producer" })) as { id: string; apiKey: { token: string } };
    const asked = await createTask(ctx, companyId, { title: "Plan the week", assignee: { kind: "agent", id: producer.id } });
    const run = await startRun(ctx, companyId, producer.id, asked.id);
    const child = await (await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Draft Monday", parentTaskId: asked.id }, boundAgent(producer.apiKey.token, run.id))).json();
    expect((await detailOf(child.id)).origin).toEqual({ kind: "person", by: { kind: "user", id: ctx.operator.id }, via: [{ kind: "agent", id: producer.id }], run: run.id });
  });

  it("names every agent in order when one agent delegates to a second", async () => {
    const producer = (await hireAgent(ctx, companyId, { role: "general", name: "Producer" })) as { id: string; apiKey: { token: string } };
    const writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const asked = await createTask(ctx, companyId, { title: "Plan the week", assignee: { kind: "agent", id: producer.id } });
    const first = await startRun(ctx, companyId, producer.id, asked.id);
    const middle = await (await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Write Monday", assignee: { kind: "agent", id: writer.id } }, boundAgent(producer.apiKey.token, first.id))).json();
    const second = await startRun(ctx, companyId, writer.id, middle.id);
    const last = await (await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Check the facts" }, boundAgent(writer.apiKey.token, second.id))).json();
    expect((await detailOf(last.id)).origin).toEqual({
      kind: "person",
      by: { kind: "user", id: ctx.operator.id },
      via: [
        { kind: "agent", id: producer.id },
        { kind: "agent", id: writer.id },
      ],
      run: second.id,
    });
  });

  it("names the routine and its run for a task a routine made, and for a task the agent made from it", async () => {
    const producer = (await hireAgent(ctx, companyId, { role: "general", name: "Producer" })) as { id: string; apiKey: { token: string } };
    const routine = await (await ctx.request("POST", `/api/v1/companies/${companyId}/routines`, { name: "Daily start", taskTitle: "Start the day", agentId: producer.id })).json();
    const { run: fired } = await (await ctx.request("POST", `/api/v1/companies/${companyId}/routines/${routine.id}/run`)).json();
    expect((await detailOf(fired.taskId)).origin).toEqual({ kind: "routine", routine: { id: routine.id, name: "Daily start" }, run: fired.id, via: [] });

    const run = await startRun(ctx, companyId, producer.id, fired.taskId);
    const child = await (await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Read the inbox" }, boundAgent(producer.apiKey.token, run.id))).json();
    expect((await detailOf(child.id)).origin).toEqual({ kind: "routine", routine: { id: routine.id, name: "Daily start" }, run: fired.id, via: [{ kind: "agent", id: producer.id }] });
  });

  it("follows the parent for a child an agent creates in a check-in that works on no task", async () => {
    const producer = (await hireAgent(ctx, companyId, { role: "general", name: "Producer" })) as { id: string; apiKey: { token: string } };
    const asked = await createTask(ctx, companyId, { title: "Plan the week", assignee: { kind: "agent", id: producer.id } });
    const checkIn = await startRun(ctx, companyId, producer.id, null);
    const child = await (await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Draft Monday", parentTaskId: asked.id }, boundAgent(producer.apiKey.token, checkIn.id))).json();
    expect((await detailOf(child.id)).origin).toEqual({ kind: "person", by: { kind: "user", id: ctx.operator.id }, via: [{ kind: "agent", id: producer.id }], run: checkIn.id });
  });

  it("has no origin for a task an agent creates outside any task", async () => {
    const producer = (await hireAgent(ctx, companyId, { role: "general", name: "Producer" })) as { id: string; apiKey: { token: string } };
    const run = await startRun(ctx, companyId, producer.id, null);
    const task = await (await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "On my own" }, boundAgent(producer.apiKey.token, run.id))).json();
    const detail = await detailOf(task.id);
    expect(detail.origin).toBeNull();
    expect(detail.createdByRunId).toBe(run.id);
  });
});

/** Part 3, Task 3.1: a task holds the function, the type and the field values a case held. */
describe("a task that holds its type and fields", () => {
  let functionId: string;
  let cardTypeId: string;
  let otherFunctionId: string;
  beforeEach(async () => {
    const teamId = (await createTeam(ctx, companyId)).id;
    const made = await createBusinessFunction(ctx, companyId, {
      teamId,
      name: "Battlecards",
      slug: "battlecards",
      traits: { reviewableOutput: true },
      deliverableTypes: [
        {
          key: "battlecard",
          label: "Battlecard",
          fields: [
            { name: "competitor", kind: "text", required: true, identity: true },
            { name: "pages", kind: "number" },
          ],
        },
      ],
    });
    functionId = made.id;
    cardTypeId = made.deliverableTypes[0]!.id;
    otherFunctionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Newsletter", slug: "newsletter" })).id;
  });
  const taskRows = async () => ctx.db.select().from(tasksTable).where(eq(tasksTable.companyId, companyId));

  it("a person creates a task with a function, a type and fields, and reads them back", async () => {
    const { res, body } = await post({ title: "Mem0 battlecard", businessFunctionId: functionId, deliverableTypeId: cardTypeId, fields: { competitor: "Mem0", pages: 2 } });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ businessFunctionId: functionId, deliverableTypeId: cardTypeId, fields: { competitor: "Mem0", pages: 2 }, stageId: null, waitingOn: null, resolution: null });
    const read = await (await ctx.request("GET", `${base()}/${body.id}`)).json();
    expect(read).toMatchObject({ businessFunctionId: functionId, deliverableTypeId: cardTypeId, fields: { competitor: "Mem0", pages: 2 } });
  });

  it("a type alone names its function", async () => {
    const { res, body } = await post({ title: "Zep battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Zep" } });
    expect(res.status).toBe(201);
    expect(body.businessFunctionId).toBe(functionId);
  });

  it("an agent creates a task with a type and fields through create_task's route", async () => {
    const writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const own = (await createTask(ctx, companyId, { title: "Write the cards", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const run = await startRun(ctx, companyId, writer.id, own.id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Letta battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Letta" } }, boundAgent(writer.apiKey.token, run.id));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ businessFunctionId: functionId, deliverableTypeId: cardTypeId, fields: { competitor: "Letta" }, parentTaskId: own.id, createdBy: { kind: "agent", id: writer.id } });
  });

  it("a field the type does not declare gets 400 with the field's name", async () => {
    const { res, body } = await post({ title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0", price: 10 } });
    expect(res.status).toBe(400);
    expect(body.error.message).toContain("price");
    expect(await taskRows()).toHaveLength(0);
  });

  it("a field on a task with no type gets 400 with the field's name", async () => {
    const { res, body } = await post({ title: "A note", fields: { competitor: "Mem0" } });
    expect(res.status).toBe(400);
    expect(body.error.message).toContain("competitor");
  });

  it("a missing required field gets 400 with the field's name", async () => {
    const { res, body } = await post({ title: "A battlecard", deliverableTypeId: cardTypeId, fields: {} });
    expect(res.status).toBe(400);
    expect(body.error.message).toBe("competitor is needed");
  });

  it("a value of the wrong kind gets 400 with the field's name", async () => {
    const { res, body } = await post({ title: "A battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0", pages: "two" } });
    expect(res.status).toBe(400);
    expect(body.error.message).toBe("pages is a number");
  });

  it("a type of another function gets 400", async () => {
    const { res } = await post({ title: "A battlecard", businessFunctionId: otherFunctionId, deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } });
    expect(res.status).toBe(400);
  });

  it("a second deliverable task with the same identity value returns the first, with 200 and no new row", async () => {
    const first = await post({ title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } });
    expect(first.res.status).toBe(201);
    const second = await post({ title: "Mem0 card again", deliverableTypeId: cardTypeId, fields: { competitor: "  mem0 " } });
    expect(second.res.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
    expect(second.body.title).toBe("Mem0 battlecard");
    expect(second.body.reused).toBeUndefined();
    expect(await taskRows()).toHaveLength(1);
  });

  it("a done deliverable task is still the home of its value", async () => {
    const first = await post({ title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } });
    expect((await patch(first.body.id, { status: "done" })).res.status).toBe(200);
    const second = await post({ title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } });
    expect(second.res.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
  });

  it("a cancelled deliverable task is no home, so a new one is made", async () => {
    const first = await post({ title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } });
    expect((await patch(first.body.id, { status: "cancelled" })).res.status).toBe(200);
    const second = await post({ title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } });
    expect(second.res.status).toBe(201);
    expect(second.body.id).not.toBe(first.body.id);
  });

  it("a refresh is a child task under the home, and is a new row", async () => {
    const home = await post({ title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } });
    const refresh = await post({ title: "Refresh the Mem0 card", parentTaskId: home.body.id, deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } });
    expect(refresh.res.status).toBe(201);
    expect(refresh.body.parentTaskId).toBe(home.body.id);
  });

  it("an agent's second create of the same value returns the first, with 200", async () => {
    const writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const own = (await createTask(ctx, companyId, { title: "Write the cards", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, own.id)).id);
    const first = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } }, key);
    expect(first.status).toBe(201);
    const second = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } }, key);
    expect(second.status).toBe(200);
    expect((await second.json()).id).toBe((await first.json()).id);
  });

  it("a patch re-checks the fields against the type", async () => {
    const { body } = await post({ title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } });
    const bad = await patch(body.id, { fields: { pages: 3 } });
    expect(bad.res.status).toBe(400);
    expect(bad.body.error.message).toBe("competitor is needed");
    const good = await patch(body.id, { fields: { competitor: "Mem0", pages: 3 } });
    expect(good.res.status).toBe(200);
    expect(good.body.fields).toEqual({ competitor: "Mem0", pages: 3 });
  });

  it("a patch names who outside holds the work, and since when", async () => {
    const { body } = await post({ title: "Invoice 14" });
    const waiting = await patch(body.id, { waitingOn: "Trellis Foods accounts payable" });
    expect(waiting.body.waitingOn).toBe("Trellis Foods accounts payable");
    expect(waiting.body.waitingSince).not.toBeNull();
    const back = await patch(body.id, { waitingOn: null });
    expect(back.body).toMatchObject({ waitingOn: null, waitingSince: null });
  });

  /** Task 3.19: moved from the case tests. Finished work waits on nobody. */
  it("a close clears who outside holds the work", async () => {
    const done = await post({ title: "Invoice 14" });
    await patch(done.body.id, { waitingOn: "Trellis Foods accounts payable" });
    expect((await patch(done.body.id, { status: "done" })).body).toMatchObject({ status: "done", waitingOn: null, waitingSince: null });
    const cancelled = await post({ title: "Invoice 15" });
    await patch(cancelled.body.id, { waitingOn: "Trellis Foods accounts payable" });
    expect((await patch(cancelled.body.id, { status: "cancelled" })).body).toMatchObject({ status: "cancelled", waitingOn: null, waitingSince: null });
  });

  /** Task 3.19: moved from the case tests. Two runs file the same competitor at the same moment. One task comes out. */
  it("five creates of the same value at once make one task", async () => {
    const body = (n: number) => ({ title: "Mem0 battlecard", description: `Version ${n}.`, deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } });
    const codes = (await Promise.all([1, 2, 3, 4, 5].map((n) => ctx.request("POST", base(), body(n))))).map((res) => res.status).sort();
    expect(codes).toEqual([200, 200, 200, 200, 201]);
    expect(await taskRows()).toHaveLength(1);
  });

  /** Task 3.19: moved from the case tests. A function built before the identity flag stores the field without it. */
  it("a stored type with no identity flag still has one home per value, from the catalog entry", async () => {
    const teamId = (await createTeam(ctx, companyId, { name: "Market", slug: "market" })).id;
    const made = await createBusinessFunction(ctx, companyId, {
      teamId,
      name: "Watch competitors",
      slug: "watch-competitors",
      traits: { reviewableOutput: true },
      deliverableTypes: [{ key: "battlecard", label: "Battlecard", fields: [{ name: "competitor", kind: "text", required: true }] }],
    });
    await ctx.db.update(businessFunctions).set({ solutionKey: "watch-competitors" }).where(eq(businessFunctions.id, made.id));
    const card = { title: "Mem0 battlecard", deliverableTypeId: made.deliverableTypes[0]!.id, fields: { competitor: "Mem0" } };
    const first = await post(card);
    expect(first.res.status).toBe(201);
    const again = await post(card);
    expect(again.res.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
  });

  /** Task 3.19: moved from the case tests. A function or a type of another organization names nothing here. */
  it("a function or a type of another organization gets 404", async () => {
    const other = (await createCompany(ctx, { name: "Other", slug: "other-co" })).id;
    expect((await post({ title: "A battlecard", businessFunctionId: functionId }, other)).res.status).toBe(404);
    expect((await post({ title: "A battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } }, other)).res.status).toBe(404);
  });

  it("the list with inFunction answers only the tasks of a function", async () => {
    const card = await post({ title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } });
    const issue = await post({ title: "Plan the issue", businessFunctionId: otherFunctionId });
    await post({ title: "Buy a stapler" });
    const res = await ctx.request("GET", `${base()}?inFunction=true`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items.map((item: { id: string }) => item.id).sort()).toEqual([card.body.id, issue.body.id].sort());
  });
});

/** Part 3, Task 3.3: done on a deliverable sends it out, and a rule may hold it there. */
describe("done on a deliverable task", () => {
  let functionId: string;
  let cardTypeId: string;
  let writer: { id: string; apiKey: { token: string } };
  beforeEach(async () => {
    const teamId = (await createTeam(ctx, companyId)).id;
    const made = await createBusinessFunction(ctx, companyId, {
      teamId,
      name: "Battlecards",
      slug: "battlecards",
      traits: { reviewableOutput: true },
      deliverableTypes: [{ key: "battlecard", label: "Battlecard", isDeliverable: true, fields: [{ name: "competitor", kind: "text", required: true, identity: true }] }],
    });
    functionId = made.id;
    cardTypeId = made.deliverableTypes[0]!.id;
    writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as typeof writer;
  });
  const holdEveryCard = () => ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every card for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
  const aCard = async () => (await post({ title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" }, assignee: { kind: "agent", id: writer.id } })).body as { id: string; identifier: string };

  it("an agent's update_task done is held: the task waits in review on an approve request on the deliverable task", async () => {
    await holdEveryCard();
    const own = (await createTask(ctx, companyId, { title: "Write the cards", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const card = await aCard();
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, own.id)).id);
    const res = await ctx.request("PATCH", `${base()}/${card.id}`, { status: "done", resolution: "The Mem0 card is ready for the sales team." }, key);
    expect(res.status).toBe(409);
    const requestId = String((await res.json()).error.details.requestId);
    expect((await (await ctx.request("GET", `${base()}/${card.id}`)).json()).status).toBe("in_review");
    const requests = (await (await ctx.request("GET", `${base()}/${card.id}/interactions`)).json()) as { items: Array<{ id: string; kind: string; status: string; payload: Record<string, unknown> }> };
    expect(requests.items).toHaveLength(1);
    expect(requests.items[0]).toMatchObject({ id: requestId, kind: "approve", status: "pending", payload: { effect: { kind: "send_out", taskId: card.id } } });
    expect(await activity(card.id)).toContainEqual(["approval_requested", expect.objectContaining({ interactionId: requestId })]);
  });

  it("the person approves, and the task is done with the agent's resolution", async () => {
    await holdEveryCard();
    const card = await aCard();
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, card.id)).id);
    const res = await ctx.request("PATCH", `${base()}/${card.id}`, { status: "done", resolution: "The Mem0 card is ready for the sales team." }, key);
    const requestId = String((await res.json()).error.details.requestId);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${requestId}/accept`, { note: "Good." })).status).toBe(200);
    const after = await (await ctx.request("GET", `${base()}/${card.id}`)).json();
    expect(after).toMatchObject({ status: "done", resolution: "The Mem0 card is ready for the sales team." });
    expect(after.completedAt).not.toBeNull();
  });

  it("a change asked wakes the agent on the deliverable task, with the person's note", async () => {
    await holdEveryCard();
    const card = await aCard();
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, card.id)).id);
    const requestId = String((await (await ctx.request("PATCH", `${base()}/${card.id}`, { status: "done" }, key)).json()).error.details.requestId);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${requestId}/request-change`, { note: "Name the pricing." })).status).toBe(200);
    const sentBack = (await wakesFor(ctx, companyId, writer.id)).filter((w) => (w.payload as { sentBack?: unknown } | null)?.sentBack);
    expect(sentBack).toHaveLength(1);
    expect(sentBack[0]).toMatchObject({ taskId: card.id, payload: { sentBack: { interactionId: requestId, taskId: card.id, identifier: card.identifier, note: "Name the pricing." } } });
  });

  it("with no hold rule, an agent's done is done at once", async () => {
    const card = await aCard();
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, card.id)).id);
    const res = await ctx.request("PATCH", `${base()}/${card.id}`, { status: "done" }, key);
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("done");
  });

  /** An agent cannot clear the type to get its done past the hold. `update_task` has no type, so the patch has none. */
  it("an agent cannot clear the type before done, so the hold still holds the card", async () => {
    await holdEveryCard();
    const card = await aCard();
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, card.id)).id);
    for (const body of [{ deliverableTypeId: null }, { businessFunctionId: null }, { waitingOn: "Mem0" }]) {
      const refused = await ctx.request("PATCH", `${base()}/${card.id}`, body, key);
      expect(refused.status, JSON.stringify(body)).toBe(403);
    }
    expect((await ctx.request("PATCH", `${base()}/${card.id}`, { status: "done" }, key)).status).toBe(409);
    expect((await (await ctx.request("GET", `${base()}/${card.id}`)).json()).deliverableTypeId).toBe(cardTypeId);
  });

  it("an agent cannot close a task while the person owes an answer on it", async () => {
    const own = (await createTask(ctx, companyId, { title: "What is the channel about?", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    await ctx.db.transaction((tx) => ctx.services.interactions.raiseSetupWithin(tx, companyId, own.id, { kind: "questions", title: "What is the channel about?", payload: { questions: [{ id: "answer", prompt: "What is the channel about?", selectionMode: "single", required: true, allowOther: true, options: [] }] } }));
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, own.id)).id);
    for (const status of ["cancelled", "done"]) {
      const refused = await ctx.request("PATCH", `${base()}/${own.id}`, { status }, key);
      expect(refused.status, status).toBe(409);
      expect((await refused.json()).error.message).toBe("This task waits on the person. You cannot close it.");
    }
    expect((await (await ctx.request("GET", `${base()}/${own.id}`)).json()).status).not.toBe("cancelled");
    // The person may still close it. The close withdraws the request, so Waiting on you no longer lists it.
    expect((await patch(own.id, { status: "cancelled" })).res.status).toBe(200);
    const requests = (await (await ctx.request("GET", `${base()}/${own.id}/interactions`)).json()) as { items: Array<{ status: string }> };
    expect(requests.items.map((item) => item.status)).toEqual(["withdrawn"]);
  });

  it("closing a task withdraws its pending requests, and Waiting on you leaves them out", async () => {
    const card = await aCard();
    const request = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, card.id, { title: "Post the card" }, { kind: "agent", id: writer.id }));
    const listed = async () => {
      const waiting = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/waiting`)).json()) as Record<string, unknown>;
      return JSON.stringify(waiting).includes(request.id);
    };
    expect(await listed()).toBe(true);
    // A pending row on a closed task, written past the service, still does not reach the person.
    await ctx.db.update(tasksTable).set({ status: "done" }).where(eq(tasksTable.id, card.id));
    expect(await listed()).toBe(false);
    await ctx.db.update(tasksTable).set({ status: "in_progress" }).where(eq(tasksTable.id, card.id));
    expect((await patch(card.id, { status: "done" })).res.status).toBe(200);
    const after = (await (await ctx.request("GET", `${base()}/${card.id}`)).json()) as { blockedReason: unknown };
    expect(after.blockedReason).toBeNull();
    const requests = (await (await ctx.request("GET", `${base()}/${card.id}/interactions`)).json()) as { items: Array<{ id: string; status: string }> };
    expect(requests.items).toEqual([expect.objectContaining({ id: request.id, status: "withdrawn" })]);
  });

  it("the person marking it done is never held", async () => {
    await holdEveryCard();
    const card = await aCard();
    const { res, body } = await patch(card.id, { status: "done" });
    expect(res.status).toBe(200);
    expect(body.status).toBe("done");
  });
});

/**
 * Bug of 2026-11-01: the Writer reworked a sent-back battlecard on MEMORY-9, and the server refused its new field
 * values. The agent that filed the card or holds it changes its fields while the work is open.
 */
describe("an agent changes the fields of a deliverable it filed or holds", () => {
  type Hired = { id: string; apiKey: { token: string } };
  let functionId: string;
  let cardTypeId: string;
  let writer: Hired;
  let outsider: Hired;
  const keyOf = async (agent: Hired) => {
    const own = (await createTask(ctx, companyId, { title: "Write the cards", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    return boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, own.id)).id);
  };
  beforeEach(async () => {
    const teamId = (await createTeam(ctx, companyId)).id;
    const made = await createBusinessFunction(ctx, companyId, {
      teamId,
      name: "Battlecards",
      slug: "battlecards",
      traits: { reviewableOutput: true },
      deliverableTypes: [
        {
          key: "battlecard",
          label: "Battlecard",
          isDeliverable: true,
          fields: [
            { name: "competitor", kind: "text", required: true, identity: true },
            { name: "where-we-win", kind: "text" },
            { name: "where-they-win", kind: "text" },
          ],
        },
      ],
    });
    functionId = made.id;
    cardTypeId = made.deliverableTypes[0]!.id;
    writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as Hired;
    outsider = (await hireAgent(ctx, companyId, { role: "engineer", name: "Watcher" })) as Hired;
  });
  const firstDraft = { competitor: "Mem0", "where-we-win": "First draft.", "where-they-win": "First draft." };
  /** A card the operator files and gives to the Writer. */
  const heldCard = async () => (await post({ title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: firstDraft, assignee: { kind: "agent", id: writer.id } })).body as { id: string };
  const stored = async (id: string) => ((await (await ctx.request("GET", `${base()}/${id}`)).json()) as { fields: Record<string, unknown> }).fields;

  it("the filer changes a field, gets 200, and the other values stay", async () => {
    const key = await keyOf(writer);
    const filed = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: firstDraft }, key);
    expect(filed.status).toBe(201);
    const card = (await filed.json()) as { id: string };
    // Another agent holds it now. The Writer is still its filer.
    expect((await patch(card.id, { assignee: { kind: "agent", id: outsider.id } })).res.status).toBe(200);
    const res = await ctx.request("PATCH", `${base()}/${card.id}`, { fields: { "where-we-win": "Recall across sessions." } }, key);
    expect(res.status).toBe(200);
    expect((await res.json()).fields).toEqual({ ...firstDraft, "where-we-win": "Recall across sessions." });
    expect(await stored(card.id)).toEqual({ ...firstDraft, "where-we-win": "Recall across sessions." });
  });

  it("the assignee changes a field and gets 200", async () => {
    const card = await heldCard();
    const res = await ctx.request("PATCH", `${base()}/${card.id}`, { fields: { "where-they-win": "A larger free tier." } }, await keyOf(writer));
    expect(res.status).toBe(200);
    expect(await stored(card.id)).toEqual({ ...firstDraft, "where-they-win": "A larger free tier." });
  });

  it("another agent gets 403, and the values stay", async () => {
    const card = await heldCard();
    const res = await ctx.request("PATCH", `${base()}/${card.id}`, { fields: { "where-we-win": "Not mine to write." } }, await keyOf(outsider));
    expect(res.status).toBe(403);
    expect(await stored(card.id)).toEqual(firstDraft);
  });

  it("a change to the identity field gets 400", async () => {
    const card = await heldCard();
    const res = await ctx.request("PATCH", `${base()}/${card.id}`, { fields: { competitor: "Zep" } }, await keyOf(writer));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("The identity field of a deliverable does not change.");
    expect(await stored(card.id)).toEqual(firstDraft);
  });

  it("a field the type does not declare gets 400, as on create", async () => {
    const card = await heldCard();
    const res = await ctx.request("PATCH", `${base()}/${card.id}`, { fields: { pricing: "Free" } }, await keyOf(writer));
    expect(res.status).toBe(400);
  });

  it("while an approve request waits on the person, the change gets 409", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every card for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
    const card = await heldCard();
    const key = await keyOf(writer);
    expect((await ctx.request("PATCH", `${base()}/${card.id}`, { status: "done" }, key)).status).toBe(409);
    const res = await ctx.request("PATCH", `${base()}/${card.id}`, { fields: { "where-we-win": "Changed under review." } }, key);
    expect(res.status).toBe(409);
    expect(await stored(card.id)).toEqual(firstDraft);
  });

  it("after the person asks for a change, the assignee changes the fields", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every card for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
    const card = await heldCard();
    const key = await keyOf(writer);
    const requestId = String((await (await ctx.request("PATCH", `${base()}/${card.id}`, { status: "done" }, key)).json()).error.details.requestId);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${requestId}/request-change`, { note: "Name the pricing." })).status).toBe(200);
    const res = await ctx.request("PATCH", `${base()}/${card.id}`, { fields: { "where-they-win": "A free tier of 10,000 memories." } }, key);
    expect(res.status).toBe(200);
    expect(await stored(card.id)).toEqual({ ...firstDraft, "where-they-win": "A free tier of 10,000 memories." });
  });

  it("a done task keeps its values, and the change gets 409", async () => {
    const card = await heldCard();
    expect((await patch(card.id, { status: "done" })).res.status).toBe(200);
    const res = await ctx.request("PATCH", `${base()}/${card.id}`, { fields: { "where-we-win": "Too late." } }, await keyOf(writer));
    expect(res.status).toBe(409);
  });

  it("the type, the function and the stage stay refused for the assignee", async () => {
    const card = await heldCard();
    const key = await keyOf(writer);
    for (const body of [{ deliverableTypeId: null }, { businessFunctionId: null }]) {
      expect((await ctx.request("PATCH", `${base()}/${card.id}`, body, key)).status, JSON.stringify(body)).toBe(403);
    }
    // A patch has no stage. A task changes stage only through move_task.
    expect((await ctx.request("PATCH", `${base()}/${card.id}`, { stageId: null }, key)).status).toBe(400);
  });
});

/**
 * Bug of 2026-11-01: Part 3 made create_task the way to file a deliverable. A catalog filer such as the Writer has no
 * delegation claim, so it could not file a card. A filer now files its own team's types without that claim.
 */
describe("a filer files its team's deliverable without the delegation claim", () => {
  type Hired = { id: string; apiKey: { token: string } };
  let cardTypeId: string;
  let functionId: string;
  let writer: Hired;
  let outsider: Hired;
  const noDelegation = async (agentId: string) => {
    const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agentId}/trust`, { revokedClaims: ["delegation:tasks:create", "delegation:tasks:assign", "delegation:agents:create"] });
    expect(res.status).toBe(200);
  };
  const keyOf = async (agent: Hired) => {
    const own = (await createTask(ctx, companyId, { title: "Write the cards", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    return boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, own.id)).id);
  };
  beforeEach(async () => {
    writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as Hired;
    outsider = (await hireAgent(ctx, companyId, { role: "engineer", name: "Newsletter Writer" })) as Hired;
    const cardsTeam = (await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards", agentIds: [writer.id] })).id;
    await createTeam(ctx, companyId, { name: "Newsletter", slug: "newsletter", agentIds: [outsider.id] });
    const made = await createBusinessFunction(ctx, companyId, {
      teamId: cardsTeam,
      name: "Battlecards",
      slug: "battlecards",
      solutionKey: "watch-competitors",
      traits: { reviewableOutput: true },
      deliverableTypes: [{ key: "battlecard", label: "Battlecard", isDeliverable: true, fields: [{ name: "competitor", kind: "text", required: true, identity: true }] }],
    });
    functionId = made.id;
    cardTypeId = made.deliverableTypes[0]!.id;
    // The catalog hire stamps the role key. Both agents hold the filer's role, so only the team decides below.
    await ctx.db.update(agentsTable).set({ solutionRoleKey: "writer" }).where(eq(agentsTable.companyId, companyId));
    await noDelegation(writer.id);
    await noDelegation(outsider.id);
  });

  it("the filer with no delegation claim files a battlecard and gets 201", async () => {
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } }, await keyOf(writer));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ businessFunctionId: functionId, deliverableTypeId: cardTypeId, createdBy: { kind: "agent", id: writer.id } });
  });

  it("the same filer files a plain task and gets 403", async () => {
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Research Mem0" }, await keyOf(writer));
    expect(res.status).toBe(403);
    expect((await res.json()).error.details).toMatchObject({ code: "missing_claim", claim: "delegation:tasks:create" });
  });

  it("the filer files its type for another agent and gets 403", async () => {
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" }, assigneeAgentId: outsider.id }, await keyOf(writer));
    expect(res.status).toBe(403);
  });

  it("an agent of another team files that type and gets 403", async () => {
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } }, await keyOf(outsider));
    expect(res.status).toBe(403);
    expect((await res.json()).error.details).toMatchObject({ code: "missing_claim" });
  });

  it("an agent of the team with another role key files that type and gets 403", async () => {
    await ctx.db.update(agentsTable).set({ solutionRoleKey: "watcher" }).where(eq(agentsTable.id, writer.id));
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } }, await keyOf(writer));
    expect(res.status).toBe(403);
  });

  it("the filer marks its card done, and the rule holds it with an approve request", async () => {
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every card for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
    const key = await keyOf(writer);
    const filed = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } }, key);
    expect(filed.status).toBe(201);
    const card = (await filed.json()) as { id: string };
    const doc = await ctx.request("POST", "/api/v1/agents/me/documents", { ownerKind: "task", ownerId: card.id, key: "card", title: "Mem0 card", body: "Who they are." }, key);
    expect(doc.status).toBe(200);
    const res = await ctx.request("PATCH", `${base()}/${card.id}`, { status: "done", resolution: "The Mem0 card is ready for the sales team." }, key);
    expect(res.status).toBe(409);
    const error = (await res.json()).error as { details: { code: string; requestId: string } };
    expect(error.details.code).toBe("held");
    const requests = (await (await ctx.request("GET", `${base()}/${card.id}/interactions`)).json()) as { items: Array<{ id: string; kind: string; status: string }> };
    expect(requests.items).toEqual([expect.objectContaining({ id: error.details.requestId, kind: "approve", status: "pending" })]);
  });
});

/**
 * Part 4, Task 4.5: work nobody asked for names its number.
 *
 * An agent that starts a root task on its own names the measure it moves. A child of somebody's task, a
 * deliverable filing and a task from a run with no task need none.
 */
describe("a root task an agent starts on its own", () => {
  let lead: { id: string; apiKey: { token: string } };
  let typeId: string;
  let measureId: string;
  let fnId: string;
  let key: Record<string, string>;

  beforeEach(async () => {
    lead = (await hireAgent(ctx, companyId, { role: "general", name: "Producer" })) as { id: string; apiKey: { token: string } };
    const team = await createTeam(ctx, companyId, { name: "Channel", slug: "channel", agentIds: [lead.id] });
    const fn = await createBusinessFunction(ctx, companyId, {
      teamId: team.id,
      name: "Channel",
      slug: "channel",
      deliverableTypes: [{ key: "short-video", label: "Short video", fields: [{ name: "title", kind: "text", required: true }] }],
    });
    typeId = fn.deliverableTypes[0]!.id;
    fnId = fn.id;
    measureId = (await ctx.services.facts.define(companyId, fn.id, MeasureDefine.parse({ key: "video-views", name: "Video views", source: "agent", from: "YouTube Studio" }))).id;
    key = boundAgent(lead.apiKey.token, (await startRun(ctx, companyId, lead.id, null)).id);
  });

  const create = (body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/tasks", body, key);

  it("is refused without moves", async () => {
    const res = await create({ title: "Try a new format", parentTaskId: null });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatchObject({ message: "Name the number this moves.", details: { field: "moves" } });
  });

  it("is refused without moves when a run on a task starts a new root task", async () => {
    const asked = await createTask(ctx, companyId, { title: "Plan the week", assignee: { kind: "agent", id: lead.id } });
    const onTask = boundAgent(lead.apiKey.token, (await startRun(ctx, companyId, lead.id, asked.id)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Try a new format", parentTaskId: null }, onTask);
    expect(res.status).toBe(400);
    expect((await res.json()).error.details).toMatchObject({ field: "moves" });
  });

  it("needs no moves in a run with no task, such as a timer or a check-in", async () => {
    const res = await create({ title: "Post the weekly summary" });
    expect(res.status).toBe(201);
    expect((await res.json()).movesMeasureId).toBeNull();
  });

  it("takes moves on a child of a routine's task, from the routine's function", async () => {
    const routine = (await (await ctx.request("POST", `/api/v1/companies/${companyId}/routines`, { name: "Daily video", taskTitle: "Video for {date}", instructions: "Make one video.", agentId: lead.id, businessFunctionId: fnId })).json()) as { id: string };
    const fired = (await (await ctx.request("POST", `/api/v1/companies/${companyId}/routines/${routine.id}/run`)).json()) as { run: { taskId: string } };
    // A routine's task from before tasks named their function. The routine still names it.
    await ctx.db.update(tasksTable).set({ businessFunctionId: null }).where(eq(tasksTable.id, fired.run.taskId));
    const onTask = boundAgent(lead.apiKey.token, (await startRun(ctx, companyId, lead.id, fired.run.taskId)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Cut a shorter version", moves: "video-views" }, onTask);
    expect(res.status).toBe(201);
    expect((await res.json()).movesMeasureId).toBe(measureId);
  });

  it("is created with moves, stores the measure, and the task page names it", async () => {
    const res = await create({ title: "Try a new format", moves: "video-views" });
    expect(res.status).toBe(201);
    const made = (await res.json()) as { id: string; movesMeasureId: string | null };
    expect(made.movesMeasureId).toBe(measureId);
    const detail = await (await ctx.request("GET", `${base()}/${made.id}`)).json();
    expect(detail.moves).toEqual({ measureId, key: "video-views", name: "Video views" });
  });

  it("is refused with a key its function does not report", async () => {
    const res = await create({ title: "Try a new format", moves: "subscribers" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.details).toMatchObject({ field: "moves" });
  });

  it("needs no moves as a child of a person's task", async () => {
    const asked = await createTask(ctx, companyId, { title: "Plan the week", assignee: { kind: "agent", id: lead.id } });
    const res = await create({ title: "Draft Monday", parentTaskId: asked.id });
    expect(res.status).toBe(201);
    expect((await res.json()).movesMeasureId).toBeNull();
  });

  it("needs no moves to file a deliverable", async () => {
    const res = await create({ title: "Why the sky is blue", deliverableTypeId: typeId, fields: { title: "Why the sky is blue" } });
    expect(res.status).toBe(201);
    expect((await res.json()).movesMeasureId).toBeNull();
  });
});
