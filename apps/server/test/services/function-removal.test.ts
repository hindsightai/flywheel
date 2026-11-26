import { and, eq, inArray } from "drizzle-orm";
import { agents, businessFunctions, connectorScopeTeams, hypotheses, newId, connectorScopes, deliverableTypes, documents, facts, kpis, measures, pipelines, routines, rules, runs, taskInteractions, tasks, teams, workProductActivity, workProducts } from "@hindsight-os/db";
import { HindsightError } from "@hindsight-os/hindsight-client";
import type { Actor, SolutionInstantiated } from "@hindsight-os/shared";
import { aConnection, aWorkProduct, createCompany, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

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
  actor = { kind: "user", id: ctx.operator.id };
  made = await ctx.services.solutions.instantiate(companyId, "publish-long-form-content", { name: "", variables: {}, harness: { kind: "fake", model: null } }, actor);
  // Part A: the bank of the team the install made.
  bankId = `hos-acme-${made.teamSlug}`;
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

  /** Spec 2026-11-03: a work product and its history belong to the function. Its tasks stay, with no work product. */
  it("deletes its work products and their history, and keeps their tasks with no work product", async () => {
    const [type] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, made.businessFunctionId));
    const { workProduct } = await aWorkProduct(ctx, companyId, { functionId: made.businessFunctionId, typeId: type!.id, title: "Agent memory", fields: Object.fromEntries((type!.fields ?? []).filter((field) => field.required).map((field) => [field.name, "agent memory"])), task: {} });
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.workProductId, workProduct.id));
    await remove();
    expect(await ctx.db.select().from(workProducts).where(eq(workProducts.id, workProduct.id))).toEqual([]);
    expect(await ctx.db.select().from(workProductActivity).where(eq(workProductActivity.workProductId, workProduct.id))).toEqual([]);
    const [kept] = await ctx.db.select().from(tasks).where(eq(tasks.id, task!.id));
    expect(kept).toMatchObject({ workProductId: null, businessFunctionId: null });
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
    // The plan task holds no request. Close it, and leave the connect request pending.
    const asked = new Set((await ctx.db.select().from(taskInteractions).where(inArray(taskInteractions.taskId, made.taskIds))).map((row) => row.taskId));
    const closed = made.taskIds.find((id) => !asked.has(id));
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

  it("retires its agents, asks a running run to stop, and deletes memory only after the run ends", async () => {
    const agentId = made.agentIds[0]!;
    await ctx.db.update(agents).set({ status: "active" }).where(eq(agents.id, agentId));
    const run = await startRun(ctx, companyId, agentId, made.taskIds[0]!);
    // The install already retained the north star under the function's tag.
    const before = await ctx.hindsight.countDocuments(bankId, [fnTag()]);
    const doc = ctx.hindsight.addDocument(bankId, [fnTag(), "kind:work"]);
    const removing = remove();
    // The run is still running: the delete waits, and the memory is still there.
    await new Promise((resolve) => setTimeout(resolve, 600));
    const [asked] = await ctx.db.select().from(runs).where(eq(runs.id, run.id));
    expect(asked?.cancelRequestedAt).not.toBeNull();
    expect(await ctx.hindsight.countDocuments(bankId, [fnTag()])).toBe(before + 1);
    // The run ends. The delete goes on.
    await ctx.db.update(runs).set({ status: "cancelled", finishedAt: new Date() }).where(eq(runs.id, run.id));
    await removing;
    for (const row of await agentsOf()) expect(row).toMatchObject({ status: "retired", teamId: null });
    expect(await ctx.hindsight.countDocuments(bankId, [fnTag()])).toBe(0);
    expect(doc).toBeDefined();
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
    // The install already retained the north star under the function's tag.
    const before = await ctx.hindsight.countDocuments(bankId, [fnTag()]);
    ctx.hindsight.addDocument(bankId, [fnTag()]);
    ctx.hindsight.addDocument(bankId, [fnTag()]);
    const enabledBefore = (await routinesOf()).map((row) => row.enabled);
    const preview = await ctx.services.functionRemoval.preview(companyId, made.businessFunctionId);
    const open = (await tasksOf()).filter((row) => row.status !== "done" && row.status !== "cancelled").length;
    expect(preview).toMatchObject({
      agents: made.agentIds.length,
      openTasks: open,
      closedTasks: made.taskIds.length - open,
      // Plan 2026-11-24, Part C: the function also has Plan the schedule.
      routines: made.routineIds.length + 1,
      measures: made.measureIds.length,
      rules: made.ruleIds.length,
      documents: made.documentIds.length,
      memoryDocuments: before + 2,
      toolsToOrganization: [],
    });
    expect(preview.name.length).toBeGreaterThan(0);
    expect(await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId))).toHaveLength(1);
    expect((await routinesOf()).map((row) => row.enabled)).toEqual(enabledBefore);
  });
});

