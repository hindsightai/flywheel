import { and, eq } from "drizzle-orm";
import { agents, businessFunctions, cases, documents, pipelineStages, pipelineTransitions, pipelines, routines, teams } from "@hindsight-os/db";
import { RUN_A_YOUTUBE_CHANNEL, type SolutionInstantiated } from "@hindsight-os/shared";
import { createCompany } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { hiresOf, slugFor, teamSlugFor, typesOf } from "./solutions";

let ctx: TestContext;
let companyId: string;
let operatorId: string;

beforeAll(async () => {
  // Its own database: one pick is a single transaction of some forty statements, and it holds the company
  // row lock across every one of them. A suite sharing the database would stall on its own `reset()`
  // truncate while that lock is held, and the failure reads as an unrelated timeout.
  ctx = await createTestContext({}, { databaseSuffix: "solutions" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  operatorId = ctx.operator.id;
});
afterAll(() => ctx.close());

const pick = (name = "Generated Genius AI") =>
  ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name, variables: { team_name: "Media Network", handle: "@generatedgeniusai", subject: "how things work", format: "mostly Shorts", goal: "monetization" } }, { kind: "user", id: operatorId });

/** What the company holds, as five counts. Read after a pick, and after a pick that failed. */
async function counts() {
  return {
    teams: (await ctx.db.select().from(teams).where(eq(teams.companyId, companyId))).length,
    functions: (await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.companyId, companyId))).length,
    agents: (await ctx.db.select().from(agents).where(eq(agents.companyId, companyId))).length,
    routines: (await ctx.db.select().from(routines).where(eq(routines.companyId, companyId))).length,
    cases: (await ctx.db.select().from(cases).where(eq(cases.companyId, companyId))).length,
  };
}

describe("reading a solution before anything is written", () => {
  it("names every agent, the lead first, and numbers the role that has two", () => {
    const hires = hiresOf(RUN_A_YOUTUBE_CHANNEL, { function_name: "GG" });
    expect(hires.map((hire) => hire.name)).toEqual(["GG Producer", "GG Researcher", "GG Editor 1", "GG Editor 2", "GG Reviewer", "GG Publisher"]);
    expect(hires[0]?.role.lead).toBe(true);
    expect(hires.map((hire) => hire.model)).toEqual(["opus", "sonnet", "opus", "sonnet", "sonnet", "sonnet"]);
  });

  it("makes one type when the solution tracks and produces the same thing", () => {
    const types = typesOf(RUN_A_YOUTUBE_CHANNEL);
    expect(types).toHaveLength(1);
    expect(types[0]).toMatchObject({ key: "short-video", isDeliverable: true, completedBy: "publish" });
    expect(types[0]?.fields.map((field) => field.name)).toContain("sha256");
  });

  it("derives a slug from the name, and leaves room for the team's suffix", () => {
    expect(slugFor("Generated Genius AI", "fallback")).toBe("generated-genius-ai");
    expect(slugFor("...", "fallback")).toBe("fallback");
    expect(teamSlugFor("generated-genius-ai")).toBe("generated-genius-ai-team");
    expect(teamSlugFor("a".repeat(64)).length).toBeLessThanOrEqual(64);
  });
});

