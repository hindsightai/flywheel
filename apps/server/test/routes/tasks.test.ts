import { seedApproval } from "../support/decisions";
import { asc, eq } from "drizzle-orm";
import { agents as agentsTable, northStars as northStarsTable, taskActivity, tasks as tasksTable, workProducts } from "@hindsightai/db";
import { MeasureDefine } from "@hindsightai/shared";
import { aWorkProduct, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, stagesForType, startRun, UNKNOWN_ID, wakesFor } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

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

it("allocates identifiers by owning team, inherits a parent's team and preserves the organization sequence", async () => {
  const purchasing = await createTeam(ctx, companyId, { name: "Purchasing", slug: "purchasing", taskKey: "BUY" });
  const collaborator = await hireAgent(ctx, companyId, { role: "engineer", name: "Reviewer" });
  const media = await createTeam(ctx, companyId, { name: "Video Team", slug: "video", agentIds: [collaborator.id] });
  const fn = await createBusinessFunction(ctx, companyId, { name: "Procurement", slug: "procurement", teamId: purchasing.id, traits: {}, deliverableTypes: [] });
  const first = await createTask(ctx, companyId, { title: "Review quote", businessFunctionId: fn.id, assignee: { kind: "agent", id: collaborator.id } });
  expect(first.identifier).toBe("BUY-1");
  const explicit = await createTask(ctx, companyId, { title: "Plan the next cut", teamId: media.id });
  expect(explicit.identifier).toBe("VIDEO-1");
  const children = await Promise.all(["Draft", "Review"].map(title => createTask(ctx, companyId, { title, parentTaskId: explicit.id })));
  expect(children.map(child => child.identifier).sort()).toEqual(["VIDEO-2", "VIDEO-3"]);
  expect((await post({ title: "Contradictory ownership", businessFunctionId: fn.id, teamId: media.id })).res.status).toBe(400);
  const orgTask = await createTask(ctx, companyId, { title: "Organization work" });
  expect(orgTask.identifier).toBe("ACME-1");
  const board = await (await ctx.request("GET", `${base()}?teamWork=true`)).json();
  expect(board.items.map((task: { id: string }) => task.id).sort()).toEqual([first.id, explicit.id, ...children.map(child => child.id)].sort());
  expect(board.items.filter((task: { teamId: string | null }) => task.teamId === media.id)).toHaveLength(3);
  const procurementBoard = await (await ctx.request("GET", `${base()}?teamId=${purchasing.id}&limit=1`)).json();
  expect(procurementBoard.items.map((task: { id: string }) => task.id)).toEqual([first.id]);
  expect(procurementBoard.nextCursor).toBeNull();
  const mediaBoard = await (await ctx.request("GET", `${base()}?teamId=${media.id}`)).json();
  expect(mediaBoard.items.map((task: { id: string }) => task.id).sort()).toEqual([explicit.id, ...children.map(child => child.id)].sort());
});

it("pages visible board cards for a custom team from the reader's midnight", async () => {
  const team = await createTeam(ctx, companyId, { name: "Field surveys", slug: "field-surveys" });
  const fn = await createBusinessFunction(ctx, companyId, { name: "Site visits", slug: "site-visits", teamId: team.id, traits: {}, deliverableTypes: [] });
  const active = await createTask(ctx, companyId, { businessFunctionId: fn.id, title: "Check the survey", description: "Long task details" });
  const since = new Date("2026-11-01T06:00:00Z");
  const before = new Date(since.getTime() - 1);
  const expected = [active.id];
  for (const status of ["done", "cancelled"] as const) {
    for (const time of [before, since]) {
      const task = await createTask(ctx, companyId, { teamId: team.id, title: status });
      await ctx.db.update(tasksTable).set({ status, completedAt: status === "done" ? time : null,
        updatedAt: status === "done" ? since : time }).where(eq(tasksTable.id, task.id));
      if (time === since) expected.push(task.id);
    }
  }
  await createTask(ctx, companyId, { title: "Unrelated work" });
  const optional = await createTask(ctx, companyId, { teamId: team.id, title: "Optional setup" });
  await ctx.db.update(tasksTable).set({ setupOptional: true }).where(eq(tasksTable.id, optional.id));
  const url = `/api/v1/companies/${companyId}/task-board?teamId=${team.id}&since=${since.toISOString()}&limit=2`;
  const response = await ctx.request("GET", url);
  expect(response.status).toBe(200);
  const first = await response.json();
  expect(first.items).toHaveLength(2);
  expect(first.nextCursor).toEqual(expect.any(String));
  const second = await (await ctx.request("GET", `${url}&cursor=${first.nextCursor}`)).json();
  expect(second.nextCursor).toBeNull();
  const cards = [...first.items, ...second.items];
  expect(cards.map(card => card.id).sort()).toEqual(expected.sort());
  expect(cards[0]).not.toHaveProperty("description");
  expect(cards[0]).not.toHaveProperty("resolution");
});

