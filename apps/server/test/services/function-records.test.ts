import { eq } from "drizzle-orm";
import { businessFunctions, experiments, goals, hypotheses, newId } from "@hindsight-os/db";
import { MeasureDefine, RoutineCreate, type FunctionRecords } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { recordsOfFunction } from "../../src/services/function-records";

/** Plan 2026-11-24, Task G1: the records of one business function, in one read. */

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "function_records" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** A function with a lead, a second agent, two stages, a measure, and one record of each kind in each status. */
async function aFunctionWithRecords(slug: string) {
  const hire = async (name: string) => ((await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string }).id;
  const [leadId, editorId] = [await hire(`${slug} lead`), await hire(`${slug} editor`)];
  const team = await createTeam(ctx, companyId, { name: slug, slug: `${slug}-team`, leadAgentId: leadId, agentIds: [leadId, editorId] });
  const functionId = (await createBusinessFunction(ctx, companyId, { teamId: team.id, name: slug, slug })).id;
  const stages = [
    { key: "script", name: "Script", ownerAgentId: editorId },
    { key: "build", name: "Build", ownerAgentId: editorId },
    { key: "publish", name: "Publish", ownerAgentId: leadId },
  ];
  const pipeline = await ctx.services.pipelines.createPipeline(
    companyId,
    { key: `${slug}-steps`, name: "Steps", description: "", intakeForm: [], stages: stages.map((stage, position) => ({ ...stage, description: "", isTerminal: position === stages.length - 1, slaMinutes: null, position })) },
    person(),
  );
  await ctx.db.update(businessFunctions).set({ pipelineId: pipeline.id, leadAgentId: leadId }).where(eq(businessFunctions.id, functionId));
  const measureId = (await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "views", name: "Views", source: "agent", from: "An agent of the team" }))).id;
  const hypothesis = async (title: string, status: "proposed" | "testing" | "held") => {
    const id = newId();
    await ctx.db.insert(hypotheses).values({ id, companyId, teamId: team.id, businessFunctionId: functionId, slug: `${slug}-${status}`, title, statement: `${title} brings more views.`, measureKey: "views", expected: { direction: "up" }, scope: "piece", status });
    return id;
  };
  const testing = await hypothesis(`${slug} short hooks`, "testing");
  const proposed = await hypothesis(`${slug} long titles`, "proposed");
  await hypothesis(`${slug} old idea`, "held");
  const goal = async (target: number, status: "active" | "proposed" | "met") => {
    const id = newId();
    await ctx.db.insert(goals).values({ id, companyId, businessFunctionId: functionId, hypothesisId: testing, measureKey: "views", startValue: 100, target, startOn: day(0), endOn: day(30), approach: `Two videos a day to ${target}.`, status });
    return id;
  };
  const activeGoal = await goal(500, "active");
  await goal(600, "proposed");
  await goal(700, "met");
  const experiment = async (question: string, status: "running" | "kept") => {
    const id = newId();
    await ctx.db.insert(experiments).values({ id, companyId, businessFunctionId: functionId, question, choiceField: `hook-${status}`, values: ["short", "long"], measureId, expected: "Short hooks win.", startedAt: day(0), reviewOn: day(14), status });
    return id;
  };
  const running = await experiment(`${slug}: does a short hook bring more views?`, "running");
  await experiment(`${slug}: an old test`, "kept");
  const trigger = { kind: "schedule", schedule: { kind: "cron", expression: "0 7 * * *", timeZone: "America/Denver" } };
  const { routine } = await ctx.services.routines.create(companyId, RoutineCreate.parse({ name: `${slug} trend watch`, taskTitle: "Trend watch", agentId: editorId, businessFunctionId: functionId, trigger }), person());
  return { functionId, leadId, editorId, testing, proposed, activeGoal, running, routineId: routine.id };
}

describe("recordsOfFunction", () => {
  it("lists the active goals, the agents with their stages, the routines with schedule and skills, the running experiments and the open hypotheses of one function, and nothing of another function", async () => {
    const mine = await aFunctionWithRecords("shorts");
    const other = await aFunctionWithRecords("blog");

    const records: FunctionRecords = await recordsOfFunction(ctx.db, companyId, mine.functionId);

    expect(records.goals).toEqual([{ id: mine.activeGoal, measureKey: "views", target: 500, endOn: day(30), approach: "Two videos a day to 500." }]);
    expect(records.agents).toEqual([
      { id: mine.leadId, name: "shorts lead", stages: ["Publish"] },
      { id: mine.editorId, name: "shorts editor", stages: ["Script", "Build"] },
    ]);
    // The kept routine "Plan the schedule" is a routine of the function like any other.
    expect(records.routines).toEqual(
      expect.arrayContaining([
        { id: mine.routineId, name: "shorts trend watch", schedule: "Every day at 07:00 (America/Denver)", agentName: "shorts editor", skills: [], enabled: true },
        expect.objectContaining({ name: "Plan the schedule", agentName: "shorts lead", skills: ["planning-the-schedule-of-a-goal"], enabled: true }),
      ]),
    );
    expect(records.routines).toHaveLength(2);
    expect(records.experiments.map((experiment) => [experiment.id, experiment.question, experiment.status])).toEqual([[mine.running, "shorts: does a short hook bring more views?", "running"]]);
    expect(records.hypotheses).toEqual([
      { id: mine.testing, title: "shorts short hooks", statement: "shorts short hooks brings more views.", status: "testing" },
      { id: mine.proposed, title: "shorts long titles", statement: "shorts long titles brings more views.", status: "proposed" },
    ]);

    // Nothing of the other function shows.
    const text = JSON.stringify(records);
    for (const id of [other.functionId, other.leadId, other.editorId, other.testing, other.proposed, other.activeGoal, other.running, other.routineId]) expect(text).not.toContain(id);
  });

  it("GET /business-functions/{id}/records answers the records, and 404 for a function that does not exist", async () => {
    const mine = await aFunctionWithRecords("shorts");
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${mine.functionId}/records`);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.json()) as FunctionRecords).goals.map((goal) => goal.id)).toEqual([mine.activeGoal]);
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${newId()}/records`)).status).toBe(404);
  });
});
