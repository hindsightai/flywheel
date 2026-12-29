import { eq } from "drizzle-orm";
import { agents, businessFunctions, deliverableTypes, facts, newId, workProducts } from "@hindsightai/db";
import type { FunctionProgress } from "@hindsightai/shared";
import { asAgent, createCompany, hireAgent } from "../support/fixtures";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";
import { videoObservations } from "../support/metric-observations";
import { vi } from "vitest";

let ctx: TestContext;
beforeAll(async () => {
  // Legacy fixture for channel metrics, roles and scheduled tasks from the original package.
  ctx = await createLegacyWorkflowContext();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-06T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());
afterAll(() => ctx.close());

it("keeps the video's closing observations after its publication is backdated, without fabricating channel traffic or first-week results", async () => {
  const companyId = (await createCompany(ctx)).id;
  const installed = await ctx.services.solutions.instantiate(
    companyId,
    "run-a-youtube-channel",
    { name: "Studio fixture", variables: {}, harness: { kind: "fake", model: null } },
    { kind: "user", id: ctx.operator.id },
  );
  const functionId = installed.businessFunctionId;
  const [type] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, functionId));
  const views = (await ctx.services.facts.listMeasures(companyId, functionId)).find((m) => m.key === "video-views")!;
  const ids = new Map<string, string>();
  for (const { video, readAt, value } of [
    ...videoObservations.vending.map((r) => ({ video: "Vending machines", ...r })),
    { video: "Toll roads", ...videoObservations.toll },
  ]) {
    if (!ids.has(video)) {
      const id = newId();
      ids.set(video, id);
      await ctx.db
        .insert(workProducts)
        .values({ id, companyId, businessFunctionId: functionId, typeId: type!.id, title: video, source: "person" });
    }
    await ctx.db.insert(facts).values({
      id: newId(),
      companyId,
      businessFunctionId: functionId,
      measureId: views.id,
      workProductId: ids.get(video)!,
      value: String(value),
      createdAt: new Date(readAt),
      readAt: new Date(readAt),
      source: "browser",
    });
  }
  await ctx.db
    .update(workProducts)
    .set({ sentOutAt: new Date(videoObservations.publishedAt) })
    .where(eq(workProducts.businessFunctionId, functionId));
  const get = async (query: string) => {
    const response = await ctx.request(
      "GET",
      `/api/v1/companies/${companyId}/business-functions/${functionId}/progress?from=2026-12-02&to=2026-12-04&${query}`,
    );
    expect(response.status).toBe(200);
    return ((await response.json()) as FunctionProgress).measures;
  };
  const [video] = await get("metricKey=video-views&workProductId=" + ids.get("Vending machines"));
  expect(video?.points.map((p) => p.value)).toEqual([2100, 3098, null]);
  expect(video).toMatchObject({ metric: { headline: { day: "2026-12-03", value: 3098 } } });
  for (const key of ["channel-daily-views", "first-week-video-views"]) {
    const [metric] = await get("metricKey=" + key);
    expect(metric).toMatchObject({ key, metric: { headline: null } });
  }
  // Published Nov 25 at 16:00. The first snapshot lands exactly at 168h and the
  // later 3,098 lifetime value is inside tolerance, but the earliest sample wins.
  await ctx.db
    .update(workProducts)
    .set({ sentOutAt: new Date("2026-11-25T16:00:00Z") })
    .where(eq(workProducts.businessFunctionId, functionId));
  const [comparison] = await get("metricKey=first-week-video-views");
  expect(comparison).toMatchObject({
    metric: { headline: { day: "2026-12-02", value: 1707 }, coverage: { due: 2, observed: 2, missed: 0 } },
  });
  // An exact source-defined first-week total supersedes its approximate snapshot.
  const exactAt = new Date("2026-12-05T10:00:00Z");
  await ctx.db.insert(facts).values({
    id: newId(),
    companyId,
    businessFunctionId: functionId,
    measureId: views.id,
    workProductId: ids.get("Vending machines")!,
    value: "2000",
    dimensions: { checkpointHours: "168" },
    effectiveDate: "2026-12-02",
    source: "browser",
    readAt: exactAt,
    createdAt: exactAt,
  });
  expect((await get("metricKey=first-week-video-views"))[0]).toMatchObject({ metric: { headline: { day: "2026-12-02", value: 1657 } } });
  const daily = (await ctx.services.facts.listMeasures(companyId, functionId)).find((m) => m.key === "channel-daily-views")!;
  const fetched = new Date("2026-12-05T15:00:00Z");
  await ctx.db.insert(facts).values({
    id: newId(),
    companyId,
    businessFunctionId: functionId,
    measureId: daily.id,
    value: "0",
    effectiveDate: "2026-12-03",
    source: "browser",
    readAt: fetched,
    createdAt: fetched,
  });
  const chart = (await get("metricKey=channel-daily-views"))[0]!;
  const tile = (await ctx.services.kpis.readingsOf(companyId, functionId)).find((k) => k.kpi.key === daily.key)!;
  const overview = (await ctx.services.overview.get(companyId)).teams.find((t) => t.mainMeasure?.id === daily.id)!;
  const agent = (await hireAgent(ctx, companyId, { name: "Studio reader", role: "general" })) as { id: string; apiKey: { token: string } };
  const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, functionId));
  await ctx.db.update(agents).set({ teamId: fn!.teamId }).where(eq(agents.id, agent.id));
  const base = `/api/v1/companies/${companyId}/business-functions/${functionId}`;
  const agentResponse = await ctx.request(
    "GET",
    base + "/progress?metricKey=channel-daily-views&from=2026-12-02&to=2026-12-04",
    undefined,
    asAgent(agent.apiKey.token),
  );
  expect(agentResponse.status).toBe(200);
  expect(((await agentResponse.json()) as FunctionProgress).measures[0]?.metric?.headline).toEqual(chart.metric?.headline);
  const scopedKpi = await ctx.request(
    "GET",
    base + "/kpis?metricKey=video-views&workProductId=" + ids.get("Vending machines") + "&from=2026-12-02&to=2026-12-04",
  );
  expect(scopedKpi.status).toBe(200);
  expect(await scopedKpi.json()).toMatchObject({
    items: [{ reading: { value: 3098, metric: { headline: { day: "2026-12-03", value: 3098 } } } }],
  });
  expect(chart.metric?.headline).toEqual({ day: "2026-12-03", value: 0 });
  expect(tile.reading.metric?.headline).toEqual(chart.metric?.headline);
  expect(overview.mainMeasure?.metric?.headline).toEqual(chart.metric?.headline);
}, 30000);