const identifiers = (body: { items: { identifier: string }[] }) => body.items.map((t) => t.identifier);

describe("POST .../tasks", () => {
  it("allocates ACME-1 from the company counter, applies defaults (todo), records the creator, and writes a created row", async () => {
    const { res, body } = await post({ title: "Write the script" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      companyId,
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
    expect(await activity(body.id)).toEqual([["created", { identifier: "ACME-1", status: "todo", priority: 0, assignee: null, parentTaskId: null, returnMode: "record" }]]);
  });

  it("allocates unique sequential identifiers under concurrent creates", async () => {
    // Warm the connection pool so the writes start together instead of the later ones paying a connect.
    await Promise.all(Array.from({ length: 4 }, () => ctx.request("GET", base())));
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => post({ title: `t${i}` })));
    expect(results.map((r) => r.res.status)).toEqual(Array(8).fill(201));
    const numbers = results.map((r) => Number(r.body.identifier.replace("ACME-", ""))).sort((a, b) => a - b);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}`)).json()).nextTaskNumber).toBe(9);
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

  it("404s for an unknown company, parent, or assignee, 400s on bad input, and burns no identifier", async () => {
    expect((await post({ title: "x" }, UNKNOWN_ID)).res.status).toBe(404);
    const project = await post({ title: "x", projectId: UNKNOWN_ID });
    expect(project.res.status).toBe(400);
    expect((await post({ title: "x", parentTaskId: UNKNOWN_ID })).body.error.details.field).toBe("parentTaskId");
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await hireAgent(ctx, other.id, { name: "Foreign", title: "T" });
    const assignee = await post({ title: "x", assignee: { kind: "agent", id: foreign.id } });
    expect(assignee.res.status).toBe(404);
    expect(assignee.body.error.details.field).toBe("assignee");
    const foreignParent = await createTask(ctx, other.id, { title: "Foreign parent" });
    expect((await post({ title: "x", parentTaskId: foreignParent.id })).res.status).toBe(404);
    expect((await post({ title: "", priority: 9 })).res.status).toBe(400);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}`)).json()).nextTaskNumber).toBe(1);
  });
});