describe("delete a team", () => {
  let second: SolutionInstantiated;
  beforeEach(async () => {
    second = await ctx.services.solutions.instantiate(companyId, "automate-seo-strategy", { name: "", variables: {}, harness: { kind: "fake", model: null }, team: { kind: "existing", teamId: made.teamId } }, actor);
  });

  const removeTeam = () => ctx.services.functionRemoval.removeTeam(companyId, made.teamId, actor);
  const functionIds = () => [made.businessFunctionId, second.businessFunctionId];
  const functionsLeft = async () => (await ctx.db.select().from(businessFunctions).where(inArray(businessFunctions.id, functionIds()))).length;
  const teamLeft = async () => (await ctx.db.select().from(teams).where(eq(teams.id, made.teamId))).length;
  const everyAgent = () => ctx.db.select().from(agents).where(inArray(agents.id, [...made.agentIds, ...second.agentIds]));
  const everyRoutine = () => ctx.db.select().from(routines).where(inArray(routines.id, [...made.routineIds, ...second.routineIds]));
  const openTasks = async () =>
    (await ctx.db.select().from(tasks).where(inArray(tasks.id, [...made.taskIds, ...second.taskIds]))).filter((row) => row.status !== "done" && row.status !== "cancelled").length;
  /** A tool of this organization's connection, scoped to the teams given. */
  const scopeTool = async (teamIds: string[]) => {
    const { connection } = await aConnection(ctx, { companyId });
    await ctx.db.insert(connectorScopes).values({ companyId, connectionId: connection.id, identity: "notion", scope: "teams" });
    for (const teamId of teamIds) await ctx.db.insert(connectorScopeTeams).values({ companyId, connectionId: connection.id, identity: "notion", teamId });
    return connection.id;
  };

  it("deletes both functions as one function delete does, and then the team row", async () => {
    expect(second.teamId).toBe(made.teamId);
    await removeTeam();
    expect(await functionsLeft()).toBe(0);
    expect(await teamLeft()).toBe(0);
    expect(await everyRoutine()).toEqual([]);
    expect(await ctx.db.select().from(pipelines).where(inArray(pipelines.id, [made.pipelineId, second.pipelineId]))).toEqual([]);
    expect(await openTasks()).toBe(0);
    for (const row of await everyAgent()) expect(row.status).toBe("retired");
  });

  /**
   * The VM's Video Production team: the lead hired an agent for a hypothesis. The function delete sets the agent's
   * function to null and deletes the hypothesis in one statement, and Postgres refused the agent's row.
   */
  it("deletes a team whose agent was hired for one of its hypotheses", async () => {
    const hypothesisId = newId();
    await ctx.db.insert(hypotheses).values({ id: hypothesisId, companyId, teamId: made.teamId, businessFunctionId: made.businessFunctionId, slug: "short-hooks", title: "Short hooks", statement: "A short hook keeps viewers.", measureKey: "views", expected: {}, scope: "team" });
    await ctx.db.update(agents).set({ reasonHypothesisId: hypothesisId }).where(inArray(agents.id, made.agentIds));
    await removeTeam();
    expect(await functionsLeft()).toBe(0);
    expect(await teamLeft()).toBe(0);
    for (const row of await everyAgent()) expect(row).toMatchObject({ status: "retired", reasonHypothesisId: null });
  });

  it("retires the team lead and every agent of the team with no function", async () => {
    const loose = (await hireAgent(ctx, companyId, { role: "engineer", name: "Loose" })) as { id: string };
    await ctx.db.update(agents).set({ teamId: made.teamId, businessFunctionId: null }).where(eq(agents.id, loose.id));
    const [team] = await ctx.db.select().from(teams).where(eq(teams.id, made.teamId));
    await removeTeam();
    const ids = [loose.id, ...(team?.leadAgentId ? [team.leadAgentId] : [])];
    for (const row of await ctx.db.select().from(agents).where(inArray(agents.id, ids))) expect(row.status).toBe("retired");
  });

  it("gives a tool scoped to this team only back to the organization, and the preview names it", async () => {
    const connectionId = await scopeTool([made.teamId]);
    const preview = await ctx.services.functionRemoval.previewTeam(companyId, made.teamId);
    expect(preview.toolsToOrganization).toEqual(["Notion"]);
    await removeTeam();
    const [scope] = await ctx.db.select().from(connectorScopes).where(eq(connectorScopes.connectionId, connectionId));
    expect(scope?.scope).toBe("organization");
  });

  it("keeps the other team on a tool scoped to this team and another", async () => {
    const other = await createTeam(ctx, companyId, { name: "Sales team", slug: "sales-team" });
    const connectionId = await scopeTool([made.teamId, other.id]);
    expect((await ctx.services.functionRemoval.previewTeam(companyId, made.teamId)).toolsToOrganization).toEqual([]);
    await removeTeam();
    const [scope] = await ctx.db.select().from(connectorScopes).where(eq(connectorScopes.connectionId, connectionId));
    expect(scope?.scope).toBe("teams");
    expect((await ctx.db.select().from(connectorScopeTeams).where(eq(connectorScopeTeams.connectionId, connectionId))).map((row) => row.teamId)).toEqual([other.id]);
  });

  it("leaves every row in place when one step of the transaction throws", async () => {
    const open = await openTasks();
    let calls = 0;
    const retire = ctx.services.agents.retireWithin;
    const spy = vi.spyOn(ctx.services.agents, "retireWithin").mockImplementation(async (tx, id, agentId) => {
      calls += 1;
      if (calls === 2) throw new Error("forced failure");
      return retire(tx, id, agentId);
    });
    try {
      await expect(removeTeam()).rejects.toThrow("forced failure");
    } finally {
      spy.mockRestore();
    }
    expect(calls).toBe(2);
    expect(await functionsLeft()).toBe(2);
    expect(await teamLeft()).toBe(1);
    expect(await everyRoutine()).toHaveLength(made.routineIds.length + second.routineIds.length);
    expect(await openTasks()).toBe(open);
    for (const row of await everyAgent()) expect(row.status).toBe("paused");
  });

  it("deletes the team's bank", async () => {
    expect(ctx.hindsight.banks.has(bankId)).toBe(true);
    await removeTeam();
    expect(ctx.hindsight.banks.has(bankId)).toBe(false);
    expect(ctx.hindsight.calls.filter((c) => c.operation === "deleteBank").map((c) => c.bankId)).toEqual([bankId]);
  });

  it("leaves every row of the team in place, with its work stopped, when the bank delete fails", async () => {
    const spy = vi.spyOn(ctx.hindsight, "deleteBank").mockRejectedValueOnce(new HindsightError({ operation: "deleteBank", bankId, message: "Hindsight unreachable" }));
    try {
      await expect(removeTeam()).rejects.toMatchObject({ name: "HindsightError" });
    } finally {
      spy.mockRestore();
    }
    expect(await functionsLeft()).toBe(2);
    expect(await teamLeft()).toBe(1);
    for (const row of await everyAgent()) expect(row.status).toBe("paused");
    const left = await everyRoutine();
    expect(left).toHaveLength(made.routineIds.length + second.routineIds.length);
    for (const row of left) expect(row.enabled).toBe(false);
    await removeTeam();
    expect(await teamLeft()).toBe(0);
  });

  it("counts both functions and the team agents in the preview", async () => {
    const first = await ctx.services.functionRemoval.preview(companyId, made.businessFunctionId);
    const next = await ctx.services.functionRemoval.preview(companyId, second.businessFunctionId);
    const preview = await ctx.services.functionRemoval.previewTeam(companyId, made.teamId);
    expect(preview.routines).toBe(first.routines + next.routines);
    expect(preview.measures).toBe(first.measures + next.measures);
    expect(preview.documents).toBe(first.documents + next.documents);
    expect(preview.agents).toBeGreaterThanOrEqual(Math.max(first.agents, next.agents));
    expect(await teamLeft()).toBe(1);
  });

  it("answers 404 for a team that is already gone", async () => {
    await removeTeam();
    await expect(removeTeam()).rejects.toMatchObject({ status: 404 });
    await expect(ctx.services.functionRemoval.previewTeam(companyId, made.teamId)).rejects.toMatchObject({ status: 404 });
  });
});