describe("picking a solution", () => {
  let made: SolutionInstantiated;
  beforeEach(async () => {
    made = await pick();
  });

  it("leaves one team, one function, six agents, eight routines and seven work items", async () => {
    expect(await counts()).toEqual({ teams: 1, functions: 1, agents: 6, routines: 8, cases: 7 });
    expect(made.agentIds).toHaveLength(6);
    expect(made.routineIds).toHaveLength(8);
    expect(made.caseIds).toHaveLength(7);
    expect(made.documentIds).toHaveLength(4);
  });

  it("owes six of the seven work items to a person, and the seventh to nobody", async () => {
    const rows = await ctx.db.select().from(cases).where(eq(cases.companyId, companyId));
    expect(rows.filter((row) => row.asks !== null)).toHaveLength(6);
    const owed = rows.filter((row) => row.asks !== null).map((row) => row.title).sort();
    expect(owed).toEqual(["Connect A file store", "Connect A video build tool", "Connect YouTube", "Connect YouTube Studio", "Verify your phone number on YouTube", "What should this channel be about?"]);
    const unowed = rows.filter((row) => row.asks === null);
    expect(unowed.map((row) => row.title)).toEqual(["Read what this company already pays for"]);
    // Every work item names the function, which is what the Waiting on a person queue groups by.
    for (const row of rows) expect(row.businessFunctionId).toBe(made.businessFunctionId);
  });

  it("asks each question with a verb a screen can draw", async () => {
    const rows = await ctx.db.select().from(cases).where(and(eq(cases.companyId, companyId), eq(cases.title, "Connect YouTube")));
    expect(rows[0]?.asks).toMatchObject({ verb: "do", confirmLabel: "I connected it" });
    expect(rows[0]?.description).toContain("We never see the password");
  });

  it("puts all six agents in the team and makes the Producer its lead", async () => {
    const [team] = await ctx.db.select().from(teams).where(eq(teams.id, made.teamId));
    const members = await ctx.db.select().from(agents).where(eq(agents.teamId, made.teamId));
    expect(members).toHaveLength(6);
    const lead = members.find((agent) => agent.id === team?.leadAgentId);
    expect(lead?.name).toBe("Generated Genius AI Producer");
    // The lead reports to nobody; everybody else reports to the lead.
    expect(lead?.reportsToAgentId).toBeNull();
    for (const member of members.filter((agent) => agent.id !== lead?.id)) expect(member.reportsToAgentId).toBe(lead?.id);
  });

  it("hires each instance on the model and the effort the solution declares", async () => {
    const rows = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    const config = (name: string) => rows.find((row) => row.name === name)?.harness?.config as Record<string, unknown> | undefined;
    expect(config("Generated Genius AI Producer")).toMatchObject({ model: "opus", effort: "high" });
    expect(config("Generated Genius AI Editor 1")).toMatchObject({ model: "opus", effort: "medium" });
    expect(config("Generated Genius AI Editor 2")).toMatchObject({ model: "sonnet", effort: "medium" });
    expect(config("Generated Genius AI Publisher")).toMatchObject({ model: "sonnet", effort: "low" });
    // The operator picked the solution, so every hire is active and none waits for approval.
    for (const row of rows) expect(row.status).toBe("active");
  });

  it("fills the holes in the charter, and keeps the shared working rules", async () => {
    const [producer] = await ctx.db.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.name, "Generated Genius AI Producer")));
    expect(producer?.charter).toContain("Generated Genius AI Producer of Media Network");
    expect(producer?.charter).toContain("(@generatedgeniusai)");
    expect(producer?.charter).toContain("## How you work");
    expect(producer?.charter).not.toContain("{{");
  });

  it("expands the preset into the seven traits, and keeps the types and the promise", async () => {
    const built = await ctx.services.businessFunctions.get(companyId, made.businessFunctionId);
    expect(built.traits).toEqual({ reviewableOutput: true, owedToAPerson: true, hasStages: true, waitsOutside: false, hasWindow: false, hasArms: false, manyInstances: false });
    expect(built.solutionKey).toBe("run-a-youtube-channel");
    expect(built.status).toBe("setting_up");
    expect(built.pipelineId).toBe(made.pipelineId);
    expect(built.deliverableTypes.map((type) => type.key)).toEqual(["short-video"]);
    expect(built.commitment).toMatchObject({ kind: "clock_slot", times: ["08:00", "11:00", "14:00", "18:00"], timezone: "America/Chicago", wipCap: 8 });
  });

  it("gives the function five stages, each owned by the agent that holds that step, and four edges", async () => {
    const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId)).orderBy(pipelineStages.position);
    const rows = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    const nameOf = (id: string | null) => rows.find((row) => row.id === id)?.name ?? null;
    expect(stages.map((stage) => [stage.key, nameOf(stage.ownerAgentId)])).toEqual([
      ["fact-sheet", "Generated Genius AI Researcher"],
      ["script", "Generated Genius AI Producer"],
      ["build", "Generated Genius AI Editor 1"],
      ["review", "Generated Genius AI Reviewer"],
      ["scheduled", "Generated Genius AI Publisher"],
    ]);
    expect(stages.filter((stage) => stage.isTerminal).map((stage) => stage.key)).toEqual(["scheduled"]);
    expect(await ctx.db.select().from(pipelineTransitions).where(eq(pipelineTransitions.pipelineId, made.pipelineId))).toHaveLength(4);
    // The two rows point at each other, so either one can be read first.
    const [pipeline] = await ctx.db.select().from(pipelines).where(eq(pipelines.id, made.pipelineId));
    expect(pipeline?.businessFunctionId).toBe(made.businessFunctionId);
  });

  it("gives each routine its cron, its timezone and the agent that starts it, and ships one paused", async () => {
    const built = await ctx.services.routines.list(companyId);
    expect(built).toHaveLength(8);
    const byName = new Map(built.map((routine) => [routine.name, routine]));
    expect(byName.get("Daily shorts start")?.agentName).toBe("Generated Genius AI Producer");
    expect(byName.get("Topic backlog")?.agentName).toBe("Generated Genius AI Researcher");
    expect(byName.get("Studio reading")?.agentName).toBe("Generated Genius AI Publisher");
    expect(byName.get("Daily shorts start")?.triggers[0]?.schedule).toEqual({ kind: "cron", expression: "15 8 * * *", timeZone: "America/Chicago" });
    expect(built.filter((routine) => routine.enabled)).toHaveLength(7);
    expect(byName.get("Weekly explainer")?.enabled).toBe(false);
    // No routine belongs to an Editor or the Reviewer: their work arrives from the Producer.
    const owners = new Set(built.map((routine) => routine.agentName));
    expect(owners).toEqual(new Set(["Generated Genius AI Producer", "Generated Genius AI Researcher", "Generated Genius AI Publisher"]));
  });

  it("keeps four documents on the function's own pipeline, each with its starting template", async () => {
    const rows = await ctx.db.select().from(documents).where(and(eq(documents.companyId, companyId), eq(documents.ownerId, made.pipelineId)));
    expect(rows.map((row) => row.key).sort()).toEqual(["channel-changes", "direction", "release-record", "targets"]);
    for (const row of rows) expect(row.ownerKind).toBe("pipeline");
    const detail = await ctx.services.documents.get(companyId, made.documentIds[0]!);
    expect(detail.currentRevision.revisionNumber).toBe(1);
    expect(detail.currentRevision.body).toContain("# Direction");
  });

  it("takes the name the person gave, and falls back to the solution's own", async () => {
    const second = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "", variables: {} }, { kind: "user", id: operatorId });
    const built = await ctx.services.businessFunctions.get(companyId, second.businessFunctionId);
    expect(built.name).toBe("Run a YouTube channel");
    expect(built.slug).toBe("run-a-youtube-channel");
  });
});

