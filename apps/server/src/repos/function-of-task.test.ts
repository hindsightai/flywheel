import { eq } from "drizzle-orm";
import { agents, businessFunctions, tasks } from "@hindsight-os/db";
import { createCompany } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { functionOfTask } from "./function-of-task";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  // Its own database: a pick holds the company row lock across one long transaction.
  ctx = await createTestContext({}, { databaseSuffix: "function_of_task" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const pick = () => ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "GG", variables: {} }, { kind: "user", id: ctx.operator.id });

describe("the function a task works for", () => {
  it("finds it through the work item a BEGINS task is linked to", async () => {
    const made = await pick();
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId)).orderBy(tasks.createdAt);
    const found = await functionOfTask(ctx.db, companyId, task!.id);
    expect(found).toMatchObject({ functionId: made.businessFunctionId, pipelineId: made.pipelineId });
    expect(found?.caseIdentifier).toMatch(/^CASE-\d+$/);
    // Only the type the entry sends out. A type the function only tracks is never a deliverable.
    expect(found?.deliverables.map((d) => [d.label, d.completedBy, d.filedBy])).toEqual([["Short video", "publish", "editor"]]);
  });

  it("finds it through the routine a routine task came from", async () => {
    const made = await pick();
    await ctx.db.update(businessFunctions).set({ status: "running" }).where(eq(businessFunctions.id, made.businessFunctionId));
    const run = await ctx.services.routines.runNow(companyId, made.routineIds[0]!, { kind: "user", id: ctx.operator.id });
    const found = await functionOfTask(ctx.db, companyId, run.taskId!);
    expect(found).toMatchObject({ functionId: made.businessFunctionId, caseId: null });
  });

  /** A task filed by hand for a team agent carries the team's documents, because the agent's team owns one function. */
  it("finds it through the assignee's team when the task has no work item and no routine", async () => {
    const made = await pick();
    const [writer] = await ctx.db.select().from(agents).where(eq(agents.teamId, made.teamId)).limit(1);
    const task = await ctx.services.tasks.create(
      companyId,
      { title: "Write the first cards", description: "", status: "todo", priority: 0, assignee: { kind: "agent", id: writer!.id }, parentTaskId: null, projectId: null, dueDate: null },
      { kind: "user", id: ctx.operator.id },
    );
    expect(await functionOfTask(ctx.db, companyId, task.id)).toMatchObject({ functionId: made.businessFunctionId, pipelineId: made.pipelineId, caseId: null });
  });

  it("answers null for a task under no function", async () => {
    const task = await ctx.services.tasks.create(companyId, { title: "Loose", description: "", status: "todo", priority: 0, assignee: null, parentTaskId: null, projectId: null, dueDate: null }, { kind: "user", id: ctx.operator.id });
    expect(await functionOfTask(ctx.db, companyId, task.id)).toBeNull();
  });
});
