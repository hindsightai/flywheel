import { eq } from "drizzle-orm";
import { functionMilestones, tasks } from "@hindsightai/db";
import type { Actor } from "@hindsightai/shared";
import { aWorkProduct, asAgent, stagesForType, createBusinessFunction, createCompany, createTeam, hireAgent } from "../support/fixtures";
import { createLegacyWorkflowContext, silentLog, type TestContext } from "../support/harness";
import { openThePlan } from "../support/open-the-plan";
import { reach } from "../../src/services/milestones";
import { PLAN_TASK_TITLE } from "../../src/services/setup";

/**
 * Part 1, Task 10: milestones.
 *
 * The product records the first time each function reaches each milestone. The time to each one is how setup is
 * judged. A write that fails never fails the act that reached the milestone.
 */
let ctx: TestContext;
let companyId: string;
let person: Actor;

beforeAll(async () => {
  // Legacy fixture for plan documents, roles and acceptance.
  ctx = await createLegacyWorkflowContext({}, { databaseSuffix: "milestones" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  person = { kind: "user", id: ctx.operator.id };
});
afterAll(() => ctx.close());

const rowsOf = (functionId: string) => ctx.db.select().from(functionMilestones).where(eq(functionMilestones.businessFunctionId, functionId));
const keysOf = async (functionId: string) => (await rowsOf(functionId)).map((row) => row.key).sort();
const functionOf = async (functionId: string) => (await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${functionId}`)).json();

describe("reach", () => {
  it("writes a row the first time, and does nothing later", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "automate-seo-strategy", { name: "", variables: {}, harness: { kind: "fake", model: null } }, person);
    const [first] = await rowsOf(made.businessFunctionId);
    expect(first).toMatchObject({ key: "installed", companyId });
    expect(await reach(ctx.db, silentLog, companyId, made.businessFunctionId, "installed", { again: true })).toBe(false);
    const [after] = await rowsOf(made.businessFunctionId);
    expect(after!.reachedAt.getTime()).toBe(first!.reachedAt.getTime());
    expect(after!.detail).toEqual(first!.detail);
  });

  it("does not fail the transaction that reached it when the write fails", async () => {
    const missing = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f99";
    const count = await ctx.db.transaction(async (tx) => {
      expect(await reach(tx, silentLog, companyId, missing, "installed")).toBe(false);
      // The transaction still works after the failed write.
      return (await tx.select().from(tasks)).length;
    });
    expect(count).toBe(0);
  });
});

describe("the milestones of a function", () => {
  it("records installed at install, and the function's API shape lists it with its time", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "automate-seo-strategy", { name: "", variables: {}, harness: { kind: "fake", model: null } }, person);
    const fn = await functionOf(made.businessFunctionId);
    expect(fn.milestones).toEqual([{ key: "installed", reachedAt: expect.any(String) }]);
  });

  it("records the first finding, the plan written and the plan accepted, once each", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "", variables: {}, harness: { kind: "fake", model: null } }, person);
    const lead = await openThePlan(ctx, companyId, made, "watch-competitors");
    expect(await keysOf(made.businessFunctionId)).toEqual(["installed", "plan_accepted", "plan_written"]);
    const [planTask] = await ctx.db.select().from(tasks).where(eq(tasks.title, PLAN_TASK_TITLE));
    await ctx.services.tasks.addComment(companyId, planTask!.id, { body: "The site has 40 pages." }, { kind: "agent", id: lead.lead });
    await ctx.services.tasks.addComment(companyId, planTask!.id, { body: "A second finding." }, { kind: "agent", id: lead.lead });
    expect(await keysOf(made.businessFunctionId)).toEqual(["first_finding", "installed", "plan_accepted", "plan_written"]);
    const finding = (await rowsOf(made.businessFunctionId)).find((row) => row.key === "first_finding");
    expect(finding!.detail).toMatchObject({ taskId: planTask!.id });
  });

  it("records nothing for a person's comment", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "automate-seo-strategy", { name: "", variables: {}, harness: { kind: "fake", model: null } }, person);
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.businessFunctionId, made.businessFunctionId));
    await ctx.services.tasks.addComment(companyId, task!.id, { body: "A note." }, person);
    expect(await keysOf(made.businessFunctionId)).toEqual(["installed"]);
  });

  it("waits for publication evidence when the first deliverable goes out", async () => {
    const teamId = (await createTeam(ctx, companyId)).id;
    const fn = await createBusinessFunction(ctx, companyId, {
      teamId,
      name: "Example channel",
      slug: "example-channel",
      traits: { reviewableOutput: true, hasStages: false, owedToAPerson: true },
      deliverableTypes: [{ key: "short-video", label: "Short video", completedBy: "publish", isDeliverable: true, fields: [] }],
    });
    const agent = (await hireAgent(ctx, companyId, { role: "designer", name: "Publisher" })) as { id: string; apiKey: { token: string } };
    // Spec 2026-11-03: the video goes Make, then Published. The done of the Make task sends it out.
    await stagesForType(ctx, companyId, fn.deliverableTypes[0]!.id, [{ key: "make", name: "Make", ownerAgentId: agent.id }, { key: "published", name: "Published" }]);
    const { task: video } = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Why bridges stand up" });
    const done = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${video!.id}`, { status: "done" }, asAgent(agent.apiKey.token));
    expect(done.status, await done.clone().text()).toBe(200);
    const published = (await rowsOf(fn.id)).find((row) => row.key === "first_published");
    expect(published).toBeUndefined();
  });
});
