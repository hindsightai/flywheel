import { videoObservations } from "../support/metric-observations";
import { and, eq } from "drizzle-orm";
import { businessFunctions, deliverableTypes, facts, goals, kpis, measures, newId, workProducts } from "@hindsightai/db";
import type { FunctionProgress } from "@hindsightai/shared";
import { asAgent, createCompany, createTask, hireAgent, startRun } from "../support/fixtures";
import { updateKpiTarget } from "../../src/repos/facts";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";
import { seedPlan } from "../support/open-the-plan";

/**
 * Task 4.4: "Is this team getting better?"
 *
 * The function's numbers per day, the changes made to the team with their reasons, and the median per value of
 * one choice. Task 4.6 reads the medians to compare two values of one choice.
 */

let ctx: TestContext;
let companyId: string;
let functionId: string;
let pipelineId: string;
let agentIds: string[];

beforeAll(async () => {
  // Legacy fixture for plan-first catalog contracts and provisioning.
  ctx = await createLegacyWorkflowContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const made = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Example channel", variables: {}, harness: { kind: "fake", model: null } }, { kind: "user", id: ctx.operator.id });
  functionId = made.businessFunctionId;
  // This suite exercises the pre-upgrade fallback and its original per-measure KPI.
  await ctx.db.delete(kpis).where(and(eq(kpis.businessFunctionId, functionId), eq(kpis.key, "first-week-video-views")));
  await ctx.db.update(kpis).set({ calculation: null }).where(eq(kpis.businessFunctionId, functionId));
  await ctx.db.update(measures).set({ meaning: null }).where(eq(measures.businessFunctionId, functionId));
  pipelineId = made.pipelineId;
  agentIds = made.agentIds;
});
afterAll(() => ctx.close());

const person = () => ({ kind: "user" as const, id: ctx.operator.id });

const progress = async (query = "", company = companyId, headers?: Record<string, string>) => {
  const res = await ctx.request("GET", `/api/v1/companies/${company}/business-functions/${functionId}/progress${query}`, undefined, headers);
  return { res, body: (await res.json()) as FunctionProgress };
};

async function measureOf(unit: "count" | "percent") {
  const measure = (await ctx.services.facts.listMeasures(companyId, functionId)).find((candidate) => candidate.key === (unit === "percent" ? "average-percentage-viewed" : "video-views"));
  if (!measure) throw new Error(`The YouTube entry reports no ${unit} measure`);
  return measure;
}

/** One reading, written as the server writes it. The dimensions stand for the choices the server copies. */
async function read(measureId: string, value: number, readAt: string, options: { taskId?: string | null; dimensions?: Record<string, string> } = {}) {
  await ctx.services.facts.record(companyId, { measureId, taskId: options.taskId ?? null, value, dimensions: options.dimensions ?? {}, sampleSize: null, readAt }, null, "agent");
}

const deliverable = async (title: string) => ((await createTask(ctx, companyId, { title, businessFunctionId: functionId })) as { id: string }).id;