describe("GET .../tasks/{id} and .../tasks/by-identifier/{identifier}", () => {
  it("returns the detail with parent, children, and relations, by id and by identifier", async () => {
    const { attached, ...parent } = await createTask(ctx, companyId, { title: "Parent" });
    expect(attached).toEqual({ count: 0 });
    const child1 = await createTask(ctx, companyId, { title: "Child 1", parentTaskId: parent.id });
    const child2 = await createTask(ctx, companyId, { title: "Child 2", parentTaskId: parent.id });
    const res = await ctx.request("GET", `${base()}/${parent.id}`);
    expect(res.status).toBe(200);
    const detail = await res.json();
    expect(detail).toMatchObject({ ...parent, parent: null, relations: [], attachedDocuments: [] });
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
  it("filters by repeated status, assignee, parent, and q", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    await createTask(ctx, companyId, { title: "Thumbnail", status: "todo", assignee: { kind: "agent", id: agent.id } }); // ACME-1
    const script = await createTask(ctx, companyId, { title: "Script", status: "in_progress", assignee: { kind: "user", id: ctx.operator.id } }); // ACME-2
    await createTask(ctx, companyId, { title: "Review", status: "done", parentTaskId: script.id }); // ACME-3
    const ids = async (qs: string) => identifiers(await (await ctx.request("GET", `${base()}${qs}`)).json());
    expect(await ids("")).toEqual(["ACME-3", "ACME-2", "ACME-1"]);
    expect(await ids("?status=todo&status=in_progress")).toEqual(["ACME-2", "ACME-1"]);
    expect(await ids(`?assignee=agent:${agent.id}`)).toEqual(["ACME-1"]);
    expect(await ids(`?assignee=user:${ctx.operator.id}`)).toEqual(["ACME-2"]);
    expect((await ctx.request("GET", `${base()}?projectId=${UNKNOWN_ID}`)).status).toBe(400);
    expect(await ids(`?parentTaskId=${script.id}`)).toEqual(["ACME-3"]);
    expect(await ids("?q=scr")).toEqual(["ACME-2"]);
    expect(await ids("?q=acme-")).toEqual(["ACME-3", "ACME-2", "ACME-1"]);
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
    expect((await activity(c.id)).slice(1)).toEqual([["parent_changed", { before: b.id, after: a.id, returnMode: "parent", reason: "Operator changed return destination" }]]);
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
describe("a comment on a task that belongs to the boss", () => {
  it("wakes the agent that wrote the task", async () => {
    const c = (await createCompany(ctx, { name: "Answer Reaches", slug: "answer-reaches" })) as { id: string };
    const agent = (await hireAgent(ctx, c.id, { role: "general", name: "Print Production" })) as { id: string; apiKey: { token: string } };
    const run = await startRun(ctx, c.id, agent.id, null);
    const asked = await (await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Print and fold the proof", description: "The boss has to do this one.", parentTaskId: null }, boundAgent(agent.apiKey.token, run.id))).json();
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
    const middle = await (await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Write Monday", assigneeAgentId: writer.id }, boundAgent(producer.apiKey.token, first.id))).json();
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
/** Spec 2026-11-03: a task has no type. A task can be a step of a work product, which carries the type and the stage. */
describe("a task and its work product", () => {
  let functionId: string;
  let cardTypeId: string;
  let otherFunctionId: string;
  let stages: Map<string, string>;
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
    otherFunctionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Newsletter", slug: "newsletter" })).id;
    stages = await stagesForType(ctx, companyId, cardTypeId, [{ key: "draft", name: "Draft" }, { key: "published", name: "Published" }]);
  });
  const taskRows = async () => ctx.db.select().from(tasksTable).where(eq(tasksTable.companyId, companyId));
  const aCard = () => aWorkProduct(ctx, companyId, { functionId, typeId: cardTypeId, title: "Mem0", fields: { competitor: "Mem0" } });

  it("refuses a task with a deliverable type, names create_work_product, and burns no identifier", async () => {
    const { res, body } = await post({ title: "Mem0 battlecard", businessFunctionId: functionId, deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" } });
    expect(res.status).toBe(400);
    expect(body.error.message).toContain("create_work_product");
    expect(await taskRows()).toHaveLength(0);
    expect((await post({ title: "Plain" })).body.identifier).toBe("ACME-1");
  });

  it("a field on a task with no type gets 400 with the field's name", async () => {
    const { res, body } = await post({ title: "A note", fields: { competitor: "Mem0" } });
    expect(res.status).toBe(400);
    expect(body.error.message).toContain("competitor");
  });

  it("a task made with workProductId joins it, serves its stage now, and works for its function", async () => {
    const { workProduct } = await aCard();
    const { res, body } = await post({ title: "Check the Mem0 pricing", workProductId: workProduct.id });
    expect(res.status, JSON.stringify(body)).toBe(201);
    expect(body).toMatchObject({ workProductId: workProduct.id, workProductStageId: stages.get("draft"), businessFunctionId: functionId });
    for (const key of ["deliverableTypeId", "stageId", "enteredStageAt"]) expect(body).not.toHaveProperty(key);
    const read = await (await ctx.request("GET", `${base()}/${body.id}`)).json();
    expect(read).toMatchObject({ workProductId: workProduct.id, workProductStageId: stages.get("draft") });
  });

  it("refuses a work product of another function, of another organization, or one that does not exist", async () => {
    const { workProduct } = await aCard();
    expect((await post({ title: "Wrong function", workProductId: workProduct.id, businessFunctionId: otherFunctionId })).res.status).toBe(400);
    expect((await post({ title: "Nothing", workProductId: UNKNOWN_ID })).res.status).toBe(404);
    const other = (await createCompany(ctx, { name: "Other", slug: "other-co" })).id;
    expect((await post({ title: "Elsewhere", workProductId: workProduct.id }, other)).res.status).toBe(404);
  });

  it("refuses a patch that gives a task a type, or moves a work product's task to another function", async () => {
    const { workProduct } = await aCard();
    const task = (await post({ title: "Check the Mem0 pricing", workProductId: workProduct.id })).body as { id: string };
    expect((await patch(task.id, { deliverableTypeId: cardTypeId })).res.status).toBe(400);
    expect((await patch(task.id, { businessFunctionId: otherFunctionId })).res.status).toBe(400);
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

  /** Task 3.19: moved from the case tests. A function of another organization names nothing here. */
  it("a function of another organization gets 404", async () => {
    const other = (await createCompany(ctx, { name: "Other", slug: "other-co" })).id;
    expect((await post({ title: "A battlecard", businessFunctionId: functionId }, other)).res.status).toBe(404);
  });

  it("the list with inFunction answers only the tasks of a function", async () => {
    const card = await post({ title: "Mem0 battlecard", businessFunctionId: functionId });
    const issue = await post({ title: "Plan the issue", businessFunctionId: otherFunctionId });
    await post({ title: "Buy a stapler" });
    const res = await ctx.request("GET", `${base()}?inFunction=true`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items.map((item: { id: string }) => item.id).sort()).toEqual([card.body.id, issue.body.id].sort());
  });
});

/** Issue #7: a task assigned from an agent's page names no function. It takes the agent's, and shows on the team's board. */
describe("a new task assigned to an agent, with no function of its own", () => {
  let teamId: string;
  let functionId: string;
  let producer: { id: string };
  beforeEach(async () => {
    producer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Producer" })) as typeof producer;
    teamId = (await createTeam(ctx, companyId, { name: "Video Production", slug: "video-production", agentIds: [producer.id] })).id;
    functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Videos", slug: "videos" })).id;
  });
  const assigned = (body: Record<string, unknown> = {}) => post({ title: "Cut the trailer", assignee: { kind: "agent", id: producer.id }, ...body });

  it("takes the function of the agent's team when the team has one", async () => {
    const { res, body } = await assigned();
    expect(res.status).toBe(201);
    expect(body.businessFunctionId).toBe(functionId);
  });

  it("takes the agent's own function before its team's", async () => {
    const other = (await createBusinessFunction(ctx, companyId, { teamId, name: "Shorts", slug: "shorts" })).id;
    await ctx.db.update(agentsTable).set({ businessFunctionId: other }).where(eq(agentsTable.id, producer.id));
    expect((await assigned()).body.businessFunctionId).toBe(other);
  });

  it("keeps the function the request names, and the parent's", async () => {
    const other = (await createBusinessFunction(ctx, companyId, { teamId, name: "Shorts", slug: "shorts" })).id;
    expect((await assigned({ businessFunctionId: other })).body.businessFunctionId).toBe(other);
    const parent = await post({ title: "A loose parent" });
    expect((await assigned({ parentTaskId: parent.body.id })).body.businessFunctionId).toBeNull();
  });

  it("has no function when the team has two and the agent none, and the team's list still holds it", async () => {
    await createBusinessFunction(ctx, companyId, { teamId, name: "Shorts", slug: "shorts" });
    const held = await assigned();
    expect(held.body.businessFunctionId).toBeNull();
    const loose = await post({ title: "Buy a stapler" });
    const outsider = (await hireAgent(ctx, companyId, { role: "engineer", name: "Freelancer" })) as { id: string };
    const elsewhere = await post({ title: "Not on a team", assignee: { kind: "agent", id: outsider.id } });
    const listed = (await (await ctx.request("GET", `${base()}?teamWork=true`)).json()).items.map((item: { id: string }) => item.id);
    expect(listed).toContain(held.body.id);
    expect(listed).not.toContain(loose.body.id);
    expect(listed).not.toContain(elsewhere.body.id);
  });
});

/** Spec 2026-11-03, rule 4: a done task can move its work product on. */
describe("a done task moves its work product", () => {
  let functionId: string;
  let typeId: string;
  let writer: { id: string; apiKey: { token: string } };
  let editor: { id: string };
  beforeEach(async () => {
    writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as typeof writer;
    editor = (await hireAgent(ctx, companyId, { role: "engineer", name: "Editor" })) as typeof editor;
    const teamId = (await createTeam(ctx, companyId)).id;
    const made = await createBusinessFunction(ctx, companyId, { teamId, name: "Articles", slug: "articles", deliverableTypes: [{ key: "article", label: "Article", isDeliverable: true, fields: [] }] });
    functionId = made.id;
    typeId = made.deliverableTypes[0]!.id;
  });
  const wp = async (id: string) => (await ctx.db.select().from(workProducts).where(eq(workProducts.id, id)))[0]!;

  it("an agent's done on the last open task moves the work product to the next stage, and starts the task written for its owner", async () => {
    const stages = await stagesForType(ctx, companyId, typeId, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "review", name: "Review", ownerAgentId: editor.id }, { key: "published", name: "Published" }]);
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Agent memory" });
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task!.id)).id);
    expect((await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Review the draft of Agent memory", description: "Check each number.", workProductId: workProduct.id, stageKey: "review" }, key)).status).toBe(201);
    expect((await ctx.request("PATCH", `${base()}/${task!.id}`, { status: "done", resolution: "Drafted." }, key)).status).toBe(200);
    expect((await wp(workProduct.id)).stageId).toBe(stages.get("review"));
    const opened = (await ctx.db.select().from(tasksTable).where(eq(tasksTable.workProductId, workProduct.id))).find((row) => row.id !== task!.id);
    expect(opened).toMatchObject({ title: "Review the draft of Agent memory", createdByKind: "agent", createdById: writer.id, assigneeKind: "agent", assigneeId: editor.id, workProductStageId: stages.get("review"), status: "todo" });
  });

  it("with no hold rule, the done of the last task sends a PRODUCES work product out", async () => {
    await stagesForType(ctx, companyId, typeId, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "published", name: "Published" }]);
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Agent memory" });
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task!.id)).id);
    expect((await ctx.request("PATCH", `${base()}/${task!.id}`, { status: "done" }, key)).status).toBe(200);
    expect((await wp(workProduct.id)).sentOutAt).not.toBeNull();
    expect((await activity(task!.id)).find(([kind, data]) => kind === "status_changed" && (data as { after?: string }).after === "done")?.[1]).toMatchObject({ after: "done", sentOut: true });
  });

  it("a second open task of the work product holds it in its stage", async () => {
    const stages = await stagesForType(ctx, companyId, typeId, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "published", name: "Published" }]);
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Agent memory" });
    const extra = await post({ title: "Find a second source", workProductId: workProduct.id });
    expect((await patch(task!.id, { status: "done" })).res.status).toBe(200);
    expect((await wp(workProduct.id)).stageId).toBe(stages.get("draft"));
    expect((await patch(extra.body.id, { status: "done" })).res.status).toBe(200);
    expect((await wp(workProduct.id)).stageId).toBe(stages.get("published"));
  });

  it("with two forward transitions, the done moves nothing and wakes the stage owner to choose", async () => {
    const stages = await stagesForType(
      ctx,
      companyId,
      typeId,
      [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "review", name: "Review", ownerAgentId: editor.id }, { key: "published", name: "Published" }],
      [["draft", "published"]],
    );
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId, title: "Agent memory" });
    expect((await patch(task!.id, { status: "done" })).res.status).toBe(200);
    expect((await wp(workProduct.id)).stageId).toBe(stages.get("draft"));
    const choices = (await wakesFor(ctx, companyId, writer.id)).filter((w) => (w.payload as { workProductChoice?: unknown } | null)?.workProductChoice);
    expect(choices).toHaveLength(1);
    expect(choices[0]).toMatchObject({ taskId: null, reason: "children_completed" });
    expect(choices[0]!.payload).toMatchObject({ workProductChoice: { workProductId: workProduct.id, title: "Agent memory", stage: "Draft", taskId: task!.id } });
    expect(((choices[0]!.payload as { workProductChoice: { options: Array<{ name: string }> } }).workProductChoice.options).map((o) => o.name)).toEqual(["Review", "Published"]);
  });
});

