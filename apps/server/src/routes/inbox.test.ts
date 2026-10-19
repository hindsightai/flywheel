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
const me = () => ({ kind: "user", id: ctx.operator.id });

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

describe("hires waiting for approval", () => {
  const asAgent = (agent: { apiKey: { token: string } }) => ({ authorization: `Bearer ${agent.apiKey.token}` });

  it("lists pending hires with the agent that asked, and awaitingYou counts them", async () => {
    const ceo = await hireAgent(ctx, companyId, { role: "ceo" });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/agents`, { role: "engineer" }, asAgent(ceo))).status).toBe(201);
    const body = await inbox();
    expect(body.hires).toHaveLength(1);
    expect(body.hires[0]).toMatchObject({ agent: { name: "Engineer", status: "pending_approval" }, requestedBy: { id: ceo.id, name: "CEO" } });
    // The charter the CEO wrote travels with the hire, so the operator can see what they are approving without navigating.
    expect(typeof body.hires[0].agent.charter).toBe("string");
    const overview = await (await ctx.request("GET", `/api/v1/companies/${companyId}/overview`)).json();
    expect(overview.awaitingYou).toBe(1);
  });

  it("drops a hire from the inbox once it is approved or declined", async () => {
    const ceo = await hireAgent(ctx, companyId, { role: "ceo" });
    const a = await (await ctx.request("POST", `/api/v1/companies/${companyId}/agents`, { name: "Ada" }, asAgent(ceo))).json();
    const b = await (await ctx.request("POST", `/api/v1/companies/${companyId}/agents`, { name: "Bea" }, asAgent(ceo))).json();
    expect((await inbox()).hires).toHaveLength(2);
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${a.id}/approve`);
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${b.id}/decline`);
    expect((await inbox()).hires).toEqual([]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/overview`)).json()).awaitingYou).toBe(0);
  });
});