describe("GET .../business-functions/{id}/progress", () => {
  it("characterizes the empty legacy series after publication is backdated", async () => {
    const views = await measureOf("count");
    const [type] = await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, functionId));
    for (const [title, rows] of [["Vending", videoObservations.vending], ["Toll", [videoObservations.toll]]] as const) {
      const workProductId = newId();
      await ctx.db.insert(workProducts).values({ id: workProductId, companyId, businessFunctionId: functionId, typeId: type!.id, title, source: "person" });
      for (const row of rows) await ctx.db.insert(facts).values({ id: newId(), companyId, measureId: views.id, businessFunctionId: functionId, workProductId, value: String(row.value), source: "browser", readAt: new Date(row.readAt) });
      await ctx.db.update(workProducts).set({ sentOutAt: new Date(videoObservations.publishedAt) }).where(eq(workProducts.id, workProductId));
    }
    const { body } = await progress("?from=2026-12-02&to=2026-12-03");
    expect(body.measures.find((entry) => entry.measureId === views.id)?.points.map((point) => point.value)).toEqual([null, null]);
  });

  it("returns one point per day for each measure, with the readings each day is over", async () => {
    const views = await measureOf("count");
    const first = await deliverable("Video one");
    const second = await deliverable("Video two");
    await read(views.id, 1_000, "2026-10-01T08:00:00.000Z", { taskId: first });
    await read(views.id, 1_200, "2026-10-01T20:00:00.000Z", { taskId: first });
    await read(views.id, 300, "2026-10-01T12:00:00.000Z", { taskId: second });
    await read(views.id, 1_500, "2026-10-03T12:00:00.000Z", { taskId: first });

    const { res, body } = await progress("?from=2026-10-01&to=2026-10-03");
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ businessFunctionId: functionId, from: "2026-10-01", to: "2026-10-03", choice: null });
    const series = body.measures.find((measure) => measure.measureId === views.id)!;
    expect(series).toMatchObject({ key: views.key, name: views.name, unit: "count", lastReadAt: "2026-10-03T12:00:00.000Z", choices: null });
    // A count is the sum of the day's readings. A deliverable read twice in one day counts once, with its newest reading.
    expect(series.points).toEqual([
      { day: "2026-10-01", value: 1_500, readings: 2 },
      { day: "2026-10-02", value: null, readings: 0 },
      { day: "2026-10-03", value: 1_500, readings: 1 },
    ]);
    // Every measure of the function has a series, with a reading or without one.
    expect(body.measures.map((measure) => measure.measureId).sort()).toEqual((await ctx.services.facts.listMeasures(companyId, functionId)).map((measure) => measure.id).sort());
  });

  it("leaves an early reading of a work product out of the day's value, the count of readings, the last read time and the medians", async () => {
    const views = await measureOf("count");
    const [type] = await ctx.db.update(deliverableTypes).set({ resultAfterHours: 168 }).where(eq(deliverableTypes.businessFunctionId, functionId)).returning();
    const workProductId = newId();
    await ctx.db.insert(workProducts).values({ id: workProductId, companyId, businessFunctionId: functionId, typeId: type!.id, title: "Video one", source: "person", sentOutAt: new Date("2026-10-01T00:00:00.000Z") });
    const readOn = (value: number, readAt: string) => ctx.db.insert(facts).values({ id: newId(), companyId, measureId: views.id, businessFunctionId: functionId, workProductId, value: String(value), source: "agent", dimensions: { hook: "question" }, readAt: new Date(readAt) });
    // 36 hours after the work went out, the result wait of 168 hours has not ended.
    await readOn(400, "2026-10-02T12:00:00.000Z");
    await readOn(2_000, "2026-10-08T12:00:00.000Z");
    await read(views.id, 50, "2026-10-02T09:00:00.000Z");

    const { body } = await progress("?from=2026-10-02&to=2026-10-09&choice=hook");
    const series = body.measures.find((measure) => measure.measureId === views.id)!;
    expect(series.points.filter((point) => point.readings > 0)).toEqual([
      { day: "2026-10-02", value: 50, readings: 1 },
      { day: "2026-10-08", value: 2_000, readings: 1 },
    ]);
    expect(series.lastReadAt).toBe("2026-10-08T12:00:00.000Z");
    expect(series.choices).toEqual([{ value: "question", median: 2_000, sampleSize: 1 }]);
    // Only early readings in the window: the measure has no number.
    const early = (await progress("?from=2026-10-02&to=2026-10-02&choice=hook")).body.measures.find((measure) => measure.measureId === views.id)!;
    expect(early).toMatchObject({ points: [{ day: "2026-10-02", value: 50, readings: 1 }], choices: [] });
  });

  it("gives each measure the target, the day and the start value of its KPI", async () => {
    const views = await measureOf("count");
    const kpi = (await ctx.services.kpis.readingsOf(companyId, functionId)).map((reading) => reading.kpi).find((candidate) => candidate.measureId === views.id)!;
    await updateKpiTarget(ctx.db, kpi.id, { target: "1000", baseline: "631", baselineAt: "2026-11-07", targetBy: "2027-02-01" });
    const { body } = await progress("?from=2026-10-01&to=2026-10-01");
    expect(body.measures.find((measure) => measure.measureId === views.id)).toMatchObject({ target: 1_000, targetBy: "2027-02-01", baseline: 631, baselineAt: "2026-11-07" });
    const other = body.measures.find((measure) => measure.measureId !== views.id)!;
    expect(other).toMatchObject({ target: null, targetBy: null, baseline: null, baselineAt: null });
  });

  it("counts a number about the whole function once a day, with its newest reading", async () => {
    const views = await measureOf("count");
    await read(views.id, 40_000, "2026-10-01T08:00:00.000Z");
    await read(views.id, 41_000, "2026-10-01T20:00:00.000Z");
    await read(views.id, 42_000, "2026-10-02T08:00:00.000Z");
    const { body } = await progress("?from=2026-10-01&to=2026-10-02");
    expect(body.measures.find((measure) => measure.measureId === views.id)!.points).toEqual([
      { day: "2026-10-01", value: 41_000, readings: 1 },
      { day: "2026-10-02", value: 42_000, readings: 1 },
    ]);
  });

  it("gives a percent as the mean of the day's readings", async () => {
    const percent = await measureOf("percent");
    await read(percent.id, 40, "2026-10-01T08:00:00.000Z", { taskId: await deliverable("Video one") });
    await read(percent.id, 60, "2026-10-01T09:00:00.000Z", { taskId: await deliverable("Video two") });
    const { body } = await progress("?from=2026-10-01&to=2026-10-01");
    expect(body.measures.find((measure) => measure.measureId === percent.id)!.points).toEqual([{ day: "2026-10-01", value: 50, readings: 2 }]);
  });

  it("answers the last 30 days when the caller names no window", async () => {
    const { res, body } = await progress();
    expect(res.status).toBe(200);
    expect(body.measures[0]!.points).toHaveLength(30);
    expect(body.to).toBe(new Date().toISOString().slice(0, 10));
  });

  it("refuses a window whose first day comes after its last", async () => {
    const { res } = await progress("?from=2026-10-05&to=2026-10-01");
    expect(res.status).toBe(400);
  });

  it("lists the changes in the window, each with its time, kind, title, reason and author", async () => {
    const plan = await seedPlan(ctx, companyId, pipelineId);
    await ctx.services.documents.revise(companyId, plan.id, { body: "# Plan\n\n## The process for each measure\n\nName a household name.", summary: "The Ford video got the most views." }, person());
    const rule = await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before a video goes out.", reason: "I want to see each one." }, person());
    await ctx.services.rules.drop(companyId, rule.id, person(), "The videos are good now.");
    const charter = (await ctx.services.documents.list(companyId, "agent", agentIds[0]!)).find((doc) => doc.key === "charter")!;
    await ctx.services.documents.revise(companyId, charter.id, { body: "Lead with the claim.", summary: "Viewers left before the claim." }, person());

    const { res, body } = await progress();
    expect(res.status).toBe(200);
    expect(body.changes).toEqual([
      expect.objectContaining({ kind: "plan", title: null, revisionNumber: 2, agent: null, reason: "The Ford video got the most views.", author: person() }),
      expect.objectContaining({ kind: "rule_added", title: "Ask me before a video goes out.", revisionNumber: null, reason: "I want to see each one.", author: person() }),
      expect.objectContaining({ kind: "rule_dropped", title: "Ask me before a video goes out.", reason: "The videos are good now.", author: person() }),
      expect.objectContaining({ kind: "charter", title: null, revisionNumber: 2, agent: { id: agentIds[0], name: expect.any(String) }, reason: "Viewers left before the claim.", author: person() }),
    ]);
    for (const change of body.changes) expect(Number.isNaN(Date.parse(change.at))).toBe(false);
  });

  it("leaves out a proposal the person declined, because the team did not change", async () => {
    const proposal = await ctx.services.rules.propose(companyId, { businessFunctionId: functionId, text: "Post at noon.", reason: "Noon videos got more views." }, { kind: "agent", id: agentIds[0]! }, null);
    await ctx.services.rules.drop(companyId, proposal.id, person(), "Keep the morning.");
    const { body } = await progress();
    expect(body.changes).toEqual([]);
  });

  /** What the install wrote is where the team starts. It is not a change the team made. */
  it("leaves out what the install wrote", async () => {
    const { body } = await progress();
    expect(body.changes).toEqual([]);
  });

  it("gives the median per value of a choice, with the sample size", async () => {
    const views = await measureOf("count");
    for (const [value, hook] of [
      [100, "question"],
      [300, "question"],
      [200, "question"],
      [1_000, "claim"],
      [2_000, "claim"],
    ] as const) {
      await read(views.id, value, "2026-10-02T12:00:00.000Z", { taskId: await deliverable(`Video ${value}`), dimensions: { hook } });
    }
    // A reading that does not hold the choice is left out of every median.
    await read(views.id, 9_999, "2026-10-02T12:00:00.000Z");

    const { body } = await progress("?from=2026-10-01&to=2026-10-03&choice=hook");
    expect(body.choice).toBe("hook");
    expect(body.measures.find((measure) => measure.measureId === views.id)!.choices).toEqual([
      { value: "question", median: 200, sampleSize: 3 },
      { value: "claim", median: 1_500, sampleSize: 2 },
    ]);
  });

  it("reads a choice from the reading's own keys, so constructor finds nothing", async () => {
    const views = await measureOf("count");
    await read(views.id, 100, "2026-10-02T12:00:00.000Z", { taskId: await deliverable("Video one"), dimensions: { hook: "question" } });
    for (const choice of ["constructor", "toString", "__proto__"]) {
      const { res, body } = await progress(`?from=2026-10-01&to=2026-10-03&choice=${choice}`);
      expect(res.status).toBe(200);
      expect(body.measures.find((measure) => measure.measureId === views.id)!.choices).toEqual([]);
    }
  });

  /** Task 4.6: a strategy test. Two values of one choice, one week each, come back as two medians. */
  it("compares two values of thumbnail-style run one week each", async () => {
    const views = await measureOf("count");
    const weekOne = [400, 500, 600, 700];
    const weekTwo = [900, 1_100, 1_300];
    for (const [index, value] of weekOne.entries()) {
      await read(views.id, value, `2026-10-${String(index + 1).padStart(2, "0")}T12:00:00.000Z`, { taskId: await deliverable(`Face ${index}`), dimensions: { "thumbnail-style": "face" } });
    }
    for (const [index, value] of weekTwo.entries()) {
      await read(views.id, value, `2026-10-${String(index + 8).padStart(2, "0")}T12:00:00.000Z`, { taskId: await deliverable(`Text ${index}`), dimensions: { "thumbnail-style": "text" } });
    }

    const { res, body } = await progress("?from=2026-10-01&to=2026-10-14&choice=thumbnail-style");
    expect(res.status).toBe(200);
    expect(body.measures.find((measure) => measure.measureId === views.id)!.choices).toEqual([
      { value: "face", median: 550, sampleSize: 4 },
      { value: "text", median: 1_100, sampleSize: 3 },
    ]);
  });

  it("refuses an agent outside the team", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "general", name: "Reader" })) as { apiKey: { token: string } };
    const { res } = await progress("", companyId, asAgent(agent.apiKey.token));
    expect(res.status).toBe(403);
  });

  it("answers 404 for another organization's function", async () => {
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    const { res } = await progress("", other);
    expect(res.status).toBe(404);
  });
});

