import { asc, eq, inArray } from "drizzle-orm";
import { runEvents, runs as runRows, tasks, workProducts } from "@hindsight-os/db";
import { FIRST_TASK, aWorkProduct, createBusinessFunctionWithNoGuardrails, createCompany, createTeam, hireAgent, stagesForType } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

vi.setConfig({ testTimeout: 30_000 });

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

/**
 * 1 work product goes through 3 stages on the fake harness. A person writes the task of the first stage. The agent
 * that finishes a stage writes the task of the next stage, after the server refused its done 1 time.
 */
describe("a work product through 3 stages", () => {
  it("each stage task has the text of its writer, and the work product goes out", async () => {
    const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string };
    const [briefer, drafter, publisher] = [await hire("Briefer"), await hire("Drafter"), await hire("Publisher")];
    const teamId = (await createTeam(ctx, companyId, { name: "Pages", slug: "pages-team", agentIds: [briefer.id, drafter.id, publisher.id] })).id;
    const made = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId, name: "Pages", slug: "pages", deliverableTypes: [{ key: "page", label: "Page", isDeliverable: true, fields: [] }] });
    const typeId = made.deliverableTypes[0]!.id;
    await stagesForType(ctx, companyId, typeId, [{ key: "brief", name: "Brief", ownerAgentId: briefer.id }, { key: "draft", name: "Draft", ownerAgentId: drafter.id }, { key: "published", name: "Published", ownerAgentId: publisher.id }]);
    const { workProduct } = await aWorkProduct(ctx, companyId, { functionId: made.id, typeId, title: "Vector database pricing" });
    ctx.fakeAdapter.behave({ markDone: true });

    const row = async () => (await ctx.db.select().from(workProducts).where(eq(workProducts.id, workProduct.id)))[0]!;
    for (let turn = 0; turn < 10 && (await row()).sentOutAt === null; turn++) {
      await ctx.runtime.tick();
      await ctx.runtime.drain();
    }

    const rows = await ctx.db.select().from(tasks).where(eq(tasks.workProductId, workProduct.id)).orderBy(asc(tasks.createdAt), asc(tasks.identifier));
    expect(rows.map((task) => task.status)).toEqual(["done", "done", "done"]);
    expect(rows.map((task) => [task.createdByKind, task.createdById])).toEqual([["user", ctx.operator.id], ["agent", briefer.id], ["agent", drafter.id]]);
    expect(rows.map((task) => task.assigneeId)).toEqual([briefer.id, drafter.id, publisher.id]);
    expect(rows[0]).toMatchObject({ title: FIRST_TASK.title, description: FIRST_TASK.description });
    expect(rows.every((task) => task.title !== "" && task.description !== "")).toBe(true);
    for (const task of rows) expect(task.title).not.toMatch(/\((Brief|Draft|Published)\)$/);
    expect((await row()).sentOutAt).not.toBeNull();

    // Each stage with a next stage was refused 1 time before its next task existed. The fake writes the task after a refusal only.
    const runIds = (await ctx.db.select({ id: runRows.id }).from(runRows).where(eq(runRows.companyId, companyId))).map((run) => run.id);
    const events = await ctx.db.select().from(runEvents).where(inArray(runEvents.runId, runIds));
    const refusedDones = events.filter((event) => event.kind === "tool_use" && event.data.tool === "create_task").length;
    expect(refusedDones).toEqual(2);
  });
});
