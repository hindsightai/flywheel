import { eq } from "drizzle-orm";
import { businessFunctions, newId, pipelines, rules, teams } from "@hindsight-os/db";
import type { StageDefinitionList } from "@hindsight-os/shared";
import { asAgent, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, stagesForType, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/** The setup of a team as its agents read it: the stages, the rules and the notes of the person. */
type Hired = { id: string; apiKey: { token: string } };
let ctx: TestContext;
let companyId: string;
let lead: Hired;
let writer: Hired;
let outsider: Hired;
let teamId: string;
let functionId: string;
let otherFunctionId: string;
let typeId: string;
let stageIds: Map<string, string>;
let skillId: string;

const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const skillMd = (slug: string) => `---\nname: ${slug}\ndescription: How the team writes a draft.\n---\n\n# Writing a draft\n\nWrite the draft.\n`;
const rule = (over: Partial<typeof rules.$inferInsert> & { text: string }) =>
  ctx.db.insert(rules).values({ id: newId(), companyId, businessFunctionId: functionId, effect: "hold", source: "person", status: "active", createdByKind: "user", createdById: ctx.operator.id, ...over });

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "agentteamsetup", runtime: "manual" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  lead = (await hireAgent(ctx, companyId, { name: "Lead", title: "Lead" })) as Hired;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })) as Hired;
  outsider = (await hireAgent(ctx, companyId, { name: "Outsider", title: "Outsider" })) as Hired;
  teamId = (await createTeam(ctx, companyId, { name: "Team One", slug: "team-one", agentIds: [lead.id, writer.id] })).id;
  await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
  const otherTeamId = (await createTeam(ctx, companyId, { name: "Team Two", slug: "team-two", agentIds: [outsider.id] })).id;
  const fn = await createBusinessFunction(ctx, companyId, { teamId, name: "Work", slug: "work", deliverableTypes: [{ key: "piece", label: "Piece", isDeliverable: true }] });
  functionId = fn.id;
  typeId = fn.deliverableTypes[0]!.id;
  otherFunctionId = (await createBusinessFunction(ctx, companyId, { teamId: otherTeamId, name: "Other work", slug: "other-work" })).id;
  stageIds = await stagesForType(
    ctx,
    companyId,
    typeId,
    [
      { key: "draft", name: "Draft", ownerAgentId: writer.id, description: "Write the draft from the brief." },
      { key: "review", name: "Review", ownerAgentId: lead.id, description: "Check the draft against the rules." },
      { key: "done", name: "Done" },
    ],
    [["review", "draft"]],
  );
  // The stages of the type belong to the function, so a stage takes a skill of the team.
  await ctx.db.update(pipelines).set({ businessFunctionId: functionId }).where(eq(pipelines.key, `stages-${typeId.slice(-8)}`));
  skillId = (await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: skillMd("writing-a-draft") }] }, person(), { teamId })).id;
});
afterAll(() => ctx.close());

describe("list_stages", () => {
  const read = (agent: Hired, query = "", headers = asAgent(agent.apiKey.token)) => ctx.request("GET", `/api/v1/agents/me/stages${query}`, undefined, headers);

  it("gives each stage of the function in full, in order", async () => {
    const pipelineId = (await ctx.services.pipelines.listPipelines(companyId)).find((pipeline) => pipeline.stages.some((stage) => stage.id === stageIds.get("draft")))!.id;
    await ctx.services.pipelines.patchStage(companyId, pipelineId, stageIds.get("draft")!, { skillId });
    await rule({ text: "Each claim has a source.", stageKey: "review", roleKey: "reviewer", checkQuestion: "Does each claim have a source?" });
    await rule({ text: "Write in plain words.", stageKey: "draft" });
    await rule({ text: "A rule of every stage." });
    await rule({ text: "A removed rule of the review.", stageKey: "review", retiredAt: new Date() });
    await rule({ text: "A rule of another function.", stageKey: "review", businessFunctionId: otherFunctionId });
    const res = await read(writer);
    expect(res.status, await res.clone().text()).toBe(200);
    const body = (await res.json()) as StageDefinitionList;
    expect(body.businessFunctionId).toBe(functionId);
    const ofType = body.stages.filter((stage) => stage.typeKeys.includes("piece"));
    expect(ofType).toEqual([
      {
        key: "draft",
        name: "Draft",
        position: 0,
        isLast: false,
        typeKeys: ["piece"],
        owner: { id: writer.id, name: "Writer" },
        description: "Write the draft from the brief.",
        skill: { slug: "writing-a-draft", name: "writing-a-draft", description: "How the team writes a draft.", version: 1 },
        nextStageKeys: ["review"],
        goesBackTo: null,
        rules: [{ text: "Write in plain words.", roleKey: null, checkQuestion: null }],
      },
      {
        key: "review",
        name: "Review",
        position: 1,
        isLast: false,
        typeKeys: ["piece"],
        owner: { id: lead.id, name: "Lead" },
        description: "Check the draft against the rules.",
        skill: null,
        nextStageKeys: ["done"],
        goesBackTo: "draft",
        rules: [{ text: "Each claim has a source.", roleKey: "reviewer", checkQuestion: "Does each claim have a source?" }],
      },
      { key: "done", name: "Done", position: 2, isLast: true, typeKeys: ["piece"], owner: null, description: "", skill: null, nextStageKeys: [], goesBackTo: null, rules: [] },
    ]);
  });

  it("refuses the function of another team", async () => {
    const res = await read(writer, `?businessFunctionId=${otherFunctionId}`);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe("That business function belongs to another team.");
  });

  it("asks for the function when the agent works for 2 functions, and takes the function of the task of the run", async () => {
    const second = await createBusinessFunction(ctx, companyId, { teamId, name: "More work", slug: "more-work" });
    await ctx.db.update(businessFunctions).set({ leadAgentId: null }).where(eq(businessFunctions.teamId, teamId));
    const unclear = await read(writer);
    expect(unclear.status).toBe(400);
    expect(((await unclear.json()) as { error: { message: string } }).error.message).toContain("Give businessFunctionId.");
    expect(((await (await read(writer, `?businessFunctionId=${second.id}`)).json()) as StageDefinitionList).businessFunctionId).toBe(second.id);
    const task = (await createTask(ctx, companyId, { title: "Write the piece", businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id } })) as { id: string };
    const run = await startRun(ctx, companyId, writer.id, task.id);
    const ofTask = await read(writer, "", boundAgent(writer.apiKey.token, run.id));
    expect(((await ofTask.json()) as StageDefinitionList).businessFunctionId).toBe(functionId);
  });
});
