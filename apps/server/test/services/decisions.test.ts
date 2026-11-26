import { and, eq } from "drizzle-orm";
import { businessFunctions, commitments, decisionEffects, experiments, facts, goals, hypotheses, memoryPages, measures, newId, northStars, skills, skillVersions, teamTests } from "@hindsight-os/db";
import { MeasureDefine, type DecisionList } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { medianOver } from "../../src/services/decisions";

/** PRD 4.11 and AC 21: "Decisions from results", with the change of the north star's measure after each decision. */

const DAY_MS = 86_400_000;

describe("medianOver", () => {
  it("is the median of the daily values in the days, and null with none", () => {
    const series = [
      { day: "2026-11-01", value: 1 },
      { day: "2026-11-02", value: 5 },
      { day: "2026-11-03", value: 3 },
      { day: "2026-11-09", value: 100 },
    ];
    expect(medianOver(series, "2026-11-01", "2026-11-03")).toEqual({ median: 3, spread: 2 });
    expect(medianOver(series, "2026-11-04", "2026-11-08")).toEqual({ median: null, spread: null });
  });
});

describe("GET .../business-functions/{id}/decisions", () => {
  let ctx: TestContext;
  let companyId: string;
  let functionId: string;
  let teamId: string;
  let hypothesisId: string;
  let measureId: string;
  let northStarId: string;

  const at = (days: number) => new Date(Date.now() + days * DAY_MS);
  const dayAt = (days: number) => at(days).toISOString().slice(0, 10);

  beforeAll(async () => {
    ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "decisions" });
  }, 120_000);
  beforeEach(async () => {
    await ctx.reset();
    companyId = ((await createCompany(ctx)) as { id: string }).id;
    const lead = (await hireAgent(ctx, companyId, { name: "Editor", title: "Editor", harness: { kind: "fake", config: {} } })) as { id: string };
    teamId = (await createTeam(ctx, companyId, { name: "Site", slug: "site-team", agentIds: [lead.id] })).id;
    functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Site", slug: "site" })).id;
    await ctx.db.update(businessFunctions).set({ leadAgentId: lead.id, pacing: { decisionWindowDays: 7 } }).where(eq(businessFunctions.id, functionId));
    await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }));
    measureId = (await ctx.db.select().from(measures).where(and(eq(measures.businessFunctionId, functionId), eq(measures.key, "readers"))))[0]!.id;
    northStarId = newId();
    await ctx.db.insert(northStars).values({ id: northStarId, companyId, businessFunctionId: functionId, statement: "The site pays for itself.", measureKey: "readers", doneValue: 1_000, status: "active" });
    hypothesisId = newId();
    await ctx.db.insert(hypotheses).values({ id: hypothesisId, companyId, teamId, businessFunctionId: functionId, slug: "long-pages", title: "Long pages", statement: "Long pages keep readers.", measureKey: "readers", expected: {}, scope: "piece", status: "testing" });
    // 100 readers a day before the decisions, 200 a day after them.
    const rows = [];
    for (let n = -40; n <= -1; n += 1) rows.push({ id: newId(), companyId, measureId, businessFunctionId: functionId, value: String(n < -20 ? 100 : 200), source: "agent" as const, readAt: new Date(Date.parse(`${dayAt(n)}T12:00:00Z`)) });
    await ctx.db.insert(facts).values(rows);
  });
  afterAll(() => ctx.close());

  const read = async () => {
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${functionId}/decisions`);
    expect(res.status, await res.clone().text()).toBe(200);
    return (await res.json()) as DecisionList;
  };
  const anEndedGoal = async () => {
    const id = newId();
    await ctx.db.insert(goals).values({ id, companyId, businessFunctionId: functionId, hypothesisId, measureKey: "readers", startValue: 100, target: 200, startOn: dayAt(-50), endOn: dayAt(-21), approach: "Long pages.", status: "met", decision: "Readers doubled.", updatedAt: at(-21) });
    return id;
  };

  it("lists an ended goal with the north star's medians before and after, and the effect once the days after settle", async () => {
    const goalId = await anEndedGoal();
    const list = await read();
    expect(list.items).toEqual([expect.objectContaining({ kind: "goal", subjectId: goalId, decidedOn: dayAt(-21), measureKey: "readers", before: 100, after: 200, settled: true, effect: "helped" })]);
    expect(list.items[0]!.decision).toContain("Readers doubled.");
    expect(list).toMatchObject({ decisions: 1, gains: 1, windowDays: 7 });
  });

  it("takes no direction from a goal on another measure when the north star has no done value", async () => {
    await ctx.db.update(northStars).set({ doneValue: null }).where(eq(northStars.id, northStarId));
    const goalId = await anEndedGoal();
    expect((await read()).items[0]).toMatchObject({ subjectId: goalId, settled: true, effect: "helped" });
    await ctx.db.update(goals).set({ measureKey: "signups" }).where(eq(goals.id, goalId));
    expect((await read()).items[0]).toMatchObject({ subjectId: goalId, settled: true, effect: null });
  });

  it("dates a decision on the day of the function's timezone", async () => {
    const goalId = await anEndedGoal();
    // 03:00 UTC on a day is the evening before in Chicago.
    await ctx.db.update(goals).set({ updatedAt: new Date(Date.parse(`${dayAt(-21)}T03:00:00Z`)) }).where(eq(goals.id, goalId));
    expect((await read()).items[0]).toMatchObject({ subjectId: goalId, decidedOn: dayAt(-21) });
    await ctx.db.insert(commitments).values({ id: newId(), companyId, businessFunctionId: functionId, kind: "clock_slot", times: ["09:00"], timezone: "America/Chicago" });
    expect((await read()).items[0]).toMatchObject({ subjectId: goalId, decidedOn: dayAt(-22) });
  });

  it("says not settled while the days after the decision have not passed, with no effect", async () => {
    await ctx.db.update(hypotheses).set({ status: "held", decision: "Long pages kept readers.", decidedOn: dayAt(-3) }).where(eq(hypotheses.id, hypothesisId));
    const list = await read();
    expect(list.items).toEqual([expect.objectContaining({ kind: "hypothesis", subjectId: hypothesisId, decidedOn: dayAt(-3), settled: false, effect: null })]);
    expect(list).toMatchObject({ decisions: 1, gains: 0 });
  });

  it("lists a decided test, a decided team test and a skill change that names a hypothesis, newest first", async () => {
    const experimentId = newId();
    await ctx.db.insert(experiments).values({ id: experimentId, companyId, businessFunctionId: functionId, question: "Does a long intro help?", choiceField: "intro", values: ["long", "short"], measureId, expected: "More readers.", startedAt: dayAt(-35), reviewOn: dayAt(-22), status: "kept", result: "Short won.", keptValue: "short", hypothesisId, updatedAt: at(-22) });
    const teamTestId = newId();
    await ctx.db.insert(teamTests).values({ id: teamTestId, companyId, businessFunctionId: functionId, hypothesisId, measureKey: "readers", change: "Two pages a day.", startOn: dayAt(-40), periodDays: 7, reviewOn: dayAt(-25), status: "decided", decision: "kept", reason: "Readers rose.", otherCausesChecked: "No holiday.", decidedAt: at(-24) });
    const skillId = newId();
    await ctx.db.insert(skills).values({ id: skillId, companyId, teamId, slug: "writing-long-pages", name: "writing-long-pages", description: "", origin: "authored" });
    const versionId = newId();
    await ctx.db.insert(skillVersions).values({ id: versionId, companyId, skillId, versionNumber: 2, summary: "Long pages held.", reasonHypothesisId: hypothesisId, createdAt: at(-23) });
    // A skill version that names no reason is not a decision.
    await ctx.db.insert(skillVersions).values({ id: newId(), companyId, skillId, versionNumber: 3, summary: "A typo.", createdAt: at(-2) });
    const list = await read();
    expect(list.items.map((row) => [row.kind, row.subjectId])).toEqual([
      ["test", experimentId],
      ["change", versionId],
      ["team-test", teamTestId],
    ]);
    expect(list.items.find((row) => row.kind === "team-test")!.decision).toContain("Readers rose.");
    expect(list.items.find((row) => row.kind === "change")).toMatchObject({ decision: "Long pages held.", measureKey: "readers", title: expect.stringContaining("writing-long-pages") });
  });

  it("writes no effect when the north star gives no direction: no done value and no goal", async () => {
    await ctx.db.update(northStars).set({ doneValue: null }).where(eq(northStars.id, northStarId));
    const skillId = newId();
    await ctx.db.insert(skills).values({ id: skillId, companyId, teamId, slug: "writing-long-pages", name: "writing-long-pages", description: "", origin: "authored" });
    await ctx.db.insert(skillVersions).values({ id: newId(), companyId, skillId, versionNumber: 2, summary: "Long pages held.", reasonHypothesisId: hypothesisId, createdAt: at(-21) });
    const goalId = await anEndedGoal();
    const list = await read();
    const change = list.items.find((row) => row.kind === "change")!;
    expect(change).toMatchObject({ before: 100, after: 200, settled: true, effect: null });
    // A goal gives the direction from its target.
    expect(list.items.find((row) => row.subjectId === goalId)).toMatchObject({ settled: true, effect: "helped" });
    expect(list).toMatchObject({ decisions: 2, gains: 1 });
  });

  /** Plan Task M7, PRD AC 28: the daily job retains the measured effect of each settled decision once. */
  describe("the effect of each decision in memory", () => {
    const BANK = "hos-acme-site-team";
    const effects = () => ctx.hindsight.retained(BANK).filter((item) => item.tags.includes("kind:effect"));
    const daily = (days = 0) => ctx.services.outcomeLoop.daily(at(days));

    it("retains one kind:effect fact with the effect, the goal, the hypothesis and the measure, and makes the effects page", async () => {
      const goalId = await anEndedGoal();
      await daily();
      expect(effects()).toHaveLength(1);
      const [fact] = effects();
      expect(fact!.documentId).toBe(`effect:goal:${goalId}`);
      expect(fact!.tags).toEqual(expect.arrayContaining(["fn:site", "kind:effect", "effect:helped", `goal:${goalId}`, "hypothesis:long-pages", "measure:readers"]));
      expect(fact!.content).toContain("readers to 200 by");
      expect(fact!.content).toContain("Readers doubled.");
      expect(fact!.content).toContain("The median before was 100");
      expect(fact!.content).toContain("the median after was 200");
      expect(fact!.content).toContain("The spread before was 0");
      const pages = await ctx.db.select().from(memoryPages).where(eq(memoryPages.businessFunctionId, functionId));
      expect(pages.filter((row) => row.kind === "effects")).toEqual([expect.objectContaining({ name: "Decisions and their effects", tags: ["fn:site", "kind:effect"] })]);
      await daily(1);
      expect(effects()).toHaveLength(1);
      expect(await ctx.db.select().from(decisionEffects).where(eq(decisionEffects.businessFunctionId, functionId))).toHaveLength(1);
    });

    it("retains nothing for a decision whose days after have not settled", async () => {
      await ctx.db.update(hypotheses).set({ status: "held", decision: "Long pages kept readers.", decidedOn: dayAt(-3) }).where(eq(hypotheses.id, hypothesisId));
      await daily();
      expect(effects()).toEqual([]);
      expect(await ctx.db.select().from(decisionEffects)).toEqual([]);
    });

    it("writes no effect tag when the north star gives no direction", async () => {
      await ctx.db.update(northStars).set({ doneValue: null }).where(eq(northStars.id, northStarId));
      await ctx.db.update(hypotheses).set({ status: "held", decision: "Long pages kept readers.", decidedOn: dayAt(-21) }).where(eq(hypotheses.id, hypothesisId));
      await daily();
      expect(effects()).toHaveLength(1);
      const [fact] = effects();
      expect(fact!.tags).toEqual(expect.arrayContaining(["fn:site", "kind:effect", "hypothesis:long-pages", "measure:readers"]));
      expect(fact!.tags.some((tag) => tag.startsWith("effect:"))).toBe(false);
      expect(fact!.content).toContain("The north star gives no direction, so the server claims no effect.");
    });
  });

  it("with no north star, lists the decisions with no medians and no effect", async () => {
    await ctx.db.update(northStars).set({ status: "ended" }).where(eq(northStars.id, northStarId));
    await anEndedGoal();
    const list = await read();
    expect(list.items).toEqual([expect.objectContaining({ kind: "goal", before: null, after: null, effect: null })]);
    expect(list.gains).toBe(0);
  });
});
