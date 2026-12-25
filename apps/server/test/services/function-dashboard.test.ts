import { confirmNorthStar } from "../support/open-the-plan";
import { businessFunctions, functionPathSteps, newId, routines, taskActivity, tasks, workProducts, workProductActivity } from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { createTestContext, type TestContext } from "../support/harness";
import { aWorkProduct, boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, startRun } from "../support/fixtures";
import { readDashboardLifecycle } from "../../src/services/function-dashboard";

let ctx: TestContext;
let companyId: string;
let teamId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
});
afterAll(() => ctx.close());
const make = (slug: string) =>
  createBusinessFunction(ctx, companyId, { teamId, name: slug, slug, deliverableTypes: [{ key: "case", label: "Case", isDeliverable: false }] });
const accepted = new Date("2026-01-02T00:00:00Z");
const later = new Date("2026-01-03T00:00:00Z");
const read = (id: string) => readDashboardLifecycle(ctx.db, companyId, id);

it("requires both acceptance and execution of the function's planned work, retaining completed history", async () => {
  const fn = await make("support");
  const other = await make("collections");
  expect((await read(fn.id)).phase).toBe("kickoff");
  await ctx.db.update(businessFunctions).set({ planAcceptedAt: null }).where(eq(businessFunctions.id, fn.id));
  const taskId = newId();
  await ctx.db.insert(tasks).values({
    id: taskId,
    companyId,
    businessFunctionId: fn.id,
    identifier: "CASE-1",
    title: "Review case",
    status: "scheduled",
    startsAt: later,
    createdAt: new Date("2026-01-01"),
  });
  const event = (taskId: string, at: Date) =>
    ctx.db.insert(taskActivity).values({ id: newId(), companyId, taskId, kind: "run_started", createdAt: at });
  await event(taskId, new Date("2026-01-01"));
  expect((await read(fn.id)).phase).toBe("kickoff");
  await ctx.db.update(businessFunctions).set({ planAcceptedAt: accepted }).where(eq(businessFunctions.id, fn.id));
  const research = newId();
  await ctx.db.insert(tasks).values({ id: research, companyId, businessFunctionId: fn.id, identifier: "CASE-2", title: "Research" });
  await event(research, later);
  expect((await read(fn.id)).phase).toBe("kickoff");
  await event(taskId, later);
  expect(await read(fn.id)).toMatchObject({ phase: "ongoing", startedWork: { kind: "task", id: taskId, at: later.toISOString() } });
  await ctx.db.update(tasks).set({ status: "done", completedAt: later }).where(eq(tasks.id, taskId));
  await ctx.db.update(businessFunctions).set({ planAcceptedRevisionId: newId() }).where(eq(businessFunctions.id, fn.id));
  expect((await read(fn.id)).phase).toBe("ongoing");
  expect((await read(other.id)).phase).toBe("kickoff");
});