/**
 * One transaction.
 *
 * The person presses one button. A team with four of its six agents, or a function whose stages nobody owns,
 * gives the person a screen that cannot say which half is missing.
 */
describe("a pick that fails part way through", () => {
  it("leaves no team, no agents, no function, no routines and no work items", async () => {
    // The pipeline key is taken, so the pick fails at step 4, after the team and all six hires are written.
    await ctx.services.pipelines.createPipeline(companyId, { key: "generated-genius-ai", name: "Taken", description: "", intakeForm: [], stages: [] }, null);
    await expect(pick()).rejects.toThrow(/pipeline with that key already exists/);
    expect(await counts()).toEqual({ teams: 0, functions: 0, agents: 0, routines: 0, cases: 0 });
    expect(await ctx.db.select().from(pipelines).where(eq(pipelines.companyId, companyId))).toHaveLength(1);
  });

  it("says nothing was created, so the person knows to press it again", async () => {
    await ctx.services.pipelines.createPipeline(companyId, { key: "generated-genius-ai", name: "Taken", description: "", intakeForm: [], stages: [] }, null);
    await expect(pick()).rejects.toThrow(/Nothing was created/);
  });

  it("refuses a second pick under the same name, and the first one survives", async () => {
    const first = await pick();
    await expect(pick()).rejects.toThrow(/already exists/);
    expect(await counts()).toEqual({ teams: 1, functions: 1, agents: 6, routines: 8, cases: 7 });
    expect((await ctx.services.businessFunctions.get(companyId, first.businessFunctionId)).slug).toBe("generated-genius-ai");
  });

  it("refuses a solution nothing declares, and a company that does not exist", async () => {
    await expect(ctx.services.solutions.instantiate(companyId, "run-a-tv-channel", { name: "", variables: {} }, { kind: "user", id: operatorId })).rejects.toThrow(/No solution with that key/);
    await expect(ctx.services.solutions.instantiate("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50", "run-a-youtube-channel", { name: "", variables: {} }, { kind: "user", id: operatorId })).rejects.toThrow(/Company not found/);
  });
});
