import { videoObservations } from "../support/metric-observations";
import { KpiDefine, MeasureDefine, type KpiDefineInput, type MeasureDefineInput, type ReportSource } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { combineValues, windowStart } from "../../src/services/kpis";

let ctx: TestContext;
let companyId: string;
let functionId: string;
let operator: { kind: "user"; id: string };

beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const team = await createTeam(ctx, companyId);
  functionId = (await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Example channel", slug: "example-channel" })).id;
  operator = { kind: "user", id: ctx.operator.id };
});
afterAll(() => ctx.close());

const DAY_MS = 86_400_000;

/**
 * Through the shapes the route parses, so a test gets the defaults a request would get.
 *
 * The measure has no KPI yet, so each test defines the KPI it reads.
 */
const measure = (over: Partial<MeasureDefineInput> = {}) =>
  ctx.db.transaction((tx) => ctx.services.facts.defineWithin(tx, companyId, functionId, MeasureDefine.parse({ key: "video-views", name: "Video views", source: "browser", from: "YouTube Studio", origin: "https://studio.youtube.com", readAtClock: "07:00", ...over })));

const kpi = (over: Partial<KpiDefineInput> & { measureId: string }) =>
  ctx.services.kpis.define(companyId, functionId, KpiDefine.parse({ key: "video-views", name: "Video views", windowDays: 7, ...over }));

/** One reading, so many days ago. The window is read from the clock, so every fact is placed against now. */
const reading = (measureId: string, value: number, daysAgo: number, source: ReportSource = "browser", extraMs = 0) =>
  ctx.services.facts.record(
    companyId,
    { measureId, taskId: null, value, dimensions: {}, sampleSize: null, readAt: new Date(Date.now() - daysAgo * DAY_MS - extraMs).toISOString() },
    operator,
    source,
  );

describe("combining the facts in a window", () => {
  it("takes the newest, the total, the mean, or one total over another", () => {
    expect(combineValues("latest", [22_140, 21_000], [])).toBe(22_140);
    expect(combineValues("sum", [3, 4], [])).toBe(7);
    expect(combineValues("average", [3, 4], [])).toBe(3.5);
    expect(combineValues("ratio", [3], [4])).toBe(0.75);
    // A percent measure answers percent points: 3 invoices of 4 is 75, which the tile prints as "75%".
    expect(combineValues("ratio", [3], [4], "percent")).toBe(75);
    expect(combineValues("ratio", [3], [4], "count")).toBe(0.75);
    // The other three combines are the number itself, whatever the unit.
    expect(combineValues("average", [61.3, 58.7], [], "percent")).toBe(60);
    // A ratio over nothing is not a number anybody can act on.
    expect(combineValues("ratio", [3], [])).toBeNull();
    expect(combineValues("ratio", [3], [0])).toBeNull();
    expect(combineValues("sum", [], [])).toBeNull();
  });

  it("starts the window a whole number of days back", () => {
    const now = new Date("2026-10-28T12:00:00.000Z");
    expect(windowStart(now, 7).toISOString()).toBe("2026-10-21T12:00:00.000Z");
  });
});