it("recognizes a tracked case processed without any file, including historical terminal records", async () => {
  const fn = await make("claims");
  await ctx.db.update(businessFunctions).set({ planAcceptedAt: accepted }).where(eq(businessFunctions.id, fn.id));
  const id = newId();
  await ctx.db
    .insert(workProducts)
    .values({ id, companyId, businessFunctionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Lost shipment", source: "person" });
  expect((await read(fn.id)).phase).toBe("kickoff");
  await ctx.db.insert(workProductActivity).values({ id: newId(), companyId, workProductId: id, kind: "fields_changed", createdAt: later });
  expect(await read(fn.id)).toMatchObject({ phase: "ongoing", startedWork: { kind: "work_product", id, at: later.toISOString() } });
  await ctx.db.delete(workProductActivity).where(eq(workProductActivity.workProductId, id));
  await ctx.db.update(workProducts).set({ closedAt: later }).where(eq(workProducts.id, id));
  expect((await read(fn.id)).phase).toBe("ongoing");
});

it("opens, writes and accepts the plan for a from-scratch team before starting its work", async () => {
  const lead = await hireAgent(ctx, companyId, { role: "pm", name: "Claims lead" });
  const team = await createTeam(ctx, companyId, { name: "Member claims", slug: "member-claims", leadAgentId: lead.id, agentIds: [lead.id] });
  const fn = await createBusinessFunction(ctx, companyId, {
    teamId: team.id,
    name: "Claims",
    slug: "claims",
    kickoffPath: [{ key: "claims-plan", kind: "plan", goal: "Set the claims policy", enough: "The plan is accepted", after: [] }],
    deliverableTypes: [{ key: "claim", label: "Claim", isDeliverable: false }],
  });
  const first = await read(fn.id);
  expect(first.plan.status).toBe("preparing");
  expect(first.currentTask).toMatchObject({ title: expect.any(String) });
  await confirmNorthStar(ctx, companyId, fn.id);
  const run = await startRun(ctx, companyId, lead.id, first.currentTask!.id);
  const auth = boundAgent(lead.apiKey.token, run.id);
  const write = await ctx.request(
    "POST",
    "/api/v1/agents/me/plan",
    {
      businessFunctionId: fn.id,
      baseRevisionId: null,
      body: "# Claims plan\n\nResolve documented claims with the member.",
      reason: "Member claims need timely resolution.",
    },
    auth,
  );
  expect(write.status, await write.text()).toBe(200);
  const ask = await ctx.request("POST", "/api/v1/agents/me/plan/approval", { businessFunctionId: fn.id }, auth);
  expect(ask.status).toBe(201);
  await ctx.services.interactions.accept(companyId, (await ask.json()).id, {}, { kind: "user", id: ctx.operator.id });
  expect(await read(fn.id)).toMatchObject({ phase: "kickoff", currentTask: null, setupTaskId: first.currentTask!.id, plan: { status: "accepted", excerpt: "Resolve documented claims with the member.", documentId: expect.any(String) } });
  const item = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Claim 1", task: {} });
  await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${item.task!.id}`, { status: "in_progress" });
  expect(await read(fn.id)).toMatchObject({ phase: "ongoing", startedWork: { kind: "task", id: item.task!.id } });
});

it("shows recorded kickoff work for a legacy function whose path declaration is unavailable", async () => {
  const fn = await make("appeals");
  const taskId = newId();
  await ctx.db.insert(tasks).values({ id: taskId, companyId, businessFunctionId: fn.id, identifier: "AP-9", title: "Read appeal evidence" });
  await ctx.db
    .insert(functionPathSteps)
    .values({ id: newId(), companyId, businessFunctionId: fn.id, stepKey: "legacy-research", status: "open", taskId });
  expect(await read(fn.id)).toMatchObject({ steps: [], currentTask: { id: taskId, identifier: "AP-9", title: "Read appeal evidence" } });
});

it("counts a declared routine when it executes after acceptance, even after its routine is removed", async () => {
  const fn = await createBusinessFunction(ctx, companyId, { teamId, name: "Ledger", slug: "ledger", status: "running" });
  const base = `/api/v1/companies/${companyId}`;
  const setup = await ctx.request("POST", `${base}/routines`, {
    businessFunctionId: fn.id,
    name: "Plan the schedule",
    taskTitle: "Plan the next interval",
  });
  const plannerId = (await setup.json()).id;
  await ctx.db.update(routines).set({ keptKey: "plan-the-schedule" }).where(eq(routines.id, plannerId));
  const planner = await ctx.request("POST", `${base}/routines/${plannerId}/run`);
  const planningTask = (await planner.json()).run.taskId;
  expect((await ctx.request("PATCH", `${base}/tasks/${planningTask}`, { status: "in_progress" })).status).toBe(200);
  expect((await read(fn.id)).phase).toBe("kickoff");
  const routine = await ctx.request("POST", `${base}/routines`, {
    businessFunctionId: fn.id,
    name: "Reconcile ledger",
    taskTitle: "Verify journal entries",
    instructions: "Reconcile entries against deposits.",
  });
  expect(routine.status).toBe(201);
  const { id } = await routine.json();
  // Catalog and custom functions can declare operating routines before the lead writes the plan.
  await ctx.db.update(routines).set({createdAt: new Date("2025-01-01")}).where(eq(routines.id, id));
  const fired = await ctx.request("POST", `${base}/routines/${id}/run`);
  const { run } = await fired.json();
  expect(run.outcome).toBe("materialised");
  expect((await read(fn.id)).phase).toBe("kickoff");
  const execute = await ctx.request("PATCH", `${base}/tasks/${run.taskId}`, { status: "in_progress" });
  expect(execute.status).toBe(200);
  expect(await read(fn.id)).toMatchObject({ phase: "ongoing", startedWork: { kind: "task", id: run.taskId } });
  expect((await ctx.request("DELETE", `${base}/routines/${id}`)).status).toBe(204);
  expect((await read(fn.id)).phase).toBe("ongoing");
});

it("stopping an unstarted case does not count as processing it", async () => {
  const fn = await make("accounting");
  const item = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Cancelled case" });
  const stop = (workProductId: string) => ctx.db.transaction((tx) =>
    ctx.services.stageMoves.stopWithin(tx, {
      companyId, workProductId, taskId: null, reason: "Duplicate submission", by: { kind: "user", id: ctx.operator.id },
    }),
  );
  await stop(item.workProduct.id);
  expect((await read(fn.id)).phase).toBe("kickoff");
  const worked = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Investigated case" });
  await ctx.db.insert(workProductActivity).values({ id: newId(), companyId, workProductId: worked.workProduct.id, kind: "fields_changed" });
  await stop(worked.workProduct.id);
  expect((await read(fn.id)).phase).toBe("ongoing");
});
