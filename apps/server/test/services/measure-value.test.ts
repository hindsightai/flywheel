import { eq } from "drizzle-orm";
import { businessFunctions, deliverableTypes, facts, kpis, measures, newId, workProducts } from "@hindsight-os/db";
import { MeasureDefine, PACING_DEFAULTS } from "@hindsight-os/shared";
import { hoursAfterSentOut, isEarly, isSettled, measureValues, seriesOf, valueOn } from "../../src/services/measure-value";
import { createBusinessFunction, createCompany, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

const day = (d: string) => new Date(`${d}T12:00:00Z`);
const r = (value: number, d: string) => ({ value, readAt: day(d), workProduct: null });
/** Every reading counts as settled, so these tests check the combine alone. */
const settledAll = () => true;
const readings = [r(1, "2026-11-01"), r(5, "2026-11-03"), r(9, "2026-11-10")];

describe("the value of a measure", () => {
  it("latest: the last settled reading on or before the day", () => {
    expect(valueOn(readings, { combine: "latest", windowDays: null }, day("2026-11-05"), settledAll)).toBe(5);
  });
  it("sum: the readings in the window before the day", () => {
    expect(valueOn(readings, { combine: "sum", windowDays: 7 }, day("2026-11-10"), settledAll)).toBe(14);
  });
  it("a sum with no window of its own uses measureWindowDays", () => {
    expect(valueOn(readings, { combine: "sum", windowDays: null, measureWindowDays: 3 }, day("2026-11-10"), settledAll)).toBe(9);
    expect(valueOn(readings, { combine: "sum", windowDays: null }, day("2026-11-10"), settledAll)).toBe(valueOn(readings, { combine: "sum", windowDays: PACING_DEFAULTS.measureWindowDays }, day("2026-11-10"), settledAll));
  });
  it("a reading that is not settled does not count", () => {
    const settled = (reading: { value: number }) => reading.value !== 5;
    expect(valueOn(readings, { combine: "latest", windowDays: null }, day("2026-11-05"), settled)).toBe(1);
  });
  it("a reading on a work product is settled after its result wait", () => {
    const wp = { sentOutAt: day("2026-11-01"), resultAfterHours: 72 };
    expect(isSettled({ readAt: day("2026-11-03"), workProduct: wp }, 0, day("2026-11-10"))).toBe(false);
    expect(isSettled({ readAt: day("2026-11-05"), workProduct: wp }, 0, day("2026-11-10"))).toBe(true);
  });
  it("a reading at the exact end of the result wait is settled, and one a moment before is not", () => {
    const wp = { sentOutAt: day("2026-11-01"), resultAfterHours: 72 };
    const end = new Date(day("2026-11-04").getTime());
    expect(isSettled({ readAt: end, workProduct: wp }, 0, day("2026-11-10"))).toBe(true);
    expect(isSettled({ readAt: new Date(end.getTime() - 1), workProduct: wp }, 0, day("2026-11-10"))).toBe(false);
  });
  it("a reading from before the end of the result wait is early, with the whole hours after the work product went out", () => {
    const wp = { sentOutAt: day("2026-11-01"), resultAfterHours: 168 };
    const at = (hours: number) => new Date(wp.sentOutAt.getTime() + hours * 3_600_000);
    expect([24, 72.5, 167.9].map((hours) => [isEarly(wp, at(hours)), hoursAfterSentOut(wp.sentOutAt, at(hours))])).toEqual([[true, 24], [true, 72], [true, 167]]);
    expect([isEarly(wp, at(168)), hoursAfterSentOut(wp.sentOutAt, at(168))]).toEqual([false, 168]);
  });
  it("no reading is early on a work product that did not go out, on a kind of work with no result wait, or on no work product", () => {
    expect(isEarly({ sentOutAt: null, resultAfterHours: 168 }, day("2026-11-02"))).toBe(false);
    expect(isEarly({ sentOutAt: day("2026-11-01"), resultAfterHours: null }, day("2026-11-02"))).toBe(false);
    expect(isEarly(null, day("2026-11-02"))).toBe(false);
    expect(hoursAfterSentOut(null, day("2026-11-02"))).toBeNull();
    expect(hoursAfterSentOut(day("2026-11-03"), day("2026-11-02"))).toBeNull();
  });
  it("a reading on a kind of work with no result wait uses the measure's settle days", () => {
    const wp = { sentOutAt: day("2026-11-01"), resultAfterHours: null };
    expect(isSettled({ readAt: day("2026-11-08"), workProduct: wp }, 3, day("2026-11-10"))).toBe(false);
    expect(isSettled({ readAt: day("2026-11-06"), workProduct: wp }, 3, day("2026-11-10"))).toBe(true);
  });
  it("ratio: the sum of the readings over the sum of the denominator's readings, in percent for a percent unit", () => {
    const below = [r(10, "2026-11-04"), r(10, "2026-11-08")];
    expect(valueOn(readings, { combine: "ratio", windowDays: 7, unit: "percent", denominator: { readings: below, settleDays: 0 } }, day("2026-11-10"), settledAll)).toBe(70);
    expect(valueOn(readings, { combine: "ratio", windowDays: 7, unit: "count", denominator: { readings: below, settleDays: 0 } }, day("2026-11-10"), settledAll)).toBe(0.7);
    expect(valueOn(readings, { combine: "ratio", windowDays: 7, denominator: { readings: [], settleDays: 0 } }, day("2026-11-10"), settledAll)).toBeNull();
  });
  it("a reading with no work product is settled after the measure's settle days", () => {
    expect(isSettled({ readAt: day("2026-11-08"), workProduct: null }, 3, day("2026-11-10"))).toBe(false);
    expect(isSettled({ readAt: day("2026-11-06"), workProduct: null }, 3, day("2026-11-10"))).toBe(true);
  });
  it("no settled reading gives null", () => {
    expect(valueOn([], { combine: "latest", windowDays: null }, day("2026-11-10"), settledAll)).toBeNull();
  });
  it("the series has one point for each day with a value", () => {
    const series = seriesOf(readings, { combine: "latest", windowDays: null, settleDays: 0 }, day("2026-10-31"), day("2026-11-03"), day("2026-11-10"));
    expect(series).toEqual([
      { day: "2026-11-01", value: 1 },
      { day: "2026-11-02", value: 1 },
      { day: "2026-11-03", value: 5 },
    ]);
  });
});

describe("measureValues", () => {
  let ctx: TestContext;
  let companyId: string;
  let functionId: string;
  beforeAll(async () => {
    ctx = await createTestContext({}, { databaseSuffix: "measurevalue" });
  }, 120_000);
  beforeEach(async () => {
    await ctx.reset();
    companyId = (await createCompany(ctx)).id;
    const team = await createTeam(ctx, companyId, { name: "Search", slug: "search" });
    functionId = (await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Search", slug: "search", deliverableTypes: [{ key: "page", label: "Page", fields: [] }] })).id;
  });
  afterAll(() => ctx.close());

  it("reads the combine of the KPI row, the settle days, the result wait and the function's window", async () => {
    const measure = await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "clicks", name: "Clicks", source: "agent", from: "An agent of the team" }));
    await ctx.db.update(measures).set({ settleDays: 2 }).where(eq(measures.id, measure.id));
    await ctx.db.update(businessFunctions).set({ pacing: { measureWindowDays: 10 } }).where(eq(businessFunctions.id, functionId));
    await ctx.db.update(kpis).set({ combine: "sum" }).where(eq(kpis.measureId, measure.id));
    const [type] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, functionId));
    await ctx.db.update(deliverableTypes).set({ resultAfterHours: 48 }).where(eq(deliverableTypes.id, type!.id));
    const wpId = newId();
    await ctx.db.insert(workProducts).values({ id: wpId, companyId, businessFunctionId: functionId, typeId: type!.id, title: "One page", source: "agent", sentOutAt: day("2026-11-01") });
    const fact = (value: number, d: string, workProductId: string | null = null) => ({ id: newId(), companyId, measureId: measure.id, businessFunctionId: functionId, workProductId, value: String(value), source: "agent" as const, readAt: day(d) });
    await ctx.db.insert(facts).values([fact(4, "2026-11-02", wpId), fact(6, "2026-11-04", wpId), fact(10, "2026-11-05"), fact(100, "2026-11-09")]);

    const values = await measureValues(ctx.db, companyId, functionId, "clicks");
    expect(values).not.toBeNull();
    const kpi = (await ctx.db.select().from(kpis).where(eq(kpis.measureId, measure.id)))[0]!;
    expect(values!.combine).toMatchObject({ combine: "sum", windowDays: kpi.windowDays, measureWindowDays: 10, settleDays: 2 });
    // 4 is read before its result wait ends, and 100 is inside the settle days.
    const settled = values!.readings.filter((reading) => isSettled(reading, values!.combine.settleDays, day("2026-11-10"))).map((reading) => reading.value);
    expect(settled.sort((a, b) => a - b)).toEqual([6, 10]);
    expect(await measureValues(ctx.db, companyId, functionId, "no-such-measure")).toBeNull();
  });

  it("a measure declared with settleDays keeps it, and a reading younger than that does not change the value", async () => {
    const measure = await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "signups", name: "Sign-ups", source: "agent", from: "An agent of the team", settleDays: 2 }));
    expect(measure.settleDays).toBe(2);
    expect((await ctx.db.select().from(measures).where(eq(measures.id, measure.id)))[0]!.settleDays).toBe(2);
    const now = day("2026-11-10");
    const fact = (value: number, at: Date) => ({ id: newId(), companyId, measureId: measure.id, businessFunctionId: functionId, value: String(value), source: "agent" as const, readAt: at });
    await ctx.db.insert(facts).values([fact(7, new Date(now.getTime() - 3 * 86_400_000)), fact(9, new Date(now.getTime() - 86_400_000))]);
    const values = (await measureValues(ctx.db, companyId, functionId, "signups"))!;
    expect(valueOn(values.readings, values.combine, now, (reading, settleDays) => isSettled(reading, settleDays, now))).toBe(7);
  });

  it("a measure declared with no settleDays has 0", async () => {
    const measure = await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "visits", name: "Visits", source: "agent", from: "An agent of the team" }));
    expect(measure.settleDays).toBe(0);
  });
});
