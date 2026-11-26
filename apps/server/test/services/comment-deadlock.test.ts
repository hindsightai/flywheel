import { and, eq, sql } from "drizzle-orm";
import { agentWakeupRequests } from "@hindsight-os/db";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Run six, fault 6: `hos_add_comment` answered 500, "deadlock detected", twice.
 *
 * The comment's insert holds a key-share lock on its task. The comment then folds its wake into the agent's pending
 * wake and waits for that row. The scheduler, or a second comment, held the pending wake and waited for the task
 * row. Postgres killed the comment. The fix: the comment never waits for a pending wake another transaction holds.
 * It files a wake of its own.
 *
 * The test holds the pending wake the way the scheduler's claim does, and then asks for the task row, as the
 * scheduler's blockers do. Without the fix the comment waits on the wake and the hold waits on the comment.
 */
let ctx: TestContext;
let companyId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "commentlock", freshDatabase: true });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

describe("a comment and a held wake", () => {
  it("files the comment while another transaction holds the agent's pending wake and waits for the task", async () => {
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "W" });
    const task = (await createTask(ctx, companyId, { title: "Zep card", assignee: { kind: "agent", id: writer.id }, status: "todo" })) as { id: string };
    const comment = (body: string) => ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body });
    expect((await comment("First.")).status).toBe(201);
    const pendingOf = () => ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.taskId, task.id), eq(agentWakeupRequests.status, "pending")));
    const [pending] = await pendingOf();
    expect(pending).toBeDefined();

    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let holding!: () => void;
    const held = new Promise<void>((resolve) => (holding = resolve));
    const hold = ctx.db.transaction(async (tx) => {
      await tx.execute(sql`select id from ${agentWakeupRequests} where id = ${pending!.id} for update`);
      holding();
      await released;
      // The scheduler's blockers lock the task next.
      await tx.execute(sql`select id from hindsight_os.tasks where id = ${task.id} for update`);
    });
    await held;
    const second = comment("Second.");
    // The comment answers while the wake is held. Before the fix it waited here until the hold gave up.
    const answered = await Promise.race([second.then((res) => res.status), new Promise<string>((resolve) => setTimeout(() => resolve("waited"), 3_000))]);
    release();
    await hold;
    expect(answered).toBe(201);
    expect((await second).status).toBe(201);
  });
});
