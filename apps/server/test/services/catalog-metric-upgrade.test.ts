import { and, eq } from "drizzle-orm";
import { businessFunctions, kpis, measures, newId } from "@hindsight-os/db";
import { createTestContext, type TestContext } from "../support/harness";
import { createCompany, createTeam, createBusinessFunction } from "../support/fixtures";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext({}, { databaseSuffix: "catalogupgrade" }); });
afterAll(async () => ctx.close());

it("upgrades only recognized definitions, previews changes and preserves custom KPIs and ambiguous evidence", async () => {
  await ctx.reset();
  const org = await createCompany(ctx);
  const team = await createTeam(ctx, org.id);
  const fn = await createBusinessFunction(ctx, org.id, { teamId: team.id, name: "Channel", slug: "channel" });
  await ctx.db.update(businessFunctions).set({ solutionKey: "run-a-youtube-channel" }).where(eq(businessFunctions.id, fn.id));
  const scope = { companyId: org.id, businessFunctionId: fn.id };
  const original = { ...scope, source: "browser" as const, origin: "https://studio.youtube.com", fromName: "YouTube Studio" };
  const views = newId();
  await ctx.db.insert(measures).values([
    { ...original, id: views, key: "video-views", name: "Video views" },
    { ...original, id: newId(), key: "watch-time", name: "Watch time", unit: "percent" },
    { ...original, id: newId(), key: "video-likes", name: "Video likes", reason: "A custom definition" },
  ]);
  await ctx.db.insert(kpis).values({ ...scope, id: newId(), key: "video-views", name: "My custom goal", measureId: views, combine: "average", windowDays: 90 });
  const read = () => ctx.db.select().from(measures).where(and(eq(measures.companyId, org.id), eq(measures.businessFunctionId, fn.id)));
  const before = await read();
  expect(typeof ctx.services.solutions.upgradeMetrics).toBe("function");
  const preview = await ctx.services.solutions.upgradeMetrics(org.id, fn.id, { dryRun: true });
  expect(preview).toContain("create channel-daily-views");
  expect(await read()).toEqual(before);
  expect(await ctx.services.solutions.upgradeMetrics(org.id, fn.id)).toEqual(preview);
  expect(await ctx.services.solutions.upgradeMetrics(org.id, fn.id)).toEqual([]);
  const after = await read();
  expect(after.find((m) => m.key === "video-views")).toMatchObject({ id: views, meaning: null });
  expect(after.find((m) => m.key === "watch-time")?.meaning).toBeNull();
  expect(after.find((m) => m.key === "video-likes")?.meaning).toBeNull();
  expect((await ctx.db.select().from(kpis).where(eq(kpis.measureId, views)))[0]).toMatchObject({ calculation: null, name: "My custom goal" });
});

it("keeps ambiguous historical money and creates an independent reconciled balance on upgrade", async () => {
  await ctx.reset();
  const org = await createCompany(ctx);
  const team = await createTeam(ctx, org.id);
  const fn = await createBusinessFunction(ctx, org.id, { teamId: team.id, name: "Collections", slug: "collections" });
  await ctx.db.update(businessFunctions).set({ solutionKey: "order-to-cash" }).where(eq(businessFunctions.id, fn.id));
  const old = await ctx.services.facts.define(org.id, fn.id, { key: "amount-outstanding", name: "Amount outstanding", unit: "money_cents", source: "count", from: "deal rows", origin: null, readAtClock: null, timezone: "UTC", settleDays: 0 });
  await ctx.services.facts.record(org.id, { measureId: old.id, taskId: null, value: 10000, readAt: new Date().toISOString(), dimensions: {}, sampleSize: null }, null, "agent");
  // Cash received was never a legacy catalog key. Matching labels and source text alone are insufficient.
  const customCash = await ctx.services.facts.define(org.id, fn.id, { key: "cash-received", name: "Cash received", unit: "money_cents", source: "connector", from: "Confirmed payment ledger", origin: null, readAtClock: null, timezone: "UTC", settleDays: 0 });
  const preview = await ctx.services.solutions.upgradeMetrics(org.id, fn.id, { dryRun: true });
  expect(preview).toContain("create reconciled-amount-outstanding");
  expect(await ctx.services.solutions.upgradeMetrics(org.id, fn.id)).toEqual(preview);
  expect(await ctx.services.solutions.upgradeMetrics(org.id, fn.id)).toEqual([]);
  expect(await ctx.services.facts.listMeasures(org.id, fn.id)).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: old.id, key: old.key, meaning: null }),
    expect.objectContaining({ id: customCash.id, key: customCash.key, meaning: null }),
    expect.objectContaining({ key: "reconciled-amount-outstanding", meaning: expect.objectContaining({ sourceStatus: "unconfigured" }) }),
  ]));
});
