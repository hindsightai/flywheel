import { eq } from "drizzle-orm";
import { businessFunctions, resultCheckMeasures, tasks } from "@hindsight-os/db";
import { aWorkProduct, createBusinessFunction, createCompany, createTask, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext({}, { databaseSuffix: "pendingchecks" }); });
afterAll(async () => { await ctx?.close(); });

it("upgrades open checks once and preserves completed checks and the team's task notes", async () => {
  await ctx.reset();
  const { id: companyId } = await createCompany(ctx);
  const team = await createTeam(ctx, companyId);
  const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Channel", slug: "channel", deliverableTypes: [{ key: "short-video", label: "Video" }] });
  await ctx.db.update(businessFunctions).set({ solutionKey: "run-a-youtube-channel" }).where(eq(businessFunctions.id, fn.id));
  const { workProduct } = await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Example" });
  const ids = [];
  for (const status of ["todo","done","cancelled"] as const) {
    const task = await createTask(ctx, companyId, { title: "Read result", description: "Keep this note.", businessFunctionId: fn.id });
    await ctx.db.update(tasks).set({ status, resultOfWorkProductId: workProduct.id }).where(eq(tasks.id, task.id));
    ids.push(task.id as string);
  }
  const rows = () => ctx.db.select().from(resultCheckMeasures).where(eq(resultCheckMeasures.companyId, companyId));
  await ctx.services.solutions.upgradeMetrics(companyId, fn.id, { dryRun: true });
  expect(await rows()).toEqual([]);
  await ctx.services.solutions.upgradeMetrics(companyId, fn.id);
  const expected = await rows();
  expect(expected.length).toBeGreaterThan(0);
  expect([...new Set(expected.map(row => row.taskId))]).toEqual([ids[0]]);
  for (const id of ids) {
    const [check] = await ctx.db.select().from(tasks).where(eq(tasks.id,id));
    expect(check!.description).toContain("Keep this note.");
    if (id === ids[0]) expect(check!.description).toContain("video-views");
    else expect(check!.description).toBe("Keep this note.");
  }
  await ctx.services.solutions.upgradeMetrics(companyId, fn.id);
  expect(await rows()).toEqual(expected);
});