it("weights each percentage by its own sample size and leaves an incomplete day unknown", async () => {
  const { KpiDefine, MeasureDefine } = await import("@hindsightai/shared");
  const { createBusinessFunction, createTeam } = await import("../support/fixtures");
  const companyId = (await createCompany(ctx, { name: "Weights", slug: "weights" })).id;
  const team = await createTeam(ctx, companyId);
  const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Quality", slug: "quality" });
  const measure = await ctx.db.transaction((tx) =>
    ctx.services.facts.defineWithin(
      tx,
      companyId,
      fn.id,
      MeasureDefine.parse({
        key: "quality",
        name: "Quality",
        source: "agent",
        from: "Sampled inspections",
        unit: "percent",
        meaning: { question: "How many inspected units passed?", subject: "work_product", reading: "cumulative_snapshot" },
      }),
    ),
  );
  await ctx.services.kpis.define(
    companyId,
    fn.id,
    KpiDefine.parse({
      key: "quality",
      name: "Pass rate",
      measureId: measure.id,
      calculation: { kind: "weighted_percentage", unit: "percent", timezone: "UTC" },
    }),
  );
  for (const [subject, value, count, day] of [
    ["a", 50, 20, 1],
    ["b", 100, 80, 1],
    ["a", 50, null, 2],
    ["b", 100, 80, 2],
  ] as const) {
    await ctx.db.insert(facts).values({
      id: newId(),
      companyId,
      businessFunctionId: fn.id,
      measureId: measure.id,
      sourceSubjectId: subject,
      source: "agent",
      value: String(value),
      sampleSize: count,
      createdAt: new Date("2026-12-05T12:00:00Z"),
      readAt: new Date(`2026-12-0${day}T12:00:00Z`),
    });
  }
  const p = await ctx.services.progress.read(companyId, fn.id, { from: "2026-12-01", to: "2026-12-02" });
  expect(p.measures[0]?.points.map((p) => p.value)).toEqual([90, null]);
});