describe("reading a KPI", () => {
  it("characterizes the newest individual video as the legacy headline", async () => {
    const views = await measure();
    const metric = await kpi({ measureId: views.id, windowDays: 3650 });
    for (const row of [...videoObservations.vending, videoObservations.toll]) {
      await ctx.services.facts.record(companyId, { measureId: views.id, taskId: null, dimensions: {}, sampleSize: null, ...row }, operator, "browser");
    }
    expect(await ctx.services.kpis.evaluate(companyId, metric.id)).toMatchObject({ value: 3098, factCount: 3 });
  });

  it("answers null and a count of zero when nothing has read it", async () => {
    const views = await measure();
    const row = await kpi({ measureId: views.id });
    // Never zero. Zero is a number somebody could act on.
    expect(await ctx.services.kpis.evaluate(companyId, row.id)).toEqual({ value: null, readAt: null, source: null, verified: false, factCount: 0 });
  });

  it("takes the newest reading, and says when it was read and what read it", async () => {
    const views = await measure();
    const row = await kpi({ measureId: views.id, combine: "latest" });
    await reading(views.id, 21_000, 2);
    const newest = await reading(views.id, 22_140, 1);
    const read = await ctx.services.kpis.evaluate(companyId, row.id);
    expect(read).toMatchObject({ value: 22_140, readAt: newest.readAt, source: "browser", verified: true, factCount: 2 });
  });

  it("adds them, averages them, and divides one measure by another", async () => {
    const views = await measure();
    await reading(views.id, 10, 1);
    await reading(views.id, 30, 2);
    const total = await kpi({ key: "views-total", name: "Views this week", measureId: views.id, combine: "sum" });
    expect((await ctx.services.kpis.evaluate(companyId, total.id)).value).toBe(40);
    const mean = await kpi({ key: "views-mean", name: "Views a day", measureId: views.id, combine: "average" });
    expect((await ctx.services.kpis.evaluate(companyId, mean.id)).value).toBe(20);
    const published = await measure({ key: "videos-published", name: "Videos published", source: "count", from: "video rows", origin: null, readAtClock: null });
    await reading(published.id, 8, 1, "count");
    const perVideo = await kpi({ key: "views-per-video", name: "Views a video", measureId: views.id, combine: "ratio", ratioDenominatorMeasureId: published.id });
    expect((await ctx.services.kpis.evaluate(companyId, perVideo.id)).value).toBe(5);
  });

  /**
   * The spec's own example: percent of invoices paid with no human touch, as a percentage of all invoices.
   *
   * The number is one count over another, and the unit is percent. The tile prints a percent value as percent
   * points, so 3 of 4 has to read 75. A fraction would print "0.8%" for a number that is three quarters.
   */
  it("answers percent points for a ratio whose measure is a percent", async () => {
    const paid = await measure({ key: "paid-with-no-touch", name: "Paid with no human touch", unit: "percent", source: "count", from: "invoice rows", origin: null, readAtClock: null });
    const all = await measure({ key: "invoices", name: "Invoices", source: "count", from: "invoice rows", origin: null, readAtClock: null });
    await reading(paid.id, 3, 1, "count");
    await reading(all.id, 4, 1, "count");
    const row = await kpi({ key: "paid-with-no-touch", name: "Paid with no human touch", measureId: paid.id, combine: "ratio", ratioDenominatorMeasureId: all.id });
    expect((await ctx.services.kpis.evaluate(companyId, row.id)).value).toBe(75);
  });

  it("leaves out a reading one second past the window's edge", async () => {
    const views = await measure();
    const row = await kpi({ measureId: views.id, windowDays: 7, combine: "sum" });
    // Five seconds inside the edge. The edge moves with the clock, so a reading written exactly on it falls out.
    await reading(views.id, 5, 7, "browser", -5000);
    expect(await ctx.services.kpis.evaluate(companyId, row.id)).toMatchObject({ value: 5, factCount: 1 });
    // One second older than the edge, so the number does not count it.
    await reading(views.id, 100, 7, "browser", 1000);
    expect(await ctx.services.kpis.evaluate(companyId, row.id)).toMatchObject({ value: 5, factCount: 1 });
  });

  it("marks the number unverified while one agent-written reading is inside the window", async () => {
    const views = await measure();
    const row = await kpi({ measureId: views.id, combine: "sum" });
    await reading(views.id, 10, 1, "browser");
    expect((await ctx.services.kpis.evaluate(companyId, row.id)).verified).toBe(true);
    await reading(views.id, 10, 2, "agent");
    expect((await ctx.services.kpis.evaluate(companyId, row.id)).verified).toBe(false);
  });

  /**
   * Spec question 6: a count over our own rows can still be worthless.
   *
   * Percent of invoices paid with no human touch is counted from our rows, and it means nothing until the bank
   * confirmed the money arrived. So the KPI names what it rests on, and an agent's word there is enough to mark
   * the whole number unverified.
   */
  it("marks the number unverified when a measure it depends on is an agent's word, or has never been read", async () => {
    const paid = await measure({ key: "paid-with-no-touch", name: "Paid with no human touch", unit: "percent", source: "count", from: "invoice rows", origin: null, readAtClock: null });
    const confirmed = await measure({ key: "bank-confirmed", name: "Bank confirmed", source: "connector", from: "the bank", readAtClock: null });
    const row = await kpi({ key: "paid-with-no-touch", name: "Paid with no human touch", measureId: paid.id, dependsOn: ["bank-confirmed"] });
    await reading(paid.id, 61.3, 1, "count");
    // The bank has said nothing, so the count rests on nothing.
    expect((await ctx.services.kpis.evaluate(companyId, row.id)).verified).toBe(false);
    await reading(confirmed.id, 1, 1, "agent");
    expect((await ctx.services.kpis.evaluate(companyId, row.id)).verified).toBe(false);
    await reading(confirmed.id, 1, 0, "connector");
    expect((await ctx.services.kpis.evaluate(companyId, row.id)).verified).toBe(true);
  });
});

describe("defining a KPI", () => {
  it("refuses a ratio with no denominator, and names the field", async () => {
    const views = await measure();
    await expect(kpi({ measureId: views.id, combine: "ratio" })).rejects.toMatchObject({ status: 400, details: { field: "ratioDenominatorMeasureId" } });
  });

  it("refuses a measure from another company, and a second KPI under one key", async () => {
    const views = await measure();
    await expect(kpi({ measureId: UNKNOWN_ID })).rejects.toMatchObject({ status: 404, details: { field: "measureId" } });
    await kpi({ measureId: views.id });
    await expect(kpi({ measureId: views.id, name: "Video views again" })).rejects.toMatchObject({ status: 409 });
  });

  it("keeps the start value, the target and the day to reach it", async () => {
    const views = await measure();
    const made = await kpi({ measureId: views.id, target: 1000, baseline: 631, baselineAt: "2026-11-10", targetBy: "2027-02-01" });
    expect(made).toMatchObject({ target: 1000, baseline: 631, baselineAt: "2026-11-10", targetBy: "2027-02-01" });
    const [read] = await ctx.services.kpis.readingsOf(companyId, functionId);
    expect(read?.kpi).toMatchObject({ target: 1000, baseline: 631, baselineAt: "2026-11-10", targetBy: "2027-02-01" });
  });

  it("refuses a target with no day to reach it", async () => {
    const views = await measure();
    expect(() => kpi({ measureId: views.id, target: 1000 })).toThrow("A target needs the day you mean to reach it.");
  });

  it("refuses to read a KPI that does not exist", async () => {
    await expect(ctx.services.kpis.evaluate(companyId, UNKNOWN_ID)).rejects.toMatchObject({ status: 404 });
  });
});
