import { eq } from "drizzle-orm";
import { agents, businessFunctions, caseTaskLinks, cases, tasks } from "@hindsight-os/db";
import { CaseCreate } from "@hindsight-os/shared";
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

  /**
   * Task 6.6, B14: the function's counts, as the server takes them.
   *
   * Three battlecards are published and two setup questions are answered. The count is of battlecards only.
   */
  it("carries the counts the server takes for the function", async () => {
    const operator = { kind: "user", id: ctx.operator.id } as const;
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Watch competitors", variables: {} }, operator);
    const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    const found = await functionOfTask(ctx.db, companyId, (await firstLinkedTask(made.businessFunctionId))!);
    const battlecard = found!.deliverables[0]!.id;
    for (const title of ["Paperclip", "Letta", "Zep"]) {
      const card = await ctx.services.pipelines.createCase(companyId, CaseCreate.parse({ title, businessFunctionId: fn!.id, deliverableTypeId: battlecard, fields: { competitor: title, "what-changed": "Pricing" } }), operator);
      await ctx.services.pipelines.resolve(companyId, card.id, "Published", operator);
    }
    const again = await functionOfTask(ctx.db, companyId, (await firstLinkedTask(made.businessFunctionId))!);
    expect(again?.counts).toEqual([
      { name: "Battlecards published", value: 3, unit: "count" },
      { name: "Battlecards approved with no change", value: 0, unit: "percent" },
      { name: "Days from a change to a published card", value: 0, unit: "count" },
    ]);
  });
});

/** A task linked to one of the function's work items: the first path `functionOfTask` takes. */
async function firstLinkedTask(functionId: string): Promise<string | undefined> {
  const [row] = await ctx.db.select({ taskId: caseTaskLinks.taskId }).from(caseTaskLinks).innerJoin(cases, eq(cases.id, caseTaskLinks.caseId)).where(eq(cases.businessFunctionId, functionId)).limit(1);
  return row?.taskId;
}
