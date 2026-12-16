import { drizzle } from "drizzle-orm/postgres-js";
import { KpiDefine, MeasureDefine } from "@hindsightai/shared";
import { schema } from "@hindsightai/db";
import { createProgressService } from "../../src/services/progress";
import { createBusinessFunction, createCompany, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext(); });
afterAll(() => ctx.close());

it("reads the requested reporting days from a year of observations received the following day", async () => {
  const { id: companyId } = await createCompany(ctx);
  const team = await createTeam(ctx, companyId);
  const { id: functionId } = await createBusinessFunction(ctx, companyId, { teamId: team.id, slug: "history", name: "History" });
  const metric = await ctx.db.transaction(tx => ctx.services.facts.defineWithin(tx, companyId, functionId, MeasureDefine.parse({
    name: "Daily traffic", key: "daily-traffic", source: "agent", from: "Analytics",
    meaning: { subject: "function", reading: "period_total", question: "How many visits occurred during the reporting day?" },
  })));
  await ctx.services.kpis.define(companyId, functionId, KpiDefine.parse({
    key: metric.key, name: metric.name, measureId: metric.id, calculation: { kind: "latest", timezone: "UTC", unit: "count" },
  }));
  // Hourly snapshots of a day's running total. The last one closes that reporting day.
  await ctx.sql`
    insert into flywheel.facts (id, company_id, business_function_id, measure_id, value, read_at, effective_date, created_at, source, observation_key)
    select gen_random_uuid(), ${companyId}, ${functionId}, ${metric.id}, d + h,
      date '2024-01-01' + d + interval '1 day' + h * interval '1 minute',
      date '2024-01-01' + d, date '2024-01-01' + d + interval '2 days', 'agent', d || '-' || h
    from generate_series(0,364) d cross join generate_series(0,23) h`;
  await ctx.sql`analyze flywheel.facts`;
  const queries: Array<{ query: string; params: string[] }> = [];
  const db = drizzle(ctx.sql, { schema, logger: { logQuery(query, params) { queries.push({ query, params: params.map(String) }); } } });
  const service = createProgressService({ db, now: () => new Date("2025-01-03T12:00:00Z") });
  const run = async () => {
    queries.length = 0;
    const start = performance.now();
    const result = await service.read(companyId, functionId, { from: "2024-06-01", to: "2024-06-03" });
    return { ms: performance.now() - start, queries: queries.length, measure: result.measures[0]! };
  };
  const typed = await run();
  const seriesSql = queries.find(entry => entry.query.includes("newer.revision"));
  expect(typed.measure.points.map(point => point.value)).toEqual([175, 176, 177]);
  expect(typed.measure.metric?.headline).toEqual({ day: "2024-06-03", value: 177 });
  // Operators can compare both readers on the same fixture without altering a stored observation.
  vi.stubEnv("FLYWHEEL_METRIC_READER", "legacy");
  try {
    const legacy = await run();
    expect(legacy.measure.points.map(point => point.value)).toEqual([174, 175, 176]);
    if (process.env.FLYWHEEL_METRIC_BENCH === "1") {
      if (!seriesSql) throw new Error("Missing observation series query");
      const plan = await ctx.sql.unsafe("explain (analyze, buffers, format text) " + seriesSql.query, seriesSql.params);
      const timings = { typed: [] as number[], legacy: [] as number[] };
      for (let iteration = 0; iteration < 7; iteration++) {
        const order = iteration % 2 ? ["typed", "legacy"] as const : ["legacy", "typed"] as const;
        for (const reader of order) {
          vi.stubEnv("FLYWHEEL_METRIC_READER", reader);
          timings[reader].push((await run()).ms);
        }
      }
      const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
      process.stdout.write(JSON.stringify({ facts: 365 * 24,
        typed: { medianMs: median(timings.typed), queries: typed.queries },
        legacy: { medianMs: median(timings.legacy), queries: legacy.queries },
        plan: plan.map(row => row["QUERY PLAN"]) }) + "\n");
    }
  } finally {
    vi.unstubAllEnvs();
  }
});