/**
 * Spec 2026-11-03, rule 7: the done of the last task before Published sends the card out, and a rule may hold it.
 * The card goes Draft (the Writer), then Published.
 */
describe("done on the last task of a deliverable", () => {
  let functionId: string;
  let cardTypeId: string;
  let writer: { id: string; apiKey: { token: string } };
  let workProductId: string;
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
    await stagesForType(ctx, companyId, cardTypeId, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "published", name: "Published" }]);
  });
  const holdEveryCard = () => ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every card for my approval before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
  /** The Draft task of a new card. Its done sends the card out. */
  const aCard = async () => {
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId: cardTypeId, title: "Mem0", fields: { competitor: "Mem0" } });
    await ctx.services.documents.create(companyId, { ownerKind: "work_product", ownerId: workProduct.id, key: "deliverable", title: "Battlecard", body: "Final comparison" }, { kind: "user", id: ctx.operator.id });
    workProductId = workProduct.id;
    return task!;
  };
  const sentOutAt = async () => (await ctx.db.select().from(workProducts).where(eq(workProducts.id, workProductId)))[0]!.sentOutAt;

  it("an agent's update_task done is held: the task waits in review on an approve request, and the card stays in", async () => {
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
    expect(await sentOutAt()).toBeNull();
  });

  it("the boss approves, the task is done with the agent's resolution, and the card goes out", async () => {
    await holdEveryCard();
    const card = await aCard();
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, card.id)).id);
    const res = await ctx.request("PATCH", `${base()}/${card.id}`, { status: "done", resolution: "The Mem0 card is ready for the sales team." }, key);
    const requestId = String((await res.json()).error.details.requestId);
    const revisionId = (await ctx.services.workProducts.get(companyId, workProductId)).deliverable?.revisions[0]?.id;
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${requestId}/accept`, { note: "Good.", shownRevision: revisionId })).status).toBe(200);
    const after = await (await ctx.request("GET", `${base()}/${card.id}`)).json();
    expect(after).toMatchObject({ status: "done", resolution: "The Mem0 card is ready for the sales team." });
    expect(after.completedAt).not.toBeNull();
    expect(await sentOutAt()).not.toBeNull();
  });

  it("a change asked on the first stage's task wakes the agent on that task, with the boss's note", async () => {
    await holdEveryCard();
    const card = await aCard();
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, card.id)).id);
    const requestId = String((await (await ctx.request("PATCH", `${base()}/${card.id}`, { status: "done" }, key)).json()).error.details.requestId);
    const revision = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${requestId}/request-change`, { note: "Name the pricing." });
    expect(revision.status, await revision.clone().text()).toBe(200);
    const sentBack = (await wakesFor(ctx, companyId, writer.id)).filter((w) => (w.payload as { sentBack?: unknown } | null)?.sentBack);
    expect(sentBack).toHaveLength(1);
    expect(sentBack[0]?.payload).not.toHaveProperty("requestThreadReplies");
    expect(sentBack[0]).toMatchObject({ taskId: card.id, payload: { sentBack: { interactionId: requestId, taskId: card.id, identifier: card.identifier, note: "Name the pricing." } } });
  });

  it("with no hold rule, an agent's done is done at once", async () => {
    const card = await aCard();
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, card.id)).id);
    const res = await ctx.request("PATCH", `${base()}/${card.id}`, { status: "done" }, key);
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("done");
    expect(await sentOutAt()).not.toBeNull();
  });

  /** An agent cannot take its task off the card to get its done past the hold. `update_task` has no type or function. */
  it("an agent cannot change the type or the function before done, so the hold still holds the card", async () => {
    await holdEveryCard();
    const card = await aCard();
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, card.id)).id);
    for (const body of [{ deliverableTypeId: null }, { businessFunctionId: null }, { waitingOn: "Mem0" }]) {
      const refused = await ctx.request("PATCH", `${base()}/${card.id}`, body, key);
      expect(refused.status, JSON.stringify(body)).toBe(403);
    }
    expect((await ctx.request("PATCH", `${base()}/${card.id}`, { status: "done" }, key)).status).toBe(409);
    expect((await (await ctx.request("GET", `${base()}/${card.id}`)).json()).workProductId).toBe(workProductId);
  });

  it("an agent cannot close a task while the boss owes an answer on it", async () => {
    const own = (await createTask(ctx, companyId, { title: "What is the channel about?", assignee: { kind: "agent", id: writer.id } })) as { id: string };
    await ctx.db.transaction((tx) => ctx.services.interactions.raiseSetupWithin(tx, companyId, own.id, { kind: "questions", title: "What is the channel about?", payload: { questions: [{ id: "answer", prompt: "What is the channel about?", selectionMode: "single", required: true, allowOther: true, options: [] }] } }));
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, own.id)).id);
    for (const status of ["cancelled", "done"]) {
      const refused = await ctx.request("PATCH", `${base()}/${own.id}`, { status }, key);
      expect(refused.status, status).toBe(409);
      expect((await refused.json()).error.message).toBe("This task waits on the boss. You cannot close it.");
    }
    expect((await (await ctx.request("GET", `${base()}/${own.id}`)).json()).status).not.toBe("cancelled");
    // The person may still close it. The close withdraws the request, so Waiting on you no longer lists it.
    expect((await patch(own.id, { status: "cancelled" })).res.status).toBe(200);
    const requests = (await (await ctx.request("GET", `${base()}/${own.id}/interactions`)).json()) as { items: Array<{ status: string }> };
    expect(requests.items.map((item) => item.status)).toEqual(["withdrawn"]);
  });

  it("closing a task withdraws its pending requests, and Waiting on you leaves them out", async () => {
    const card = await aCard();
    const request = await ctx.db.transaction((tx) => seedApproval(ctx, tx, companyId, card.id, { title: "Post the card" }, { kind: "agent", id: writer.id }));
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

  it("owner completion waits for the configured delivery review", async () => {
    await holdEveryCard();
    const card = await aCard();
    const { res, body } = await patch(card.id, { status: "done" });
    expect(res.status).toBe(409);
    expect(body.error.code).toBe("held");
    expect(await sentOutAt()).toBeNull();
  });
});

