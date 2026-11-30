import { asc, eq } from "drizzle-orm";
import { businessFunctions, decisions, newId, pipelineStages, pipelines, rules, stageChanges, taskComments, tasks, teams } from "@hindsight-os/db";
import type { PersonNoteList, StageDefinition, StageDefinitionList, TeamRuleList } from "@hindsight-os/shared";
import { aWorkProduct, asAgent, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, stagesForType, startRun } from "../support/fixtures";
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
    await ctx.services.pipelines.patchStage(companyId, pipelineId, stageIds.get("draft")!, { skillId }, { actor: person() });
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

describe("update_stage", () => {
  const leadTask = async (noteSourceId: string | null = null) => {
    const task = (await createTask(ctx, companyId, { title: "Decide what this note changes", businessFunctionId: functionId, assignee: { kind: "agent", id: lead.id } })) as { id: string };
    if (noteSourceId) await ctx.db.update(tasks).set({ noteSourceId }).where(eq(tasks.id, task.id));
    return task.id;
  };
  /** A change by an agent, from a run on a task of its own. */
  const change = async (agent: Hired, body: Record<string, unknown>, taskId?: string) => {
    const run = await startRun(ctx, companyId, agent.id, taskId ?? (await leadTask()));
    return ctx.request("PATCH", "/api/v1/agents/me/stages", body, boundAgent(agent.apiKey.token, run.id));
  };
  const changesOf = (key: string) => ctx.db.select().from(stageChanges).where(eq(stageChanges.stageId, stageIds.get(key)!)).orderBy(asc(stageChanges.createdAt), asc(stageChanges.field));
  const stageRow = async (key: string) => (await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.id, stageIds.get(key)!)))[0]!;
  const messageOf = async (res: Response) => ((await res.json()) as { error: { code: string; message: string } }).error;

  it("the lead changes the description, the owner and the skill, and each change has a row with the task and the note", async () => {
    const taskId = await leadTask("comment:a-note");
    const res = await change(lead, { stageKey: "draft", description: "Write the draft from the outline.", ownerAgentId: lead.id, skillSlug: "writing-a-draft" }, taskId);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()) as StageDefinition).toMatchObject({ key: "draft", description: "Write the draft from the outline.", owner: { id: lead.id, name: "Lead" }, skill: { slug: "writing-a-draft", version: 1 } });
    expect(await stageRow("draft")).toMatchObject({ name: "Draft", position: 0, description: "Write the draft from the outline.", ownerAgentId: lead.id, skillId });
    const by = { companyId, actorKind: "agent", actorId: lead.id, taskId, noteSourceId: "comment:a-note" };
    expect((await changesOf("draft")).sort((a, b) => a.field.localeCompare(b.field))).toMatchObject([
      { ...by, field: "description", earlierValue: "Write the draft from the brief.", newValue: "Write the draft from the outline." },
      { ...by, field: "owner", earlierValue: writer.id, newValue: lead.id },
      { ...by, field: "skill", earlierValue: null, newValue: skillId },
    ]);
  });

  it("a change from a task with no note has a row with no note, and a null takes the owner and the skill off", async () => {
    const taskId = await leadTask();
    expect((await change(lead, { stageKey: "draft", skillSlug: "writing-a-draft" }, taskId)).status).toBe(200);
    expect((await change(lead, { stageKey: "draft", ownerAgentId: null, skillSlug: null }, taskId)).status).toBe(200);
    expect(await stageRow("draft")).toMatchObject({ ownerAgentId: null, skillId: null });
    expect((await changesOf("draft")).map((row) => [row.field, row.earlierValue, row.newValue, row.taskId, row.noteSourceId])).toEqual(
      expect.arrayContaining([
        ["skill", null, skillId, taskId, null],
        ["owner", writer.id, null, taskId, null],
        ["skill", skillId, null, taskId, null],
      ]),
    );
  });

  it("a change by the boss writes the same rows, with the boss and no task", async () => {
    const pipelineId = (await stageRow("review")).pipelineId;
    const patch = (body: Record<string, unknown>) => ctx.request("PATCH", `/api/v1/companies/${companyId}/pipelines/${pipelineId}/stages/${stageIds.get("review")}`, body);
    expect((await patch({ description: "Check each claim.", ownerAgentId: writer.id, skillId, name: "Check" })).status).toBe(200);
    // A value that does not change, and a part with no history, write no row.
    expect((await patch({ description: "Check each claim.", slaMinutes: 60 })).status).toBe(200);
    const by = { actorKind: "user", actorId: ctx.operator.id, taskId: null, noteSourceId: null };
    expect((await changesOf("review")).sort((a, b) => a.field.localeCompare(b.field))).toMatchObject([
      { ...by, field: "description", earlierValue: "Check the draft against the rules.", newValue: "Check each claim." },
      { ...by, field: "owner", earlierValue: lead.id, newValue: writer.id },
      { ...by, field: "skill", earlierValue: null, newValue: skillId },
    ]);
  });

  it("refuses an agent that is not the lead, and changes nothing", async () => {
    const res = await change(writer, { stageKey: "draft", description: "Write less." });
    expect(res.status).toBe(403);
    expect(await messageOf(res)).toMatchObject({ code: "forbidden", message: "Only the team lead changes a stage. Tell the lead what should change." });
    expect((await stageRow("draft")).description).toBe("Write the draft from the brief.");
    expect(await changesOf("draft")).toEqual([]);
  });

  it("refuses the function of another team", async () => {
    const res = await change(lead, { businessFunctionId: otherFunctionId, stageKey: "draft", description: "Write less." });
    expect(res.status).toBe(403);
    expect((await messageOf(res)).message).toBe("That business function belongs to another team.");
  });

  it("refuses a built-in skill with the refusal of a change by the boss, and writes no row", async () => {
    const builtIn = (await ctx.services.skills.listForTeamOfAgent(companyId, lead.id)).items.find((skill) => skill.builtIn)!;
    const res = await change(lead, { stageKey: "draft", skillSlug: builtIn.slug });
    expect(res.status).toBe(409);
    const refusal = await messageOf(res);
    expect(refusal.message).toBe(`${builtIn.slug} is a built-in skill. Every agent reads it in every run. Give the stage a skill for the work of this stage.`);
    const pipelineId = (await stageRow("draft")).pipelineId;
    const byPerson = await ctx.request("PATCH", `/api/v1/companies/${companyId}/pipelines/${pipelineId}/stages/${stageIds.get("draft")}`, { skillId: builtIn.id });
    expect(byPerson.status).toBe(409);
    expect((await messageOf(byPerson)).message).toBe(refusal.message);
    expect((await stageRow("draft")).skillId).toBeNull();
    expect(await changesOf("draft")).toEqual([]);
  });

  it("refuses a stage, a skill and an owner that the function, the team and the organization do not have", async () => {
    const noStage = await change(lead, { stageKey: "publish", description: "Publish it." });
    expect(noStage.status).toBe(400);
    expect((await messageOf(noStage)).message).toContain("Your function has no stage publish. Its stages:");
    const noSkill = await change(lead, { stageKey: "draft", skillSlug: "no-such-skill" });
    expect(noSkill.status).toBe(404);
    expect((await messageOf(noSkill)).message).toBe("Your team has no skill called no-such-skill. To see the skills of your team, use list_skills.");
    const elsewhere = (await createCompany(ctx, { name: "Elsewhere", slug: "elsewhere" })).id;
    const stranger = (await hireAgent(ctx, elsewhere, { name: "Stranger", title: "Stranger" })) as Hired;
    expect((await change(lead, { stageKey: "draft", ownerAgentId: stranger.id })).status).toBe(404);
    expect((await change(lead, { stageKey: "draft" })).status).toBe(400);
    expect((await change(lead, { stageKey: "draft", name: "Outline", description: "Write the outline." })).status).toBe(200);
    expect(await stageRow("draft")).toMatchObject({ name: "Draft", ownerAgentId: writer.id, skillId: null });
  });

  it("asks for the type when 2 types of the function have a stage with the key", async () => {
    const declared = await ctx.request("POST", `/api/v1/companies/${companyId}/business-functions/${functionId}/deliverable-types`, { key: "report", label: "Report" });
    expect(declared.status, await declared.clone().text()).toBe(201);
    const unclear = await change(lead, { stageKey: "done", description: "The work is out." });
    expect(unclear.status).toBe(400);
    expect((await messageOf(unclear)).message).toBe("More than 1 work product type has a stage done. Give typeKey.");
    const clear = await change(lead, { stageKey: "done", typeKey: "piece", description: "The work is out." });
    expect(clear.status, await clear.clone().text()).toBe(200);
    expect((await stageRow("done")).description).toBe("The work is out.");
  });
});

