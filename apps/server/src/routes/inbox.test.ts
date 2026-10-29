import { createCompany, createTask, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const inbox = async () => (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json();
const me = () => ({ kind: "user" as const, id: ctx.operator.id });

describe("GET .../inbox", () => {
  it("lists open tasks assigned to the current user as assigned_to_you, excluding done, cancelled, and other assignees", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const mine = await createTask(ctx, companyId, { title: "Mine", assignee: me(), status: "todo" });
    await createTask(ctx, companyId, { title: "Done", assignee: me(), status: "done" });
    await createTask(ctx, companyId, { title: "Cancelled", assignee: me(), status: "cancelled" });
    await createTask(ctx, companyId, { title: "Agent's", assignee: { kind: "agent", id: agent.id }, status: "in_progress" });
    await createTask(ctx, companyId, { title: "Nobody's", status: "triage" });
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items.map((i: { task: { title: string }; reason: string }) => [i.task.title, i.reason])).toEqual([["Mine", "assigned_to_you"]]);
    expect(body.items[0].task).toEqual(mine);
    // P3 added the decisions beside the task groups; nothing here waits on an answer, so the list is empty.
    expect(body.decisions).toEqual([]);
  });

  it("includes every in_review task regardless of assignee as awaiting_review, which wins when both reasons apply", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    await createTask(ctx, companyId, { title: "Agent review", assignee: { kind: "agent", id: agent.id }, status: "in_review" });
    await createTask(ctx, companyId, { title: "Unassigned review", status: "in_review" });
    await createTask(ctx, companyId, { title: "Mine review", assignee: me(), status: "in_review" });
    const body = await inbox();
    expect(body.items.map((i: { task: { title: string }; reason: string }) => [i.task.title, i.reason])).toEqual([
      ["Mine review", "awaiting_review"],
      ["Unassigned review", "awaiting_review"],
      ["Agent review", "awaiting_review"],
    ]);
  });

  it("orders review first, then by priority with none last, then newest, and 404s for an unknown company", async () => {
    await createTask(ctx, companyId, { title: "Low", assignee: me(), priority: 4 });
    await createTask(ctx, companyId, { title: "None", assignee: me(), priority: 0 });
    await createTask(ctx, companyId, { title: "Urgent", assignee: me(), priority: 1 });
    await createTask(ctx, companyId, { title: "Review", status: "in_review", priority: 4 });
    await createTask(ctx, companyId, { title: "Newest", assignee: me(), priority: 1 });
    const body = await inbox();
    expect(body.items.map((i: { task: { title: string } }) => i.task.title)).toEqual(["Review", "Newest", "Urgent", "Low", "None"]);
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/inbox`)).status).toBe(404);
  });

  it("is unread until PUT .../read, unread again after new activity, and counts unread items", async () => {
    const mine = await createTask(ctx, companyId, { title: "Mine", assignee: me() });
    const review = await createTask(ctx, companyId, { title: "Review", status: "in_review" });
    let body = await inbox();
    expect(body.items.map((i: { task: { title: string }; unread: boolean }) => [i.task.title, i.unread])).toEqual([
      ["Review", true],
      ["Mine", true],
    ]);
    expect(body.unreadCount).toBe(2);
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/tasks/${mine.id}/read`)).status).toBe(204);
    body = await inbox();
    expect(body.items.find((i: { task: { id: string } }) => i.task.id === mine.id).unread).toBe(false);
    expect(body.unreadCount).toBe(1);
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${mine.id}/comments`, { body: "Ping" });
    body = await inbox();
    expect(body.items.find((i: { task: { id: string } }) => i.task.id === mine.id).unread).toBe(true);
    expect(body.unreadCount).toBe(2);
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/tasks/${review.id}/read`)).status).toBe(204);
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/tasks/${review.id}/read`)).status).toBe(204); // idempotent
    expect((await inbox()).unreadCount).toBe(1);
  });

  it("dismisses a task on POST .../dismiss until new activity brings it back, and the overview follows", async () => {
    const mine = await createTask(ctx, companyId, { title: "Mine", assignee: me() });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${mine.id}/dismiss`)).status).toBe(204);
    expect((await inbox()).items).toEqual([]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/overview`)).json()).awaitingYou).toBe(0);
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${mine.id}`, { priority: 1 });
    const body = await inbox();
    expect(body.items.map((i: { task: { title: string } }) => i.task.title)).toEqual(["Mine"]);
    expect(body.items[0].unread).toBe(true);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/overview`)).json()).awaitingYou).toBe(1);
  });

  it("404s read and dismiss for an unknown task, a task of another company, and an unknown company, and 400s a malformed id", async () => {
    const mine = await createTask(ctx, companyId, { title: "Mine", assignee: me() });
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/tasks/${UNKNOWN_ID}/read`)).status).toBe(404);
    expect((await ctx.request("POST", `/api/v1/companies/${other}/tasks/${mine.id}/dismiss`)).status).toBe(404);
    expect((await ctx.request("PUT", `/api/v1/companies/${UNKNOWN_ID}/tasks/${mine.id}/read`)).status).toBe(404);
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/tasks/nope/read`)).status).toBe(400);
  });
});
/**
 * The Boss's inbox is what is waiting on him.
 *
 * It took every in_review task whoever it belonged to. A company fifteen minutes old showed him eight finished
 * deliverables to check, every one of them already with the Chief of Staff who reviews her team's work.
 */
describe("work in review", () => {
  it("leaves out work the agent's own chain reviews, and keeps work nobody above it reviews", async () => {
    const c = (await createCompany(ctx, { name: "Review Inbox", slug: "review-inbox" })) as { id: string };
    const supervisorAgent = (await hireAgent(ctx, c.id, { role: "supervisor", name: "Nia Brand" })) as { id: string };
    const hire = (await hireAgent(ctx, c.id, { role: "researcher", name: "Dendrology Lead", reportsToAgentId: supervisorAgent.id })) as { id: string };

    const theirs = await (await ctx.request("POST", `/api/v1/companies/${c.id}/tasks`, { title: "Forty species accounts", assignee: { kind: "agent", id: hire.id } })).json();
    await ctx.request("PATCH", `/api/v1/companies/${c.id}/tasks/${theirs.id}`, { status: "in_review" });
    // Nobody is above this one, so its work is the Boss's to read.
    const lone = (await hireAgent(ctx, c.id, { role: "researcher", name: "Lone Researcher", reportsToAgentId: null })) as { id: string };
    const mine = await (await ctx.request("POST", `/api/v1/companies/${c.id}/tasks`, { title: "A call only the Boss makes", assignee: { kind: "agent", id: lone.id } })).json();
    await ctx.request("PATCH", `/api/v1/companies/${c.id}/tasks/${mine.id}`, { status: "in_review" });

    const items = (await (await ctx.request("GET", `/api/v1/companies/${c.id}/inbox`)).json()).items as { task: { id: string } }[];
    expect(items.map((row) => row.task.id)).not.toContain(theirs.id);
    expect(items.map((row) => row.task.id)).toContain(mine.id);
  });
});
/**
 * A minute after a team started work, the Boss's inbox held ten rows reading "Waiting on SWTT-2", "Waiting on
 * STRK-3", "Print Production is busy" — the normal state of a company with a dependency ladder, none of it
 * waiting on him.
 */
describe("a blocked task", () => {
  it("reaches the inbox when a person must clear it, and stays off it when another task must", async () => {
    const c = (await createCompany(ctx, { name: "Ladder", slug: "ladder" })) as { id: string };
    const agent = (await hireAgent(ctx, c.id, { role: "researcher", name: "Reader" })) as { id: string };
    const waiting = await createTask(ctx, c.id, { title: "Second rung", assignee: { kind: "agent", id: agent.id } });
    const mine = await createTask(ctx, c.id, { title: "Needs a person", assignee: { kind: "agent", id: agent.id } });
    await ctx.services.blockers.block(null, { companyId: c.id, taskId: waiting.id, cause: "dependency", params: { agent: "Reader", blocker: "LADDER-1" } });
    await ctx.services.blockers.block(null, { companyId: c.id, taskId: mine.id, cause: "question_pending", params: { agent: "Reader" } });

    const items = (await (await ctx.request("GET", `/api/v1/companies/${c.id}/inbox`)).json()).items as { task: { id: string } }[];
    expect(items.map((row) => row.task.id)).not.toContain(waiting.id);
    expect(items.map((row) => row.task.id)).toContain(mine.id);
  });
});


/**
 * What is stopped behind a row, and how long it has been the person's.
 *
 * On a live company one inbox row read "Print, cut, fold, and inspect the numbered proof" and nothing else.
 * Four tasks waited on it, the company had nothing to run for six hours, and the row's age was the time since
 * the last comment, so answering made it read "1m" again.
 */
describe("what a row says about the work behind it", () => {
  it("counts the open tasks stopped behind it, through both a relation and a written blocker, and stops at done", async () => {
    const c = (await createCompany(ctx, { name: "Chain", slug: "chain" })) as { id: string };
    const agent = (await hireAgent(ctx, c.id, { role: "researcher", name: "Reader" })) as { id: string };
    const mine = await createTask(ctx, c.id, { title: "Needs a person", assignee: me() });
    const next = await createTask(ctx, c.id, { title: "Second rung", assignee: { kind: "agent", id: agent.id } });
    const last = await createTask(ctx, c.id, { title: "Third rung", assignee: { kind: "agent", id: agent.id } });
    const finished = await createTask(ctx, c.id, { title: "Already done", assignee: { kind: "agent", id: agent.id } });

    // The first edge an agent draws: a relation on the task.
    await ctx.request("POST", `/api/v1/companies/${c.id}/tasks/${mine.id}/relations`, { relatedTaskId: next.id, kind: "blocks" });
    // The second: the identifier it writes when it stops its own work. CHAIN-2 is `next`.
    await ctx.services.blockers.block(null, { companyId: c.id, taskId: last.id, cause: "dependency", params: { agent: "Reader", blocker: "CHAIN-2" } });
    await ctx.services.blockers.block(null, { companyId: c.id, taskId: finished.id, cause: "dependency", params: { agent: "Reader", blocker: "CHAIN-2" } });
    await ctx.request("PATCH", `/api/v1/companies/${c.id}/tasks/${finished.id}`, { status: "done" });

    const items = (await (await ctx.request("GET", `/api/v1/companies/${c.id}/inbox`)).json()).items as { task: { id: string }; stoppedBehind: number }[];
    const row = items.find((i) => i.task.id === mine.id);
    // Two rungs, not three: the finished one is not stopped on anything.
    expect(row?.stoppedBehind).toBe(2);
  });

  it("ages the row from when an agent handed it over, and drops that age once the person answers", async () => {
    const c = (await createCompany(ctx, { name: "Handover", slug: "handover" })) as { id: string };
    const agent = (await hireAgent(ctx, c.id, { role: "researcher", name: "Reader" })) as { id: string };
    const mine = (await createTask(ctx, c.id, { title: "Print the proof", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    await ctx.services.tasks.patch(c.id, mine.id, { assignee: me() }, { kind: "agent" as const, id: agent.id });

    const read = async () => {
      const items = (await (await ctx.request("GET", `/api/v1/companies/${c.id}/inbox`)).json()).items as { task: { id: string }; waitingSince: string | null }[];
      return items.find((i) => i.task.id === mine.id);
    };
    expect((await read())?.waitingSince).toEqual(expect.any(String));

    await ctx.request("POST", `/api/v1/companies/${c.id}/tasks/${mine.id}/comments`, { body: "I have no printer. Publish without it." });
    // The person answered last, so the wait is no longer theirs and the row goes back to the task's own age.
    expect((await read())?.waitingSince).toBeNull();
  });
});
