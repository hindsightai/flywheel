import { and, eq, inArray } from "drizzle-orm";
import { agents, businessFunctions, deliverableTypes, documents, facts, kpis, measures, pipelines, routines, rules, runs, taskInteractions, tasks } from "@hindsight-os/db";
import type { Actor, SolutionInstantiated } from "@hindsight-os/shared";
import { createCompany, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
let bankId: string;
let actor: Actor;
let made: SolutionInstantiated;

beforeAll(async () => {
  // Its own database: a pick is one long transaction that holds the company row lock.
  ctx = await createTestContext({}, { databaseSuffix: "fnremoval" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  bankId = [...ctx.hindsight.banks.keys()][0]!;
  actor = { kind: "user", id: ctx.operator.id };
  made = await ctx.services.solutions.instantiate(companyId, "publish-long-form-content", { name: "", variables: {}, harness: { kind: "fake", model: null } }, actor);
});
afterAll(() => ctx.close());

const fnTag = () => `fn:${made.businessFunctionSlug}`;
const remove = () => ctx.services.functionRemoval.removeFunction(companyId, made.businessFunctionId, actor);
const countWhere = async (table: typeof measures | typeof kpis | typeof rules | typeof facts | typeof deliverableTypes) =>
  (await ctx.db.select({ id: table.id }).from(table).where(eq(table.businessFunctionId, made.businessFunctionId))).length;
const agentsOf = () => ctx.db.select().from(agents).where(inArray(agents.id, made.agentIds));
const routinesOf = () => ctx.db.select().from(routines).where(inArray(routines.id, made.routineIds));
const tasksOf = () => ctx.db.select().from(tasks).where(inArray(tasks.id, made.taskIds));

describe("delete one business function", () => {
  it("deletes the function row, its measures, rules, kpis, facts and deliverable types", async () => {
    expect(await countWhere(measures)).toBeGreaterThan(0);
    expect(await countWhere(rules)).toBeGreaterThan(0);
    await remove();
    expect(await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId))).toEqual([]);
    for (const table of [measures, kpis, rules, facts, deliverableTypes]) expect(await countWhere(table)).toBe(0);
    expect(await ctx.db.select().from(measures).where(inArray(measures.id, made.measureIds))).toEqual([]);
  });

  it("deletes its routines, so the routine sweep fires none of them", async () => {
    expect(made.routineIds.length).toBeGreaterThan(0);
    await remove();
    expect(await routinesOf()).toEqual([]);
    const later = new Date(Date.now() + 40 * 24 * 60 * 60 * 1000);
    expect(await ctx.services.routines.sweep(later)).toEqual({ fired: 0 });
  });

  it("deletes its pipeline and the pipeline documents", async () => {
    expect(made.documentIds.length).toBeGreaterThan(0);
    await remove();
    expect(await ctx.db.select().from(pipelines).where(eq(pipelines.id, made.pipelineId))).toEqual([]);
    expect(await ctx.db.select().from(documents).where(inArray(documents.id, made.documentIds))).toEqual([]);
  });

  it("cancels its open tasks and closes their pending requests, and keeps its closed tasks with no function", async () => {
    const [closed] = made.taskIds;
    await ctx.db.transaction((tx) => ctx.services.tasks.doneWithin(tx, companyId, closed!, "Done by hand.", actor));
    const pendingBefore = await ctx.db.select().from(taskInteractions).where(and(inArray(taskInteractions.taskId, made.taskIds), eq(taskInteractions.status, "pending")));
    expect(pendingBefore.length).toBeGreaterThan(0);
    await remove();
    const rows = await tasksOf();
    expect(rows).toHaveLength(made.taskIds.length);
    for (const row of rows) expect(row.businessFunctionId).toBeNull();
    expect(rows.find((row) => row.id === closed)?.status).toBe("done");
    for (const row of rows.filter((r) => r.id !== closed)) expect(row.status).toBe("cancelled");
    const pendingAfter = await ctx.db.select().from(taskInteractions).where(and(inArray(taskInteractions.taskId, made.taskIds), eq(taskInteractions.status, "pending")));
    expect(pendingAfter).toEqual([]);
  });

  it("retires its agents, and asks a running run to stop", async () => {
    const agentId = made.agentIds[0]!;
    await ctx.db.update(agents).set({ status: "active" }).where(eq(agents.id, agentId));
    const run = await startRun(ctx, companyId, agentId, made.taskIds[0]!);
    await remove();
    for (const row of await agentsOf()) expect(row.status).toBe("retired");
    const [after] = await ctx.db.select().from(runs).where(eq(runs.id, run.id));
    expect(after?.cancelRequestedAt).not.toBeNull();
  });

  it("deletes every bank document and mental model tagged with the function, and keeps those of another function", async () => {
    ctx.hindsight.addDocument(bankId, [fnTag(), "kind:work"]);
    ctx.hindsight.addDocument(bankId, [fnTag()]);
    const other = ctx.hindsight.addDocument(bankId, ["fn:another-function"]);
    await ctx.hindsight.createMentalModel(bankId, { id: "what-works-test", name: "What works", sourceQuery: "What works?", tags: [fnTag()], maxTokens: 500, trigger: { refreshAfterConsolidation: true } });
    await ctx.hindsight.createMentalModel(bankId, { id: "what-works-other", name: "What works", sourceQuery: "What works?", tags: ["fn:another-function"], maxTokens: 500, trigger: { refreshAfterConsolidation: true } });
    await remove();
    expect(await ctx.hindsight.listDocumentIds(bankId, [fnTag()])).toEqual([]);
    expect(await ctx.hindsight.listDocumentIds(bankId, ["fn:another-function"])).toEqual([other]);
    expect((await ctx.hindsight.listMentalModels(bankId, { tags: [fnTag()] })).map((m) => m.id)).toEqual([]);
    expect((await ctx.hindsight.listMentalModels(bankId)).map((m) => m.id)).toContain("what-works-other");
  });

  it("deletes no row when the bank fails, leaves the work stopped, and a second delete finishes the job", async () => {
    ctx.hindsight.addDocument(bankId, [fnTag()]);
    ctx.hindsight.setUnreachable("connect ECONNREFUSED 127.0.0.1:8888");
    await expect(remove()).rejects.toMatchObject({ name: "HindsightError" });
    expect(await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId))).toHaveLength(1);
    expect(await countWhere(measures)).toBeGreaterThan(0);
    for (const row of await agentsOf()) expect(row.status).toBe("paused");
    const offs = await routinesOf();
    expect(offs).toHaveLength(made.routineIds.length);
    for (const row of offs) expect(row.enabled).toBe(false);
    ctx.hindsight.setUnreachable(null);
    await remove();
    expect(await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId))).toEqual([]);
    expect(await ctx.hindsight.listDocumentIds(bankId, [fnTag()])).toEqual([]);
    for (const row of await agentsOf()) expect(row.status).toBe("retired");
  });

  it("answers 404 for a function that is already gone", async () => {
    await remove();
    await expect(remove()).rejects.toMatchObject({ status: 404 });
  });

  it("counts what goes before the delete, and writes nothing", async () => {
    ctx.hindsight.addDocument(bankId, [fnTag()]);
    ctx.hindsight.addDocument(bankId, [fnTag()]);
    const enabledBefore = (await routinesOf()).map((row) => row.enabled);
    const preview = await ctx.services.functionRemoval.preview(companyId, made.businessFunctionId);
    const open = (await tasksOf()).filter((row) => row.status !== "done" && row.status !== "cancelled").length;
    expect(preview).toMatchObject({
      agents: made.agentIds.length,
      openTasks: open,
      closedTasks: made.taskIds.length - open,
      routines: made.routineIds.length,
      measures: made.measureIds.length,
      rules: made.ruleIds.length,
      documents: made.documentIds.length,
      memoryDocuments: 2,
      toolsToOrganization: [],
    });
    expect(preview.name.length).toBeGreaterThan(0);
    expect(await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId))).toHaveLength(1);
    expect((await routinesOf()).map((row) => row.enabled)).toEqual(enabledBefore);
  });
});