describe("a filer creates its team's work product without the delegation claim", () => {
  type Hired = { id: string; apiKey: { token: string } };
  let cardTypeId: string;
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
    cardTypeId = made.deliverableTypes[0]!.id;
    // The catalog hire stamps the role key. Both agents hold the filer's role, so only the team decides below.
    await ctx.db.update(agentsTable).set({ solutionRoleKey: "writer" }).where(eq(agentsTable.companyId, companyId));
    await noDelegation(writer.id);
    await noDelegation(outsider.id);
  });

  it("the same filer files a plain task and gets 403", async () => {
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Research Mem0" }, await keyOf(writer));
    expect(res.status).toBe(403);
    expect((await res.json()).error.details).toMatchObject({ code: "missing_claim", claim: "delegation:tasks:create" });
  });

  /** Spec 2026-11-03: a task has no type. Every agent's typed create is refused first, and the refusal names the tool. */
  it("refuses a task with a type for the filer and for an agent of another team, and names create_work_product", async () => {
    for (const [agent, body] of [[writer, { assigneeAgentId: outsider.id }], [outsider, {}]] as const) {
      const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Mem0 battlecard", deliverableTypeId: cardTypeId, fields: { competitor: "Mem0" }, ...body }, await keyOf(agent));
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toContain("create_work_product");
    }
  });

  it("lets the filer create the work product with no delegation claim, and refuses an agent of another team", async () => {
    const mine = await ctx.request("POST", "/api/v1/agents/me/work-products", { typeId: cardTypeId, title: "Mem0 battlecard", fields: { competitor: "Mem0" } }, await keyOf(writer));
    expect(mine.status, await mine.clone().text()).toBe(201);
    const theirs = await ctx.request("POST", "/api/v1/agents/me/work-products", { typeId: cardTypeId, title: "Zep battlecard", fields: { competitor: "Zep" } }, await keyOf(outsider));
    expect(theirs.status).toBe(403);
  });
});

