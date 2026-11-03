import { and, asc, eq } from "drizzle-orm";
import { agents, businessFunctions, deliverableTypes, newId, pipelineStages, rules, tasks } from "@hindsight-os/db";
import { TaskCreate, TaskPatch } from "@hindsight-os/shared";
import { aWorkProduct, createCompany, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { deliverableOfTask, deliverableTypesOfTeam, filesTypeOfItsTeam, functionOfTask, scopeOfCall } from "./function-of-task";
import { listActiveRules } from "./rules";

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
    // The counts still read the type on the task until Task 7 of the work products plan moves them to work products.
    for (const title of ["Paperclip", "Letta", "Zep"]) {
      const card = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title, businessFunctionId: fn!.id }), operator);
      await ctx.db.update(tasks).set({ deliverableTypeId: battlecard, fields: { competitor: title, "what-changed": "Pricing" } }).where(eq(tasks.id, card.id));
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

/** Task 3.9 and spec 2026-11-03: the prompt names the type, the fields and the stage of the task's work product. */
describe("the deliverable a task is", () => {
  it("answers the type, the fields and the stage of the task's work product and the task's resolution, and null for a plain task", async () => {
    const operator = { kind: "user", id: ctx.operator.id } as const;
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Watch competitors", variables: {} }, operator);
    const found = await functionOfTask(ctx.db, companyId, (await firstTaskOf(made.businessFunctionId))!);
    const battlecard = found!.deliverables[0]!;
    const { workProduct } = await aWorkProduct(ctx, companyId, { functionId: made.businessFunctionId, typeId: battlecard.id, title: "Mem0", fields: { competitor: "Mem0", "what-changed": "Pricing" } });
    const card = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "Check the Mem0 pricing", workProductId: workProduct.id }), operator);
    const [stage] = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.id, workProduct.stageId!));
    expect(await deliverableOfTask(ctx.db, companyId, card.id)).toMatchObject({ typeId: battlecard.id, label: battlecard.label, sendsOut: true, fields: { competitor: "Mem0", "what-changed": "Pricing" }, stage: stage!.name, resolution: null });

    const plain = await ctx.services.tasks.create(companyId, { title: "Loose", description: "", status: "todo", priority: 0, assignee: null, parentTaskId: null, projectId: null, dueDate: null }, operator);
    expect(await deliverableOfTask(ctx.db, companyId, plain.id)).toBeNull();
  });
});

/**
 * Functional teams, Task 11: a run with no task reads the agent's own function.
 *
 * "automate-seo-strategy" and "publish-long-form-content" land in one Marketing team. Both have a writer.
 */