describe("add_stage and remove_stage", () => {
  const leadRun = async (agent: Hired) => {
    const task = (await createTask(ctx, companyId, { title: "Change the flow", businessFunctionId: functionId, assignee: { kind: "agent", id: agent.id } })) as { id: string };
    return boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, task.id)).id);
  };
  const add = async (agent: Hired, body: Record<string, unknown>) => ctx.request("POST", "/api/v1/agents/me/stages", body, await leadRun(agent));
  const remove = async (agent: Hired, query: Record<string, string>) => ctx.request("DELETE", `/api/v1/agents/me/stages?${new URLSearchParams(query).toString()}`, undefined, await leadRun(agent));
  const flow = async () => ((await (await ctx.request("GET", "/api/v1/agents/me/stages", undefined, asAgent(lead.apiKey.token))).json()) as StageDefinitionList).stages.map((stage) => ({ key: stage.key, next: stage.nextStageKeys, back: stage.goesBackTo, last: stage.isLast }));
  const messageOf = async (res: Response) => ((await res.json()) as { error: { code: string; message: string } }).error.message;
  const outline = { key: "outline", name: "Outline", description: "Plan the piece before the draft.", beforeStageKey: "review", reason: "Drafts came back because nobody agreed the plan first." };

  it("the lead adds a stage before another stage, and the work goes through it on the way", async () => {
    const res = await add(lead, { ...outline, ownerAgentId: writer.id, skillSlug: "writing-a-draft" });
    expect(res.status, await res.clone().text()).toBe(201);
    expect((await res.json()) as StageDefinition).toMatchObject({ key: "outline", name: "Outline", position: 1, isLast: false, owner: { id: writer.id }, skill: { slug: "writing-a-draft" }, nextStageKeys: ["review"] });
    expect(await flow()).toEqual([
      { key: "draft", next: ["outline"], back: null, last: false },
      { key: "outline", next: ["review"], back: null, last: false },
      { key: "review", next: ["done"], back: "draft", last: false },
      { key: "done", next: [], back: null, last: true },
    ]);
  });

  it("refuses a key the flow has, a stage it does not have, and an agent that is not the lead", async () => {
    const taken = await add(lead, { ...outline, key: "draft" });
    expect(taken.status).toBe(409);
    expect(await messageOf(taken)).toBe("Your flow already has a stage draft. Give another key.");
    const missing = await add(lead, { ...outline, beforeStageKey: "publish" });
    expect(missing.status).toBe(400);
    expect(await messageOf(missing)).toBe("Your function has no stage publish. Its stages: draft, review, done.");
    const notLead = await add(writer, outline);
    expect(notLead.status).toBe(403);
    expect(await messageOf(notLead)).toBe("Only the team lead adds or removes a stage. Tell the lead what should change.");
    expect((await flow()).map((stage) => stage.key)).toEqual(["draft", "review", "done"]);
  });

  it("the lead removes a stage, and the stage before it sends the work to the stage after it", async () => {
    expect((await add(lead, outline)).status).toBe(201);
    const res = await remove(lead, { stageKey: "outline", reason: "The plan now comes with the task." });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await flow()).toEqual([
      { key: "draft", next: ["review"], back: null, last: false },
      { key: "review", next: ["done"], back: "draft", last: false },
      { key: "done", next: [], back: null, last: true },
    ]);
    const middle = await remove(lead, { stageKey: "review", reason: "The lead reads each draft itself." });
    expect(middle.status, await middle.clone().text()).toBe(200);
    expect(await flow()).toEqual([
      { key: "draft", next: ["done"], back: null, last: false },
      { key: "done", next: [], back: null, last: true },
    ]);
  });

  it("refuses to remove a stage with open work in it, and says what to do", async () => {
    await aWorkProduct(ctx, companyId, { functionId, typeId, title: "A piece" });
    const res = await remove(lead, { stageKey: "draft", reason: "No draft is needed." });
    expect(res.status).toBe(409);
    expect(await messageOf(res)).toBe("1 open work product is in Draft. Move each one to another stage with move_work_product, or stop it with stop_work_product. Then remove the stage.");
    expect((await flow()).map((stage) => stage.key)).toEqual(["draft", "review", "done"]);
  });

  it("refuses to remove the last stage, the only stage before it, and for an agent that is not the lead", async () => {
    const last = await remove(lead, { stageKey: "done", reason: "The work ends at the review." });
    expect(last.status).toBe(409);
    expect(await messageOf(last)).toBe("Done is the last stage of the flow. The work finishes there, so the flow keeps it. To change what the stage does, use update_stage.");
    expect((await remove(writer, { stageKey: "draft", reason: "No draft is needed." })).status).toBe(403);
    expect((await remove(lead, { stageKey: "review", reason: "The lead reads each draft itself." })).status).toBe(200);
    const only = await remove(lead, { stageKey: "draft", reason: "No draft is needed." });
    expect(only.status).toBe(409);
    expect(await messageOf(only)).toBe("Draft is the only stage before the last one. A flow needs a stage where the work is done. Add the new stage with add_stage first, then remove this one.");
  });
});