/**
 * Part 4, Task 4.5: work nobody asked for names its number.
 *
 * An agent that starts a root task on its own names the measure it moves, once its function has a north star. A
 * child of somebody's task, a deliverable filing and a task from a run with no task need none.
 */
describe("a root task an agent starts on its own", () => {
  let lead: { id: string; apiKey: { token: string } };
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
    fnId = fn.id;
    measureId = (await ctx.services.facts.define(companyId, fn.id, MeasureDefine.parse({ key: "video-views", name: "Video views", source: "agent", from: "YouTube Studio" }))).id;
    await ctx.services.facts.define(companyId, fn.id, MeasureDefine.parse({ key: "watch-time", name: "Watch time", source: "agent", from: "YouTube Studio" }));
    await ctx.services.northStars.set(companyId, fn.id, { statement: "More people watch the channel.", body: null, measureKeys: ["video-views"] }, { kind: "user", id: ctx.operator.id });
    key = boundAgent(lead.apiKey.token, (await startRun(ctx, companyId, lead.id, null)).id);
  });

  const create = (body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/tasks", body, key);

  it("is refused without moves, and the refusal gives each key that moves takes", async () => {
    const res = await create({ title: "Try a new format", parentTaskId: null });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatchObject({ message: "Name the number this moves. Give moves one of these keys: video-views, watch-time.", details: { field: "moves", measureKeys: ["video-views", "watch-time"] } });
  });

  it("needs no moves while its function has no north star", async () => {
    await ctx.db.update(northStarsTable).set({ status: "ended" }).where(eq(northStarsTable.businessFunctionId, fnId));
    const res = await create({ title: "Research the field", parentTaskId: null });
    expect(res.status, await res.clone().text()).toBe(201);
    expect((await res.json()).movesMeasureId).toBeNull();
  });

  it("is refused with a key its function does not report, and the refusal gives each key that moves takes", async () => {
    const res = await create({ title: "Try a new format", moves: "subscribers" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatchObject({ message: "Your function reports no number called subscribers. Give moves one of these keys: video-views, watch-time.", details: { field: "moves" } });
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

  it("needs no moves as a child of the boss's task", async () => {
    const asked = await createTask(ctx, companyId, { title: "Plan the week", assignee: { kind: "agent", id: lead.id } });
    const res = await create({ title: "Draft Monday", parentTaskId: asked.id });
    expect(res.status).toBe(201);
    expect((await res.json()).movesMeasureId).toBeNull();
  });
});