describe("a team with two functions, for a run with no task", () => {
  const install = (key: string) => ctx.services.solutions.instantiate(companyId, key, { name: "", variables: {}, harness: { kind: "fake", model: null } }, { kind: "user", id: ctx.operator.id });
  const leadOf = async (businessFunctionId: string) => (await ctx.db.select({ leadAgentId: businessFunctions.leadAgentId }).from(businessFunctions).where(eq(businessFunctions.id, businessFunctionId)))[0]!.leadAgentId!;
  const typesOf = async (businessFunctionId: string) => ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, businessFunctionId));

  /** A writer on the team. With a function, it works for that function. With none, it works for the whole team. */
  async function aWriter(teamId: string, businessFunctionId: string | null, name: string) {
    const hired = (await hireAgent(ctx, companyId, { name, title: "Writer" })) as { id: string };
    await ctx.db.update(agents).set({ teamId, businessFunctionId, solutionRoleKey: "writer" }).where(eq(agents.id, hired.id));
    return hired.id;
  }

  async function twoFunctions() {
    const first = await install("automate-seo-strategy");
    const second = await install("publish-long-form-content");
    expect(second.teamId).toBe(first.teamId);
    const leadTwo = await leadOf(second.businessFunctionId);
    const writerOne = await aWriter(first.teamId, first.businessFunctionId, "Writer one");
    const writerTwo = await aWriter(first.teamId, second.businessFunctionId, "Writer two");
    return { first, second, leadTwo, writerOne, writerTwo };
  }

  it("gives the second lead the second function", async () => {
    const { second, leadTwo } = await twoFunctions();
    expect(await scopeOfCall(ctx.db, companyId, { agentId: leadTwo, taskId: null })).toEqual({ functionIds: [second.businessFunctionId], key: `function:${second.businessFunctionId}`, businessFunctionId: second.businessFunctionId });
  });

  it("gives a writer with no function every function of its team", async () => {
    const { first, second } = await twoFunctions();
    const loose = await aWriter(first.teamId, null, "Loose writer");
    const scope = await scopeOfCall(ctx.db, companyId, { agentId: loose, taskId: null });
    expect(scope.businessFunctionId).toBeNull();
    expect([...scope.functionIds].sort()).toEqual([first.businessFunctionId, second.businessFunctionId].sort());
  });

  it("lets a writer file a type only of its own function", async () => {
    const { first, writerOne, writerTwo } = await twoFunctions();
    // The article names the writer as its filer. Both writers have that role key.
    const [article] = await typesOf(first.businessFunctionId);
    expect(await filesTypeOfItsTeam(ctx.db, companyId, writerOne, article!.id)).toBe(true);
    expect(await filesTypeOfItsTeam(ctx.db, companyId, writerTwo, article!.id)).toBe(false);
  });

  it("lets the second lead file the second function's type, and not the first function's", async () => {
    const { first, second, leadTwo } = await twoFunctions();
    const [piece] = await typesOf(second.businessFunctionId);
    const [article] = await typesOf(first.businessFunctionId);
    expect(await filesTypeOfItsTeam(ctx.db, companyId, leadTwo, piece!.id)).toBe(true);
    expect(await filesTypeOfItsTeam(ctx.db, companyId, leadTwo, article!.id)).toBe(false);
  });

  it("lets a writer with no function file the article, as before", async () => {
    const { first } = await twoFunctions();
    const loose = await aWriter(first.teamId, null, "Loose writer");
    const [article] = await typesOf(first.businessFunctionId);
    expect(await filesTypeOfItsTeam(ctx.db, companyId, loose, article!.id)).toBe(true);
  });

  it("lists for a writer only the types of its own function", async () => {
    const { first, second, writerTwo } = await twoFunctions();
    const listed = await deliverableTypesOfTeam(ctx.db, companyId, writerTwo);
    expect(listed.length).toBeGreaterThan(0);
    expect(new Set(listed.map((type) => type.businessFunctionId))).toEqual(new Set([second.businessFunctionId]));
    const loose = await aWriter(first.teamId, null, "Loose writer");
    expect(new Set((await deliverableTypesOfTeam(ctx.db, companyId, loose)).map((type) => type.businessFunctionId))).toEqual(new Set([first.businessFunctionId, second.businessFunctionId]));
  });

  it("gives the second lead only the second function's rules and the organization's rules", async () => {
    const { first, second, leadTwo } = await twoFunctions();
    const rule = (businessFunctionId: string | null, text: string) => ({ id: newId(), companyId, businessFunctionId, text, source: "person" as const, status: "active" as const, createdByKind: "user" as const, createdById: ctx.operator.id });
    await ctx.db.insert(rules).values([rule(first.businessFunctionId, "Rule of the first function."), rule(second.businessFunctionId, "Rule of the second function."), rule(null, "Rule of the organization.")]);
    const scope = await scopeOfCall(ctx.db, companyId, { agentId: leadTwo, taskId: null });
    const texts = (await listActiveRules(ctx.db, companyId, scope.functionIds)).map((row) => row.text);
    expect(texts).toContain("Rule of the second function.");
    expect(texts).toContain("Rule of the organization.");
    expect(texts).not.toContain("Rule of the first function.");
  });
});

/** The first task that names the function: the first path `functionOfTask` takes. */
async function firstTaskOf(functionId: string): Promise<string | undefined> {
  const [row] = await ctx.db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, functionId))).orderBy(asc(tasks.createdAt)).limit(1);
  return row?.id;
}