describe("list_rules", () => {
  const read = async (agent: Hired) => {
    const res = await ctx.request("GET", "/api/v1/agents/me/rules", undefined, asAgent(agent.apiKey.token));
    expect(res.status, await res.clone().text()).toBe(200);
    return ((await res.json()) as TeamRuleList).items;
  };

  it("gives the active rules of the organization and of each function of the team, and no removed rule", async () => {
    const second = await createBusinessFunction(ctx, companyId, { teamId, name: "More work", slug: "more-work" });
    await rule({ text: "Each claim has a source.", stageKey: "review", roleKey: "reviewer", checkQuestion: "Does each claim have a source?" });
    await rule({ text: "Ask me before a piece goes out.", act: "send_out_deliverable", source: "entry" });
    await rule({ text: "A rule of the second function.", businessFunctionId: second.id });
    await rule({ text: "A rule of the organization.", businessFunctionId: null });
    await rule({ text: "A removed rule.", retiredAt: new Date() });
    await rule({ text: "A dropped rule.", status: "dropped" });
    await rule({ text: "A proposed rule.", status: "proposed", source: "proposed" });
    await rule({ text: "A rule of another team.", businessFunctionId: otherFunctionId });
    const items = await read(writer);
    const mine = (text: string) => items.find((item) => item.text === text);
    expect(mine("Each claim has a source.")).toEqual({
      text: "Each claim has a source.",
      businessFunction: { id: functionId, name: "Work" },
      stageKey: "review",
      roleKey: "reviewer",
      checkQuestion: "Does each claim have a source?",
      source: "person",
      act: null,
      effect: null,
      createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
    expect(mine("Ask me before a piece goes out.")).toMatchObject({ source: "entry", act: "send_out_deliverable", effect: "hold", stageKey: null });
    expect(mine("A rule of the second function.")).toMatchObject({ businessFunction: { id: second.id, name: "More work" } });
    expect(mine("A rule of the organization.")).toMatchObject({ businessFunction: null });
    for (const gone of ["A removed rule.", "A dropped rule.", "A proposed rule.", "A rule of another team."]) expect(mine(gone), gone).toBeUndefined();
    // Each function made by hand starts with the guardrails, and the list has them too.
    expect(items.some((item) => item.source === "guardrail")).toBe(true);
  });

  it("gives an agent of another team the rules of its own team and of the organization", async () => {
    await rule({ text: "A rule of team one." });
    await rule({ text: "A rule of team two.", businessFunctionId: otherFunctionId });
    await rule({ text: "A rule of the organization.", businessFunctionId: null });
    const texts = (await read(outsider)).map((item) => item.text);
    expect(texts).toEqual(expect.arrayContaining(["A rule of team two.", "A rule of the organization."]));
    expect(texts).not.toContain("A rule of team one.");
  });
});

describe("list_notes_of_the_person", () => {
  const read = (agent: Hired, query = "") => ctx.request("GET", `/api/v1/agents/me/notes${query}`, undefined, asAgent(agent.apiKey.token));
  const notesOf = async (agent: Hired, query = "") => {
    const res = await read(agent, query);
    expect(res.status, await res.clone().text()).toBe(200);
    return (await res.json()) as PersonNoteList;
  };
  /** A task that the person writes is a note too. The test takes the row of its sorting away, so it reads only its own notes. */
  const taskOf = async (businessFunctionId: string, assigneeId: string, title: string) => {
    const task = (await createTask(ctx, companyId, { title, businessFunctionId, assignee: { kind: "agent", id: assigneeId } })) as { id: string; identifier: string };
    await ctx.services.feedbackRouter.idle();
    await ctx.db.delete(decisions).where(eq(decisions.subjectRef, `brief:${task.id}`));
    return task;
  };
  /** A comment of the person, written to the table, so no trigger sorts it before the test does. */
  async function comment(taskId: string, body: string): Promise<string> {
    const id = newId();
    await ctx.db.insert(taskComments).values({ id, companyId, taskId, authorKind: "user", authorId: ctx.operator.id, body });
    return `comment:${id}`;
  }
  /** The row that the sorting model writes for a note. `minute` puts the rows in order. */
  const sorted = (sourceId: string, minute: number, answer: string | null = "general", confidence: number | null = 0.9) =>
    ctx.db.insert(decisions).values({ id: newId(), companyId, decision: "d1", state: { state: "", instructions: "", options: [] }, answer, confidence, threshold: 0.8, outcome: answer ? "decided" : "unreachable", subjectRef: sourceId, createdAt: new Date(Date.UTC(2026, 10, 1, 12, minute)) });

  beforeEach(() => ctx.services.decide.fake.clear());

  it("gives the lead the notes of its function, newest first, each with its task, its sorting and the task it opened", async () => {
    const task = await taskOf(functionId, writer.id, "Write the piece");
    const elsewhere = await taskOf(otherFunctionId, outsider.id, "Other work");
    ctx.services.decide.fake.set("d1", { type: "choice", choice: "general", confidence: 0.95 });
    const general = await comment(task.id, "Note one.");
    await ctx.services.feedbackRouter.route({ companyId, sourceId: general });
    ctx.services.decide.fake.set("d1", { type: "choice", choice: "this-work", confidence: 0.9 });
    const local = await comment(task.id, "Note two.");
    await ctx.services.feedbackRouter.route({ companyId, sourceId: local });
    await ctx.services.feedbackRouter.route({ companyId, sourceId: await comment(elsewhere.id, "Note of another function.") });
    const [opened] = await ctx.db.select().from(tasks).where(eq(tasks.noteSourceId, general));
    const first = await notesOf(lead);
    expect(first.nextBefore).toBeNull();
    expect(first.items).toEqual([
      { at: expect.any(String), task: { identifier: task.identifier, title: "Write the piece" }, text: "Note two.", answer: "this-work", confidence: 0.9, leadTask: null },
      { at: expect.any(String), task: { identifier: task.identifier, title: "Write the piece" }, text: "Note one.", answer: "general", confidence: 0.95, leadTask: { identifier: opened!.identifier, status: opened!.status, resolution: null } },
    ]);
    await ctx.db.update(tasks).set({ status: "done", resolution: "The draft stage now asks for a source." }).where(eq(tasks.id, opened!.id));
    expect((await notesOf(lead, `?businessFunctionId=${functionId}`)).items[1]!.leadTask).toEqual({ identifier: opened!.identifier, status: "done", resolution: "The draft stage now asks for a source." });
  });

  it("leaves out a note that the server can no longer read, and gives 1 note for 2 sortings of it", async () => {
    const task = await taskOf(functionId, writer.id, "Write the piece");
    const kept = await comment(task.id, "Note one.");
    const gone = await comment(task.id, "Note two.");
    await sorted(kept, 1, null, null);
    await sorted(kept, 2, "this-work", 0.6);
    await sorted(gone, 3);
    await ctx.db.delete(taskComments).where(eq(taskComments.id, gone.split(":")[1]!));
    expect((await notesOf(lead)).items).toMatchObject([{ text: "Note one.", answer: "this-work", confidence: 0.6, leadTask: null }]);
  });

  it("gives at most 50 notes, and the cursor gives the notes before them", async () => {
    const task = await taskOf(functionId, writer.id, "Write the piece");
    for (let n = 1; n <= 52; n += 1) await sorted(await comment(task.id, `Note ${n}.`), n);
    const first = await notesOf(lead);
    expect(first.items.map((note) => note.text)).toEqual(Array.from({ length: 50 }, (_, index) => `Note ${52 - index}.`));
    expect(first.nextBefore).not.toBeNull();
    const second = await notesOf(lead, `?before=${first.nextBefore}`);
    expect(second.items.map((note) => note.text)).toEqual(["Note 2.", "Note 1."]);
    expect(second.nextBefore).toBeNull();
    const unknown = await read(lead, `?before=${newId()}`);
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { error: { message: string } }).error.message).toBe("No note has that cursor. Give the nextBefore of the answer before, or leave before out.");
  });

  it("refuses an agent that is not the lead, and the function of another team", async () => {
    const notLead = await read(writer);
    expect(notLead.status).toBe(403);
    expect(((await notLead.json()) as { error: { message: string } }).error.message).toBe("Only the team lead reads the notes of the boss. Ask the lead what the boss said.");
    const otherTeam = await read(lead, `?businessFunctionId=${otherFunctionId}`);
    expect(otherTeam.status).toBe(403);
    expect(((await otherTeam.json()) as { error: { message: string } }).error.message).toBe("That business function belongs to another team.");
  });
});