it("moves a corrected source interval off its original day only after the revision arrived, and scopes identical keys to each tenant", async () => {
  const { createTeam, createBusinessFunction } = await import("../support/fixtures");
  const { KpiDefine, MeasureDefine } = await import("@hindsightai/shared");
  const { namedSeries } = await import("../../src/services/measure-value");
  const setup = async (slug: string, amount: number) => {
    const { id: companyId } = await createCompany(ctx, { name: slug, slug });
    const team = await createTeam(ctx, companyId);
    const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Traffic", slug: "traffic" });
    const measure = await ctx.db.transaction((tx) =>
      ctx.services.facts.defineWithin(
        tx,
        companyId,
        fn.id,
        MeasureDefine.parse({
          key: "traffic",
          name: "Traffic",
          source: "agent",
          from: "Traffic log",
          meaning: { subject: "function", question: "How many visits?", reading: "period_total" },
        }),
      ),
    );
    await ctx.services.kpis.define(
      companyId,
      fn.id,
      KpiDefine.parse({
        key: "traffic",
        name: "Traffic",
        measureId: measure.id,
        calculation: { kind: "latest", unit: "count", timezone: "America/Los_Angeles" },
      }),
    );
    const fact = { companyId, businessFunctionId: fn.id, measureId: measure.id, source: "agent" as const, observationKey: "period-a" };
    await ctx.db.insert(facts).values({
      id: newId(),
      ...fact,
      value: String(amount),
      effectiveDate: "2026-11-01",
      readAt: new Date("2026-11-02T13:00:00Z"),
      createdAt: new Date("2026-11-02T14:00:00Z"),
    });
    const series = (asOf: string, from = "2026-11-01", to = from) =>
      namedSeries(ctx.db, companyId, fn.id, "traffic", new Date(asOf), { from, to });
    return { fact, series };
  };
  const first = await setup("traffic-fixture", 10);
  const second = await setup("traffic-other", 500);
  const arrived = new Date("2026-11-04T10:00:00Z");
  await ctx.db
    .insert(facts)
    .values({ id: newId(), ...first.fact, value: "9", effectiveDate: "2026-11-02", revision: 2, readAt: arrived, createdAt: arrived });
  expect((await first.series("2026-11-03T12:00:00Z"))?.metric.headline?.value).toBe(10);
  expect((await first.series("2026-11-05T12:00:00Z"))?.metric.headline).toBeNull();
  expect((await first.series("2026-11-05T12:00:00Z", "2026-11-02"))?.metric.headline?.value).toBe(9);
  expect((await second.series("2026-11-05T12:00:00Z"))?.metric.headline?.value).toBe(500);
  await ctx.db.insert(facts).values({
    id: newId(), ...first.fact, observationKey: "future-period", effectiveDate: "2026-11-10", value: "10000",
    readAt: new Date("2026-11-04T10:00:00Z"), createdAt: new Date("2026-11-04T10:00:00Z")
  });
  expect((await first.series("2026-11-05T12:00:00Z", "2026-11-10"))?.metric.headline).toBeNull();
  vi.setSystemTime(new Date("2026-11-18T02:00:00Z"));
  const dashboard = await ctx.services.progress.read(first.fact.companyId, first.fact.businessFunctionId, {});
  expect(dashboard.measures[0]?.metric).toMatchObject({ headline: null, period: { from: "2026-11-11", to: "2026-11-17" } });
});

it("keeps both occurrences of the repeated hour and the last minute of the 25-hour source day", async () => {
  const { createBusinessFunction, createTeam } = await import("../support/fixtures");
  const { KpiDefine, MeasureDefine } = await import("@hindsightai/shared");
  const companyId = (await createCompany(ctx, { name: "Clock", slug: "clock" })).id;
  const team = await createTeam(ctx, companyId);
  const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Read clock", slug: "read-clock" });
  const measure = await ctx.db.transaction((tx) =>
    ctx.services.facts.defineWithin(
      tx,
      companyId,
      fn.id,
      MeasureDefine.parse({
        key: "balance",
        name: "Balance",
        source: "agent",
        from: "Reconciled register",
        meaning: { question: "What was the latest balance?", subject: "function", reading: "dated_balance" },
      }),
    ),
  );
  await ctx.services.kpis.define(
    companyId,
    fn.id,
    KpiDefine.parse({
      key: "balance",
      name: "Balance",
      measureId: measure.id,
      calculation: { kind: "latest", unit: "count", timezone: "America/Los_Angeles" },
    }),
  );
  for (const [instant, value] of [
    ["2026-11-01T08:30:00Z", 1],
    ["2026-11-01T09:30:00Z", 2],
    ["2026-11-02T07:59:00Z", 3],
    ["2026-11-02T08:00:00Z", 4],
  ] as const) {
    await ctx.db
      .insert(facts)
      .values({
        id: newId(),
        companyId,
        businessFunctionId: fn.id,
        measureId: measure.id,
        source: "agent",
        value: String(value),
        readAt: new Date(instant),
        createdAt: new Date(instant),
      });
  }
  const result = await ctx.services.progress.read(companyId, fn.id, { from: "2026-11-01", to: "2026-11-02" });
  expect(result.measures[0]?.points.map((p) => p.value)).toEqual([3, 4]);
});
