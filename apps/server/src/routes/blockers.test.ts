import { createCompany, createTask, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { createBlockerService } from "../services/blockers";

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

describe("GET .../tasks/{id}/blockers, the blocked list filter, and inbox groups", () => {
  it("lists blocker history newest first and filters the task list to blocked tasks", async () => {
    const blockers = createBlockerService({ db: ctx.db });
    const a = await createTask(ctx, companyId, { title: "A" });
    await createTask(ctx, companyId, { title: "B" });
    await blockers.block(ctx.db, { companyId, taskId: a.id, cause: "throttled", params: {} });
    await blockers.clear(ctx.db, { companyId, taskId: a.id, resolvedBy: "wake_admitted" });
    await blockers.block(ctx.db, { companyId, taskId: a.id, cause: "slot_full", params: {} });
    const history = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${a.id}/blockers`)).json();
    expect(history.items.map((b: { cause: string; resolvedBy: string | null }) => [b.cause, b.resolvedBy])).toEqual([
      ["slot_full", null],
      ["throttled", "wake_admitted"],
    ]);
    const list = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks?blocked=true`)).json();
    expect(list.items.map((t: { title: string }) => t.title)).toEqual(["A"]);
  });

  it("groups the inbox: needs_you for operator-only causes, waiting for runtime causes, review and assignment as before", async () => {
    const blockers = createBlockerService({ db: ctx.db });
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const needs = await createTask(ctx, companyId, { title: "Needs", assignee: { kind: "agent", id: agent.id }, status: "in_progress" });
    const waits = await createTask(ctx, companyId, { title: "Waits", assignee: { kind: "agent", id: agent.id }, status: "in_progress" });
    const review = await createTask(ctx, companyId, { title: "Review", status: "in_review" });
    const mine = await createTask(ctx, companyId, { title: "Mine", assignee: { kind: "user", id: ctx.operator.id }, status: "todo" });
    await blockers.block(ctx.db, { companyId, taskId: needs.id, cause: "retry_exhausted", params: { attempts: 3 } });
    await blockers.block(ctx.db, { companyId, taskId: waits.id, cause: "deferred", params: {} });
    const inbox = await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json();
    expect(inbox.items.map((i: { task: { id: string }; reason: string }) => [i.task.id, i.reason])).toEqual([
      [needs.id, "needs_you"],
      [review.id, "awaiting_review"],
      [mine.id, "assigned_to_you"],
      [waits.id, "waiting"],
    ]);
    expect(inbox.items[0].task.blockedReason.code).toBe("retry_exhausted");
  });
});
