import { and, eq } from "drizzle-orm";
import { businessFunctions, facts, hypotheses, measures, newId, tasks, teamTests } from "@hindsight-os/db";
import { MeasureDefine, type TeamTest } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, startRun } from "../support/fixtures";
import { expectFactLines } from "../support/fact-lines";
import { createTestContext, type TestContext } from "../support/harness";
import { OTHER_CAUSES_LIMIT, periodStats, spreadOf, TEAM_TEST_REVIEW_TITLE, teamTestPlan } from "../../src/services/team-tests";

/** PRD 4.10 and AC 20: a team test compares periods of one measure. */

const DAY_MS = 86_400_000;

describe("teamTestPlan", () => {
  it("compares the period before the start day with one period after it, which starts once the readings settle", () => {
    const plan = teamTestPlan({ startOn: "2026-11-10", periodDays: 7, alternate: false }, 2);
    expect(plan.periods).toEqual([
      { startOn: "2026-11-03", endOn: "2026-11-09", withChange: false },
      { startOn: "2026-11-12", endOn: "2026-11-18", withChange: true },
    ]);
    // The review day is the day after the last period, plus the settle time.
    expect(plan.reviewOn).toBe("2026-11-21");
  });

  it("with alternate, gives change, revert, change after the period before, each after its settle time", () => {
    const plan = teamTestPlan({ startOn: "2026-11-10", periodDays: 7, alternate: true }, 1);
    expect(plan.periods.map((period) => [period.startOn, period.endOn, period.withChange])).toEqual([
      ["2026-11-03", "2026-11-09", false],
      ["2026-11-11", "2026-11-17", true],
      ["2026-11-19", "2026-11-25", false],
      ["2026-11-27", "2026-12-03", true],
    ]);
    expect(plan.switchDays).toEqual(["2026-11-10", "2026-11-18", "2026-11-26"]);
    expect(plan.reviewOn).toBe("2026-12-05");
  });
});

describe("periodStats", () => {
  const at = (day: string) => new Date(`${day}T12:00:00Z`);
  const reading = (value: number, day: string) => ({ value, readAt: at(day), workProduct: null });
  const periods = [
    { startOn: "2026-11-01", endOn: "2026-11-03", withChange: false },
    { startOn: "2026-11-05", endOn: "2026-11-07", withChange: true },
  ];

  it("gives the median, the spread and the count of the settled readings in each period", () => {
    const stats = periodStats([reading(10, "2026-11-01"), reading(12, "2026-11-02"), reading(20, "2026-11-03"), reading(30, "2026-11-05"), reading(32, "2026-11-06")], periods, 0, at("2026-11-20"), "UTC");
    expect(stats).toEqual([
      { ...periods[0], median: 12, spread: 2, count: 3 },
      { ...periods[1], median: 31, spread: 1, count: 2 },
    ]);
  });

  it("leaves out a reading in the settle gap after the change, and a reading that is not settled yet", () => {
    const stats = periodStats([reading(99, "2026-11-04"), reading(30, "2026-11-05"), reading(31, "2026-11-07")], periods, 2, at("2026-11-08"), "UTC");
    // The reading of 2026-11-07 is one day old. It settles after two days.
    expect(stats[1]).toMatchObject({ median: 30, count: 1 });
    expect(stats[0]).toMatchObject({ median: null, spread: null, count: 0 });
  });

  it("the spread is the median distance from the median", () => {
    expect(spreadOf([1, 2, 3, 4, 100])).toBe(1);
    expect(spreadOf([])).toBeNull();
  });
});

