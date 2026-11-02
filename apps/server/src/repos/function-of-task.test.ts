import { and, asc, eq } from "drizzle-orm";
import { agents, businessFunctions, tasks } from "@hindsight-os/db";
import { TaskCreate, TaskPatch } from "@hindsight-os/shared";
import { createCompany } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { deliverableOfTask, functionOfTask } from "./function-of-task";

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
  /** Part 3, Task 3.5: a task's function is its own `businessFunctionId`. */
  it("finds it on the task itself, for a setup task", async () => {
    const made = await pick();
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.companyId, companyId)).orderBy(tasks.createdAt);
    expect(task!.businessFunctionId).toBe(made.businessFunctionId);
    const found = await functionOfTask(ctx.db, companyId, task!.id);
    expect(found).toMatchObject({ functionId: made.businessFunctionId, pipelineId: made.pipelineId });
    // Task 3.9: the function names no case.
    expect(found).not.toHaveProperty("caseIdentifier");
    // Only the type the entry sends out. A type the function only tracks is never a deliverable.
    expect(found?.deliverables.map((d) => [d.label, d.completedBy, d.filedBy])).toEqual([["Short video", "publish", "editor"]]);
  });

  it("finds it on a task a routine made, which carries the routine's function", async () => {
    const made = await pick();
    await ctx.db.update(businessFunctions).set({ status: "running", planAcceptedAt: new Date() }).where(eq(businessFunctions.id, made.businessFunctionId));
    const run = await ctx.services.routines.runNow(companyId, made.routineIds[0]!, { kind: "user", id: ctx.operator.id });
    const [row] = await ctx.db.select().from(tasks).where(eq(tasks.id, run.taskId!));
    expect(row!.businessFunctionId).toBe(made.businessFunctionId);
    const found = await functionOfTask(ctx.db, companyId, run.taskId!);
    expect(found).toMatchObject({ functionId: made.businessFunctionId });
  });

  it("finds it through the routine when the task names no function", async () => {
    const made = await pick();
    await ctx.db.update(businessFunctions).set({ status: "running", planAcceptedAt: new Date() }).where(eq(businessFunctions.id, made.businessFunctionId));
    const run = await ctx.services.routines.runNow(companyId, made.routineIds[0]!, { kind: "user", id: ctx.operator.id });
    await ctx.db.update(tasks).set({ businessFunctionId: null }).where(eq(tasks.id, run.taskId!));
    expect(await functionOfTask(ctx.db, companyId, run.taskId!)).toMatchObject({ functionId: made.businessFunctionId });
  });

  it("finds it on a task filed with a function, and on a child that names none", async () => {
    const made = await pick();
    const operator = { kind: "user", id: ctx.operator.id } as const;
    const parent = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Plan the week", businessFunctionId: made.businessFunctionId }), operator);
    const child = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Draft Monday", parentTaskId: parent.id }), operator);
    expect(child.businessFunctionId).toBe(made.businessFunctionId);
    expect(await functionOfTask(ctx.db, companyId, parent.id)).toMatchObject({ functionId: made.businessFunctionId });
    expect(await functionOfTask(ctx.db, companyId, child.id)).toMatchObject({ functionId: made.businessFunctionId });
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
    expect(await functionOfTask(ctx.db, companyId, task.id)).toMatchObject({ functionId: made.businessFunctionId, pipelineId: made.pipelineId });
  });

  it("answers null for a task under no function", async () => {
    const task = await ctx.services.tasks.create(companyId, { title: "Loose", description: "", status: "todo", priority: 0, assignee: null, parentTaskId: null, projectId: null, dueDate: null }, { kind: "user", id: ctx.operator.id });
    expect(await functionOfTask(ctx.db, companyId, task.id)).toBeNull();
  });

  /**
   * Task 6.6, B14: the function's counts, as the server takes them.
   *
   * Three battlecard tasks are done. The setup tasks of the install are not battlecards, so the count is three.
   */
  it("carries the counts the server takes for the function", async () => {
    const operator = { kind: "user", id: ctx.operator.id } as const;
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Watch competitors", variables: {} }, operator);
    const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    const found = await functionOfTask(ctx.db, companyId, (await firstTaskOf(made.businessFunctionId))!);
    const battlecard = found!.deliverables[0]!.id;
    for (const title of ["Paperclip", "Letta", "Zep"]) {
      const card = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title, businessFunctionId: fn!.id, deliverableTypeId: battlecard, fields: { competitor: title, "what-changed": "Pricing" } }), operator);
      await ctx.services.tasks.patch(companyId, card.id, TaskPatch.parse({ status: "done" }), operator);
    }
    const again = await functionOfTask(ctx.db, companyId, (await firstTaskOf(made.businessFunctionId))!);
    expect(again?.counts).toEqual([
      { name: "Battlecards published", value: 3, unit: "count" },
      { name: "Battlecards approved with no change", value: 0, unit: "percent" },
      { name: "Days from a change to a published card", value: 0, unit: "count" },
    ]);
  });
});

/** Task 3.9: the prompt names the task's type, fields, stage and resolution. */
describe("the deliverable a task is", () => {
  it("answers the type, the fields, the stage and the resolution of a deliverable task, and null for a plain task", async () => {
    const operator = { kind: "user", id: ctx.operator.id } as const;
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Watch competitors", variables: {} }, operator);
    const found = await functionOfTask(ctx.db, companyId, (await firstTaskOf(made.businessFunctionId))!);
    const battlecard = found!.deliverables[0]!;
    const card = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Mem0", businessFunctionId: made.businessFunctionId, deliverableTypeId: battlecard.id, fields: { competitor: "Mem0", "what-changed": "Pricing" } }), operator);
    expect(await deliverableOfTask(ctx.db, companyId, card.id)).toMatchObject({ typeId: battlecard.id, label: battlecard.label, sendsOut: true, fields: { competitor: "Mem0", "what-changed": "Pricing" }, resolution: null });

    const plain = await ctx.services.tasks.create(companyId, { title: "Loose", description: "", status: "todo", priority: 0, assignee: null, parentTaskId: null, projectId: null, dueDate: null }, operator);
    expect(await deliverableOfTask(ctx.db, companyId, plain.id)).toBeNull();
  });
});

/** The first task that names the function: the first path `functionOfTask` takes. */
async function firstTaskOf(functionId: string): Promise<string | undefined> {
  const [row] = await ctx.db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, functionId))).orderBy(asc(tasks.createdAt)).limit(1);
  return row?.id;
}