/**
 * Part 6, Task 6.2: a team from nothing, its lead's key, and an agent that is not the lead.
 *
 * The lead is the one agent the entry hires. The other agent is hired by hand and leads no team.
 */
async function aTeamFromNothing(ctx: TestContext, companyId: string) {
  const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "From nothing", variables: {}, want: "Sort the mail each morning.", harness: { kind: "fake", model: null } }, { kind: "user", id: ctx.operator.id });
  const leadId = made.agentIds[0]!;
  const lead = asAgent((await ctx.services.keys.issueForAgent(companyId, leadId, "test", "standing")).token);
  const other = (await hireAgent(ctx, companyId, { role: "general", name: "Not the lead" })) as { id: string; apiKey: { token: string } };
  return { made, leadId, lead, otherId: other.id, other: asAgent(other.apiKey.token) };
}

describe("the changes a team's lead makes to the shape of its work", () => {
  it("lists the deliverable type, the routine and the measure, each with its reason and its author", async () => {
    const { made, leadId, lead } = await aTeamFromNothing(ctx, companyId);
    const base = `/api/v1/companies/${companyId}`;
    expect((await ctx.request("POST", `${base}/business-functions/${made.businessFunctionId}/deliverable-types`, { key: "summary", label: "Summary", fields: [{ name: "angle", choice: true }], reason: "The person asked for a summary." }, lead)).status).toBe(201);
    expect(
      (
        await ctx.request(
          "POST",
          `${base}/routines`,
          { name: "Weekly summary", taskTitle: "Weekly summary: {date}", agentId: leadId, businessFunctionId: made.businessFunctionId, trigger: { kind: "schedule", schedule: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" } }, reason: "The person wants it every Monday." },
          lead,
        )
      ).status,
    ).toBe(201);
    expect((await ctx.request("POST", `${base}/business-functions/${made.businessFunctionId}/measures`, { key: "summaries-read", name: "Summaries read", source: "agent", from: "An agent of the team", reason: "The person wants to know who reads them." }, lead)).status).toBe(201);

    const res = await ctx.request("GET", `${base}/business-functions/${made.businessFunctionId}/progress`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as FunctionProgress;
    const author = { kind: "agent", id: leadId };
    expect(body.changes.map(({ kind, title, reason, author: by }) => ({ kind, title, reason, author: by }))).toEqual(
      expect.arrayContaining([
        { kind: "deliverable_type", title: "Summary", reason: "The person asked for a summary.", author },
        { kind: "routine", title: "Weekly summary", reason: "The person wants it every Monday.", author },
        { kind: "measure", title: "Summaries read", reason: "The person wants to know who reads them.", author },
      ]),
    );
    expect(body.changes.filter((change) => ["deliverable_type", "routine", "measure"].includes(change.kind))).toHaveLength(3);
  });

  it("lists the type, the routine and the measure a person declares, with no reason", async () => {
    const { made } = await aTeamFromNothing(ctx, companyId);
    const base = `/api/v1/companies/${companyId}`;
    expect((await ctx.request("POST", `${base}/business-functions/${made.businessFunctionId}/deliverable-types`, { key: "summary", label: "Summary", fields: [{ name: "angle" }] })).status).toBe(201);
    expect(
      (
        await ctx.request("POST", `${base}/routines`, {
          name: "Weekly summary",
          taskTitle: "Weekly summary: {date}",
          agentId: made.agentIds[0],
          businessFunctionId: made.businessFunctionId,
          trigger: { kind: "schedule", schedule: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" } },
        })
      ).status,
    ).toBe(201);
    expect((await ctx.request("POST", `${base}/business-functions/${made.businessFunctionId}/measures`, { key: "summaries-read", name: "Summaries read", source: "agent", from: "An agent of the team" })).status).toBe(201);

    const body = (await (await ctx.request("GET", `${base}/business-functions/${made.businessFunctionId}/progress`)).json()) as FunctionProgress;
    const author = { kind: "user", id: ctx.operator.id };
    expect(body.changes.filter((change) => ["deliverable_type", "routine", "measure"].includes(change.kind)).map(({ kind, title, reason, author: by }) => ({ kind, title, reason, author: by }))).toEqual(
      expect.arrayContaining([
        { kind: "deliverable_type", title: "Summary", reason: null, author },
        { kind: "routine", title: "Weekly summary", reason: null, author },
        { kind: "measure", title: "Summaries read", reason: null, author },
      ]),
    );
  });

  it("leaves out the types, routines and measures the install wrote", async () => {
    const { body } = await progress();
    expect(body.changes.filter((change) => ["deliverable_type", "routine", "measure"].includes(change.kind))).toEqual([]);
  });
});

/** PRD 5.2 and Task L1: the team page reads the north star, the goals, the hypotheses and the next start here. */
describe("GET .../progress, the outcome of the function", () => {
  const DAY_MS = 86_400_000;
  const dayAt = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

  it("answers no north star, no goal, no hypothesis and no next start for a new function", async () => {
    const { body } = await progress();
    // The install sets no north star. The lead proposes it.
    expect(body).toMatchObject({ northStar: null, goals: [], hypotheses: [], nextStartsAt: null });
  });

  it("gives the north star with its values, each open goal with the numbers of its measure and its hypothesis, the hypotheses, and the next start", async () => {
    const views = await measureOf("count");
    await read(views.id, 500, new Date(Date.now() - 3 * DAY_MS).toISOString());
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/business-functions/${functionId}/north-star`, { statement: "The channel earns a living.", measureKeys: [views.key] })).status).toBe(200);
    const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, functionId));
    const lead = fn!.leadAgentId!;
    const run = await startRun(ctx, companyId, lead, null);
    const hypothesis = await ctx.services.hypotheses.propose(companyId, lead, { businessFunctionId: functionId, title: "Household names", statement: "Stories about household names bring more views.", measureKey: views.key, expected: { direction: "up", size: "ten percent", showsBy: dayAt(28) }, scope: "piece", evidence: [] });
    // The set_goal guardrail holds the goal, so it is proposed and a request waits.
    const held = await ctx.services.heldActs.setGoal({ companyId, agentId: lead, runId: run.id }, { businessFunctionId: functionId, hypothesisId: hypothesis.id, measureKey: views.key, startValue: 500, target: 2_000, startOn: dayAt(0), endOn: dayAt(30), shape: "linear", approach: "Two videos each day.", reason: "The hypothesis needs a test." });
    expect(held.held).toBe(true);
    await ctx.db.insert(goals).values({ id: newId(), companyId, businessFunctionId: functionId, hypothesisId: hypothesis.id, measureKey: views.key, startValue: 100, target: 400, startOn: dayAt(-10), endOn: dayAt(20), approach: "One video each day.", status: "active" });
    const startsAt = new Date(Date.now() + 2 * DAY_MS);
    await ctx.db.transaction((tx) => ctx.services.tasks.createWithin(tx, companyId, { title: "Make a video", description: "", status: "scheduled", priority: 0, assignee: { kind: "agent", id: lead }, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, null, { silentAssign: true, startsAt }));

    const { body } = await progress();
    expect(body.northStar).toMatchObject({ statement: "The channel earns a living.", measureKeys: [views.key] });
    expect(body.northStar!.values).toMatchObject({ measures: [{ measureKey: views.key, current: expect.any(Number) }] });
    expect(body.goals).toHaveLength(2);
    const proposed = body.goals.find((goal) => goal.status === "proposed")!;
    expect(proposed).toMatchObject({ hypothesisTitle: "Household names", current: null, latestReading: null, request: { id: expect.any(String), taskIdentifier: expect.any(String) } });
    const active = body.goals.find((goal) => goal.status === "active")!;
    expect(active).toMatchObject({ hypothesisTitle: "Household names", request: null, current: 500, latestReading: { value: 500, readAt: expect.any(String), early: false } });
    expect(body.hypotheses.map((row) => row.title)).toEqual(["Household names"]);
    expect(body.nextStartsAt).toBe(startsAt.toISOString());
  });

  it("gives no next start while a task of the function is in progress", async () => {
    const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, functionId));
    const lead = fn!.leadAgentId!;
    const make = (status: "scheduled" | "in_progress") =>
      ctx.db.transaction((tx) => ctx.services.tasks.createWithin(tx, companyId, { title: "Make a video", description: "", status, priority: 0, assignee: { kind: "agent", id: lead }, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, null, { silentAssign: true, ...(status === "scheduled" ? { startsAt: new Date(Date.now() + DAY_MS) } : {}) }));
    await make("scheduled");
    await make("in_progress");
    expect((await progress()).body.nextStartsAt).toBeNull();
  });
});
