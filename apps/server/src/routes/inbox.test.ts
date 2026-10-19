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
});