describe("team tests on the database", () => {
  let ctx: TestContext;
  let companyId: string;
  let functionId: string;
  let teamId: string;
  let teamHypothesisId: string;
  let lead: { id: string; apiKey: { token: string } };
  let writer: { id: string; apiKey: { token: string } };

  const dayAt = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

  beforeAll(async () => {
    ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "teamtests" });
  }, 120_000);
  beforeEach(async () => {
    await ctx.reset();
    companyId = ((await createCompany(ctx)) as { id: string }).id;
    const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    [lead, writer] = [await hire("Editor"), await hire("Writer")];
    teamId = (await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [lead.id, writer.id] })).id;
    functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Site", slug: "site" })).id;
    await ctx.db.update(businessFunctions).set({ leadAgentId: lead.id, status: "running" }).where(eq(businessFunctions.id, functionId));
    await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }));
    teamHypothesisId = await aHypothesis("team", "short-titles");
  });
  afterAll(() => ctx.close());

  async function aHypothesis(scope: "team" | "piece", slug: string): Promise<string> {
    const id = newId();
    await ctx.db.insert(hypotheses).values({ id, companyId, teamId, businessFunctionId: functionId, slug, title: slug, statement: "Short titles bring more readers.", measureKey: "readers", expected: {}, scope, status: "testing" });
    return id;
  }
  const on = async (agent: { id: string; apiKey: { token: string } }) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, null)).id);
  const start = async (over: Record<string, unknown> = {}, agent = writer) =>
    ctx.request("POST", "/api/v1/agents/me/team-tests", { businessFunctionId: functionId, hypothesisId: teamHypothesisId, measureKey: "readers", change: "Titles under eight words on every page.", startOn: dayAt(1), periodDays: 7, ...over }, await on(agent));
  /** One reading of `readers` on each day from `fromDays` to `toDays` after today, with the value `value`. */
  async function readings(fromDays: number, toDays: number, value: (n: number) => number) {
    const [measure] = await ctx.db.select().from(measures).where(and(eq(measures.businessFunctionId, functionId), eq(measures.key, "readers")));
    const rows = [];
    for (let n = fromDays; n <= toDays; n += 1) rows.push({ id: newId(), companyId, measureId: measure!.id, businessFunctionId: functionId, value: String(value(n)), source: "agent" as const, readAt: new Date(Date.now() + n * DAY_MS) });
    await ctx.db.insert(facts).values(rows);
  }
  const reviewTasks = () => ctx.db.select().from(tasks).where(and(eq(tasks.businessFunctionId, functionId), eq(tasks.title, TEAM_TEST_REVIEW_TITLE)));

  it("any agent of the team starts a test of a team hypothesis, with the periods and the review day", async () => {
    const res = await start();
    expect(res.status, await res.clone().text()).toBe(201);
    const test = (await res.json()) as TeamTest;
    expect(test).toMatchObject({ status: "running", hypothesisId: teamHypothesisId, measureKey: "readers", periodDays: 7, alternate: false, result: null, otherCausesChecked: null });
    expect(test.periods.map((period) => period.withChange)).toEqual([false, true]);
    expect(test.reviewOn).toBe(dayAt(8));
  });

  it("refuses a hypothesis of scope piece with 400, and a test past maxTeamTests with 409", async () => {
    const piece = await aHypothesis("piece", "long-pages");
    expect((await start({ hypothesisId: piece })).status).toBe(400);
    expect((await start()).status).toBe(201);
    const second = await start();
    expect(second.status).toBe(409);
    expect((await second.json()).error.message).toContain("Most team tests at once");
    // The setting changes the limit with no code change.
    await ctx.db.update(businessFunctions).set({ pacing: { maxTeamTests: 2 } }).where(eq(businessFunctions.id, functionId));
    expect((await start()).status).toBe(201);
  });

  it("refuses an agent of another team with 403, and a measure the function does not declare with 400", async () => {
    const outsider = (await hireAgent(ctx, companyId, { name: "Seller", title: "Seller", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    await createTeam(ctx, companyId, { name: "Sales", slug: "sales-team", agentIds: [outsider.id] });
    expect((await start({}, outsider)).status).toBe(403);
    expect((await start({ measureKey: "clicks" })).status).toBe(400);
  });

  it("on the review day, opens one 'Decide the team test' for the lead with each period's median, spread and count, and the limit", async () => {
    const test = (await (await start({ startOn: dayAt(-20), periodDays: 7 })).json()) as TeamTest;
    await readings(-27, -21, (n) => 100 + Math.abs(n % 2));
    await readings(-20, -14, (n) => 140 + Math.abs(n % 2));
    expect(await ctx.services.teamTests.openDueReviews(new Date())).toBe(1);
    expect(await ctx.services.teamTests.openDueReviews(new Date())).toBe(0);
    const [task] = await reviewTasks();
    expect(task).toMatchObject({ assigneeKind: "agent", assigneeId: lead.id, status: "todo" });
    expect(task!.description).toContain(OTHER_CAUSES_LIMIT);
    expect(OTHER_CAUSES_LIMIT).toBe("A comparison of periods cannot rule out other causes, such as a season or an outside event.");
    expect(task!.description).toContain(test.id);
    expectFactLines(task!.description, "keeping-hypotheses");
    expect(task!.description).toContain(`- Team test: ${test.id}`);
    expect(task!.description).not.toMatch(/decide_team_test|Look for other causes|Decide it/);
    expect(task!.description).toContain("without the change: median 101, spread 0, 7 readings.");
    expect(task!.description).toContain("with the change: median 140, spread 0, 7 readings.");
    const [row] = await ctx.db.select().from(teamTests).where(eq(teamTests.id, test.id));
    expect(row).toMatchObject({ status: "due", reviewTaskId: task!.id });
    expect((row!.result as { periods: unknown[] }).periods).toHaveLength(2);
  });

  it("with alternate, compares the periods with the change against the periods without it", async () => {
    await start({ startOn: dayAt(-30), periodDays: 5, alternate: true });
    await readings(-35, -1, (n) => (n >= -30 && n < -25) || n >= -20 ? 200 : 100);
    expect(await ctx.services.teamTests.openDueReviews(new Date())).toBe(1);
    const [task] = await reviewTasks();
    expect(task!.description).toContain("All periods with the change: median 200, spread 0, 10 readings.");
    expect(task!.description).toContain("All periods without the change: median 100, spread 0, 10 readings.");
  });

  it("a test before its review day opens no task", async () => {
    await start({ startOn: dayAt(-2) });
    expect(await ctx.services.teamTests.openDueReviews(new Date())).toBe(0);
    expect(await reviewTasks()).toEqual([]);
  });

  it("decide without otherCausesChecked gets 400. A decision stores it and adds evidence to the hypothesis", async () => {
    const test = (await (await start({ startOn: dayAt(-20) })).json()) as TeamTest;
    await ctx.services.teamTests.openDueReviews(new Date());
    const decide = async (body: Record<string, unknown>) => ctx.request("POST", `/api/v1/agents/me/team-tests/${test.id}/decide`, body, await on(lead));
    expect((await decide({ decision: "kept", reason: "Readers rose by 40 a day." })).status).toBe(400);
    const res = await decide({ decision: "kept", otherCausesChecked: "No holiday and no outside link in either period.", reason: "Readers rose by 40 a day." });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ status: "decided", decision: "kept", reason: "Readers rose by 40 a day.", otherCausesChecked: "No holiday and no outside link in either period." });
    const [hypothesis] = await ctx.db.select().from(hypotheses).where(eq(hypotheses.id, teamHypothesisId));
    expect(hypothesis!.evidence).toEqual([expect.objectContaining({ kind: "team-test", ref: test.id })]);
    expect((hypothesis!.evidence as Array<{ note: string }>)[0]!.note).toContain("No holiday");
    // A decided test is not decided again.
    expect((await decide({ decision: "reverted", otherCausesChecked: "None.", reason: "Changed my mind." })).status).toBe(409);
    // A decided test does not count against maxTeamTests.
    expect((await start()).status).toBe(201);
  });
});
