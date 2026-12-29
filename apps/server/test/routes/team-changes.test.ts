import { eq } from "drizzle-orm";
import { decisions, newId, pipelines, rules, skillFiles, skillVersions, stageChanges, tasks, teams } from "@hindsightai/db";
import { TaskCreate, type ReasonChanges, type StageHistory, type Task, type TaskDetail, type TaskThread, type TeamChange, type WakeReason } from "@hindsightai/shared";
import { TOOL_SET_TO_ALLOW, TOOL_SET_TO_ALLOW_EARLIER } from "../../src/services/rules";
import { boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, stagesForType, startRun, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

vi.setConfig({ testTimeout: 20_000 });

/** What the team did for 1 reason of the person. The texts are placeholders. */
type Hired = { id: string; apiKey: { token: string } };
let ctx: TestContext;
let companyId: string;
let lead: Hired;
let writer: Hired;
let teamId: string;
let functionId: string;
let stageIds: Map<string, string>;
let skillId: string;
let pipelineId: string;

const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const skillMd = (...parts: string[]) => `---\nname: writing-a-draft\ndescription: How the team writes a draft.\n---\n\n${parts.join("\n\n")}\n`;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "teamchanges", runtime: "manual" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  lead = (await hireAgent(ctx, companyId, { name: "Lead", title: "Lead" })) as Hired;
  writer = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })) as Hired;
  teamId = (await createTeam(ctx, companyId, { name: "Team One", slug: "team-one", agentIds: [lead.id, writer.id] })).id;
  await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
  const fn = await createBusinessFunction(ctx, companyId, { teamId, name: "Work", slug: "work", deliverableTypes: [{ key: "piece", label: "Piece", isDeliverable: true }] });
  functionId = fn.id;
  const typeId = fn.deliverableTypes[0]!.id;
  stageIds = await stagesForType(ctx, companyId, typeId, [{ key: "draft", name: "Draft", ownerAgentId: writer.id, description: "Write the draft." }, { key: "done", name: "Done" }], []);
  await ctx.db.update(pipelines).set({ businessFunctionId: functionId }).where(eq(pipelines.key, `stages-${typeId.slice(-8)}`));
  skillId = (await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: skillMd("# One", "Text one.", "## Two", "Text two.") }] }, person(), { teamId })).id;
  pipelineId = (await ctx.services.pipelines.listPipelines(companyId)).find((pipeline) => pipeline.stages.some((stage) => stage.id === stageIds.get("draft")))!.id;
  await ctx.services.pipelines.patchStage(companyId, pipelineId, stageIds.get("draft")!, { skillId }, { actor: person() });
});
afterAll(() => ctx.close());

const read = (query: string, company = companyId) => ctx.request("GET", `/api/v1/companies/${company}/reason-changes?${query}`);
const changesFor = async (query: string) => {
  const res = await read(query);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as ReasonChanges;
};
const aTask = (title: string, agentId: string, over: { parentTaskId?: string; openedWith?: WakeReason; noteSourceId?: string } = {}) =>
  ctx.db.transaction(async (tx) => {
    const { parentTaskId, ...extra } = over;
    return (await ctx.services.tasks.createWithin(tx, companyId, TaskCreate.parse({ title, assignee: { kind: "agent", id: agentId }, businessFunctionId: functionId, ...(parentTaskId ? { parentTaskId } : {}) }), null, { silentAssign: true, ...extra })) as Task;
  });
/** A note of the person on a task, with the answer of the sorting model. */
async function aNote(text: string, answer: string, confidence: number): Promise<{ sourceId: string; noted: Task }> {
  const noted = (await createTask(ctx, companyId, { title: "A task", businessFunctionId: functionId })) as Task;
  const said = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${noted.id}/comments`, { body: text });
  const sourceId = `comment:${((await said.json()) as { id: string }).id}`;
  // The server sorts the note after the comment. The test replaces the answer of the fake model with its own.
  await ctx.services.feedbackRouter.idle();
  await ctx.db.delete(decisions).where(eq(decisions.subjectRef, sourceId));
  await ctx.db.insert(decisions).values({ id: newId(), companyId, decision: "d1", state: { state: "", instructions: "", options: [] }, answer, confidence, threshold: 0.8, outcome: "decided", subjectRef: sourceId });
  return { sourceId, noted };
}
const ofKind = <K extends TeamChange["kind"]>(changes: TeamChange[], kind: K) => changes.filter((change): change is Extract<TeamChange, { kind: K }> => change.kind === kind);

describe("what the team did for a note", () => {
  it("lists each change made on the lead's task and on a task under it, oldest first", async () => {
    const { sourceId, noted } = await aNote("Note one.", "general", 0.93);
    const leadTask = await aTask("Decide what this note changes: Note one.", lead.id, { openedWith: "setup_change", noteSourceId: sourceId });
    const leadRun = await startRun(ctx, companyId, lead.id, leadTask.id);
    const leadKey = boundAgent(lead.apiKey.token, leadRun.id);

    const wrote = await ctx.request("POST", "/api/v1/agents/me/skills", { slug: "writing-a-draft", files: [{ path: "SKILL.md", body: skillMd("# One", "Text one.", "## Two", "New text two.", "## Three", "Text three.") }], reason: "The note asks for part three." }, leadKey);
    expect(wrote.status, await wrote.clone().text()).toBe(201);
    const staged = await ctx.request("PATCH", "/api/v1/agents/me/stages", { stageKey: "draft", description: "Write the draft with part three.", ownerAgentId: lead.id }, leadKey);
    expect(staged.status, await staged.clone().text()).toBe(200);
    await ctx.services.documents.create(companyId, { ownerKind: "company", ownerId: companyId, key: "style-guide", title: "Style guide", body: "Text of the guide.", summary: "The note asks for a guide." }, { kind: "agent", id: lead.id, runId: leadRun.id }, { taskId: leadTask.id });
    const kept = await ctx.services.rules.propose(companyId, { businessFunctionId: functionId, text: "Rule that the person accepts.", reason: "The note says it." }, { kind: "agent", id: lead.id }, leadTask.id);
    const refused = await ctx.services.rules.propose(companyId, { businessFunctionId: functionId, text: "Rule that the person drops.", reason: "The note says it." }, { kind: "agent", id: lead.id }, leadTask.id);
    await ctx.services.rules.propose(companyId, { businessFunctionId: functionId, text: "Rule that waits.", reason: "The note says it." }, { kind: "agent", id: lead.id }, leadTask.id);
    await ctx.services.rules.accept(companyId, kept.id, person());
    await ctx.services.rules.drop(companyId, refused.id, person());
    await aTask("A task that the lead keeps", lead.id, { parentTaskId: leadTask.id });
    const given = await aTask("Write part four", writer.id, { parentTaskId: leadTask.id });
    const writerKey = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, given.id)).id);
    const second = await ctx.request("POST", "/api/v1/agents/me/skills", { slug: "writing-a-draft", files: [{ path: "SKILL.md", body: skillMd("# One", "Text one.", "## Three", "Text three.", "## Four", "Text four.") }], reason: "The lead asked for part four." }, writerKey);
    expect(second.status, await second.clone().text()).toBe(201);
    // A change with no task, and a change on a task with no reason, belong to no reason.
    await ctx.services.skills.write(companyId, skillId, { files: [{ path: "SKILL.md", body: skillMd("# One", "Text by the person.") }], summary: "An edit by the person" }, person());
    await ctx.db.update(tasks).set({ status: "done", resolution: "The skill of the Draft stage has part three and part four.", completedAt: new Date() }).where(eq(tasks.id, leadTask.id));

    const body = await changesFor(`taskId=${leadTask.id}`);
    expect(body.reason).toMatchObject({ taskId: leadTask.id, identifier: leadTask.identifier, kind: "note", text: "Note one.", personName: ctx.operator.displayName, noteSourceId: sourceId, writtenOn: { identifier: noted.identifier, title: "A task" } });
    expect(body.sorting).toEqual({ answer: "general", confidence: 0.93 });
    expect(body.stayedOnItsTask).toBe(false);
    expect(body.leadTask).toEqual({ id: leadTask.id, identifier: leadTask.identifier, title: "Decide what this note changes: Note one.", status: "done", resolution: "The skill of the Draft stage has part three and part four.", businessFunctionId: functionId, assignee: { id: lead.id, name: "Lead" } });
    expect(body.changes.map((change) => change.at)).toEqual(body.changes.map((change) => change.at).sort());

    const stage = { id: stageIds.get("draft")!, pipelineId, key: "draft", name: "Draft", businessFunction: { id: functionId, name: "Work" } };
    expect(ofKind(body.changes, "skill_version")).toEqual([
      { kind: "skill_version", at: expect.any(String), skill: { id: skillId, slug: "writing-a-draft", name: "writing-a-draft" }, versionNumber: 2, versionBefore: 1, writer: { kind: "agent", id: lead.id, name: "Lead" }, reasonText: "The note asks for part three.", parts: { added: 1, changed: 1, removed: 0, partsBefore: 2 }, stages: [stage] },
      { kind: "skill_version", at: expect.any(String), skill: { id: skillId, slug: "writing-a-draft", name: "writing-a-draft" }, versionNumber: 3, versionBefore: 2, writer: { kind: "agent", id: writer.id, name: "Writer" }, reasonText: "The lead asked for part four.", parts: { added: 1, changed: 0, removed: 1, partsBefore: 3 }, stages: [stage] },
    ]);
    const stageChanges = ofKind(body.changes, "stage_change").sort((a, b) => a.field.localeCompare(b.field));
    expect(stageChanges).toEqual([
      { kind: "stage_change", at: expect.any(String), stage: { id: stageIds.get("draft")!, pipelineId, key: "draft", name: "Draft" }, field: "description", earlier: "Write the draft.", now: "Write the draft with part three.", writer: { kind: "agent", id: lead.id, name: "Lead" } },
      { kind: "stage_change", at: expect.any(String), stage: { id: stageIds.get("draft")!, pipelineId, key: "draft", name: "Draft" }, field: "owner", earlier: "Writer", now: "Lead", writer: { kind: "agent", id: lead.id, name: "Lead" } },
    ]);
    expect(ofKind(body.changes, "document_revision")).toEqual([{ kind: "document_revision", at: expect.any(String), document: { id: expect.any(String), title: "Style guide", key: "style-guide", ownerKind: "company", ownerId: companyId }, revisionNumber: 1, note: "The note asks for a guide." }]);
    expect(ofKind(body.changes, "proposed_rule").map((rule) => [rule.text, rule.status])).toEqual([
      ["Rule that the person accepts.", "accepted"],
      ["Rule that the person drops.", "dropped"],
      ["Rule that waits.", "proposed"],
    ]);
    expect(ofKind(body.changes, "subtask")).toEqual([{ kind: "subtask", at: expect.any(String), task: { id: given.id, identifier: given.identifier, title: "Write part four", status: "in_progress" }, assignee: { id: writer.id, name: "Writer" } }]);

    // The note and a task under the lead's task give the same answer.
    expect(await changesFor(`noteSourceId=${encodeURIComponent(sourceId)}`)).toEqual(body);
    expect(await changesFor(`taskId=${given.id}`)).toEqual(body);

    // An accepted allow proposal keeps no rule: its new row is dropped, with a set reason. An earlier version wrote that
    // reason with "the person", and a row of that version still counts as accepted.
    await ctx.db.update(rules).set({ reason: TOOL_SET_TO_ALLOW_EARLIER }).where(eq(rules.replacesRuleId, refused.id));
    expect(ofKind((await changesFor(`taskId=${leadTask.id}`)).changes, "proposed_rule").map((rule) => rule.status)).toEqual(["accepted", "accepted", "proposed"]);
    await ctx.db.update(rules).set({ reason: TOOL_SET_TO_ALLOW }).where(eq(rules.replacesRuleId, refused.id));
    expect(ofKind((await changesFor(`taskId=${leadTask.id}`)).changes, "proposed_rule").map((rule) => rule.status)).toEqual(["accepted", "accepted", "proposed"]);
  });

  it("says that a note stayed on its task when it opened no task for the lead", async () => {
    const { sourceId, noted } = await aNote("Note two.", "this-work", 0.88);
    const body = await changesFor(`noteSourceId=${encodeURIComponent(sourceId)}`);
    expect(body).toEqual({
      reason: { taskId: null, identifier: null, kind: "note", text: "Note two.", personName: ctx.operator.displayName, at: expect.any(String), noteSourceId: sourceId, writtenOn: { identifier: noted.identifier, title: "A task" }, rule: null },
      sorting: { answer: "this-work", confidence: 0.88 },
      stayedOnItsTask: true,
      leadTask: null,
      changes: [],
    });
  });

  it("gives no resolution while the lead's task is open, and no sorting for a note that the model did not sort", async () => {
    const leadTask = await aTask("Decide what this note changes", lead.id, { openedWith: "setup_change", noteSourceId: "comment:00000000-0000-4000-8000-000000000000" });
    await ctx.db.update(tasks).set({ resolution: "Half done." }).where(eq(tasks.id, leadTask.id));
    const body = await changesFor(`taskId=${leadTask.id}`);
    expect(body).toMatchObject({ reason: { kind: "note", text: null }, sorting: null, stayedOnItsTask: false, leadTask: { status: "todo", resolution: null }, changes: [] });
  });
});

describe("what the team did for a rule", () => {
  it("gives the kind and the text of the rule, with no sorting", async () => {
    await ctx.services.rules.create(companyId, { text: "Rule one.", businessFunctionId: functionId }, person());
    const [ruleTask] = await ctx.db.select().from(tasks).where(eq(tasks.openedWith, "rule_made"));
    const body = await changesFor(`taskId=${ruleTask!.id}`);
    expect(body).toMatchObject({ reason: { taskId: ruleTask!.id, kind: "rule_made", text: "Rule one.", personName: null, noteSourceId: null, writtenOn: null }, sorting: null, stayedOnItsTask: false, leadTask: { id: ruleTask!.id, status: "todo" }, changes: [] });
  });
});

describe("what the page of a task knows about a reason", () => {
  it("gives the kind of the reason in the read of a task that the server opened for the lead, and null for each other task", async () => {
    const { sourceId } = await aNote("Note one.", "general", 0.9);
    const leadTask = await aTask("Decide what this note changes", lead.id, { openedWith: "setup_change", noteSourceId: sourceId });
    const under = await aTask("A task under it", writer.id, { parentTaskId: leadTask.id });
    await ctx.services.rules.create(companyId, { text: "Rule one.", businessFunctionId: functionId }, person());
    const [ruleTask] = await ctx.db.select().from(tasks).where(eq(tasks.openedWith, "rule_made"));
    const kindOf = async (taskId: string) => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}`)).json()) as TaskDetail).reasonKind;
    expect(await kindOf(leadTask.id)).toBe("note");
    expect(await kindOf(ruleTask!.id)).toBe("rule_made");
    expect(await kindOf(under.id)).toBeNull();
  });

  it("gives, with the thread, what happened to each comment that is a sorted note", async () => {
    const noted = (await createTask(ctx, companyId, { title: "A task", businessFunctionId: functionId })) as Task;
    const say = async (text: string) => ((await (await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${noted.id}/comments`, { body: text })).json()) as { id: string }).id;
    const [toLead, stayed, notSure, notSorted] = [await say("Note for the lead."), await say("Note that stays."), await say("Note with no sure answer."), await say("Note with no answer.")];
    await ctx.services.feedbackRouter.idle();
    await ctx.db.delete(tasks).where(eq(tasks.openedWith, "setup_change"));
    await ctx.db.delete(decisions).where(eq(decisions.companyId, companyId));
    const sorted = (commentId: string, answer: string, outcome: "decided" | "asked", createdAt: Date) => ({ id: newId(), companyId, decision: "d1" as const, state: { state: "", instructions: "", options: [] }, answer, confidence: 0.9, threshold: 0.8, outcome, subjectRef: `comment:${commentId}`, createdAt });
    await ctx.db.insert(decisions).values([
      sorted(toLead, "general", "decided", new Date(Date.UTC(2030, 0, 1))),
      // The server sorted this note 2 times. The newest answer says that it stays.
      sorted(stayed, "general", "decided", new Date(Date.UTC(2030, 0, 1))),
      sorted(stayed, "this-work", "decided", new Date(Date.UTC(2030, 0, 2))),
      sorted(notSure, "this-work", "asked", new Date(Date.UTC(2030, 0, 1))),
    ]);
    const leadTask = await aTask("Decide what this note changes", lead.id, { openedWith: "setup_change", noteSourceId: `comment:${toLead}` });

    const thread = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${noted.id}/thread`)).json()) as TaskThread;
    expect(thread.items.filter((item) => item.type === "comment")).toHaveLength(4);
    expect([...thread.notes].sort((a, b) => a.commentId.localeCompare(b.commentId))).toEqual(
      [
        { commentId: toLead, leadTask: { id: leadTask.id, identifier: leadTask.identifier, status: "todo" } },
        { commentId: stayed, leadTask: null },
      ].sort((a, b) => a.commentId.localeCompare(b.commentId)),
    );
    expect(thread.notes.some((note) => note.commentId === notSure || note.commentId === notSorted)).toBe(false);
  });
});

describe("a reason that the route does not give", () => {
  it("answers 404 for an unknown task, a task with no reason, an unknown note, and a task or a note of another organization", async () => {
    const { sourceId } = await aNote("Note one.", "general", 0.9);
    const leadTask = await aTask("Decide what this note changes", lead.id, { openedWith: "setup_change", noteSourceId: sourceId });
    const plain = await aTask("A task with no reason", writer.id);
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect((await read(`taskId=${UNKNOWN_ID}`)).status).toBe(404);
    expect((await read(`taskId=${plain.id}`)).status).toBe(404);
    expect((await read(`noteSourceId=${encodeURIComponent(`comment:${UNKNOWN_ID}`)}`)).status).toBe(404);
    expect((await read("noteSourceId=nothing")).status).toBe(404);
    expect((await read(`taskId=${leadTask.id}`, other)).status).toBe(404);
    expect((await read(`noteSourceId=${encodeURIComponent(sourceId)}`, other)).status).toBe(404);
  });

  it("answers 400 with no task and no note, and with both", async () => {
    expect((await read("")).status).toBe(400);
    expect((await read(`taskId=${UNKNOWN_ID}&noteSourceId=comment:${UNKNOWN_ID}`)).status).toBe(400);
  });
});

describe("the history of a stage", () => {
  const historyPath = (stageKey: string, query = "", company = companyId, pipeline = pipelineId) => `/api/v1/companies/${company}/pipelines/${pipeline}/stages/${stageIds.get(stageKey)}/history${query}`;
  const historyOf = async (stageKey: string, query = "") => {
    const res = await ctx.request("GET", historyPath(stageKey, query));
    expect(res.status, await res.clone().text()).toBe(200);
    return (await res.json()) as StageHistory;
  };

  it("gives the stage in full, the text of its skill, and each version and each change, newest first, with the reason", async () => {
    const { sourceId } = await aNote("Note one.", "general", 0.93);
    const leadTask = await aTask("Decide what this note changes: Note one.", lead.id, { openedWith: "setup_change", noteSourceId: sourceId });
    const leadKey = boundAgent(lead.apiKey.token, (await startRun(ctx, companyId, lead.id, leadTask.id)).id);
    const wrote = await ctx.request("POST", "/api/v1/agents/me/skills", { slug: "writing-a-draft", files: [{ path: "SKILL.md", body: skillMd("# One", "Text one.", "## Two", "New text two.", "## Three", "Text three.") }], reason: "The note asks for part three." }, leadKey);
    expect(wrote.status, await wrote.clone().text()).toBe(201);
    const staged = await ctx.request("PATCH", "/api/v1/agents/me/stages", { stageKey: "draft", description: "Write the draft with part three." }, leadKey);
    expect(staged.status, await staged.clone().text()).toBe(200);
    const byPerson = skillMd("# One", "Text by the person.");
    await ctx.services.skills.write(companyId, skillId, { files: [{ path: "SKILL.md", body: byPerson }], summary: "An edit by the person" }, person());
    const rule = { id: newId() };
    await ctx.db.insert(rules).values({ id: rule.id, companyId, businessFunctionId: functionId, text: "Rule of the draft.", stageKey: "draft", effect: "hold", source: "person", status: "active", createdByKind: "user", createdById: ctx.operator.id });

    const body = await historyOf("draft");
    expect(body.businessFunctionId).toBe(functionId);
    expect(body.stage).toEqual({
      key: "draft",
      name: "Draft",
      position: 0,
      isLast: false,
      typeKeys: ["piece"],
      owner: { id: writer.id, name: "Writer" },
      description: "Write the draft with part three.",
      skill: { slug: "writing-a-draft", name: "writing-a-draft", description: "How the team writes a draft.", version: 3 },
      nextStageKeys: ["done"],
      goesBackTo: null,
      rules: [{ text: "Rule of the draft.", roleKey: null, checkQuestion: null }],
    });
    expect(body.skillText).toBe(byPerson);
    expect(body.nextBefore).toBeNull();
    const skill = { id: skillId, slug: "writing-a-draft", name: "writing-a-draft" };
    const reason = { taskId: leadTask.id, identifier: leadTask.identifier, kind: "note", text: "Note one.", personName: ctx.operator.displayName, at: expect.any(String), noteSourceId: sourceId, writtenOn: { identifier: expect.any(String), title: "A task" }, rule: null };
    const thePerson = { kind: "person", id: ctx.operator.id, name: ctx.operator.displayName };
    const theLead = { kind: "agent", id: lead.id, name: "Lead" };
    expect(body.items).toEqual([
      { kind: "rule", at: expect.any(String), event: "made", ruleId: rule.id, text: "Rule of the draft.", writer: thePerson, reason: null },
      { kind: "skill_version", at: expect.any(String), skill, versionNumber: 3, versionBefore: 2, writer: thePerson, reasonText: "An edit by the person", parts: { added: 0, changed: 1, removed: 2, partsBefore: 3 }, reason: null },
      { kind: "stage_change", at: expect.any(String), field: "description", earlier: "Write the draft.", now: "Write the draft with part three.", writer: theLead, reason },
      { kind: "skill_version", at: expect.any(String), skill, versionNumber: 2, versionBefore: 1, writer: theLead, reasonText: "The note asks for part three.", parts: { added: 1, changed: 1, removed: 0, partsBefore: 2 }, reason },
      { kind: "stage_change", at: expect.any(String), field: "skill", earlier: null, now: "writing-a-draft", writer: thePerson, reason: null },
      { kind: "skill_version", at: expect.any(String), skill, versionNumber: 1, versionBefore: null, writer: thePerson, reasonText: "Created", parts: { added: 2, changed: 0, removed: 0, partsBefore: 0 }, reason: null },
    ]);
  });

  it("gives 1 item when a rule becomes active on the stage and 1 item when a person removes it, and none for a change of its text", async () => {
    const rulesOf = () => ctx.services.rules;
    const forEachStage = await rulesOf().create(companyId, { businessFunctionId: functionId, text: "Rule one." }, person());
    const made = await rulesOf().change(companyId, forEachStage.id, { stageKey: "done" }, person());
    const changed = await rulesOf().change(companyId, made.id, { text: "Rule one, changed." }, person());
    const removed = await rulesOf().drop(companyId, changed.id, person());
    const restored = await rulesOf().restore(companyId, removed.id, person());

    const thePerson = { kind: "person", id: ctx.operator.id, name: ctx.operator.displayName };
    expect((await historyOf("done")).items).toEqual([
      { kind: "rule", at: expect.any(String), event: "made", ruleId: restored.id, text: "Rule one, changed.", writer: thePerson, reason: null },
      { kind: "rule", at: expect.any(String), event: "removed", ruleId: removed.id, text: "Rule one, changed.", writer: thePerson, reason: null },
      { kind: "rule", at: expect.any(String), event: "made", ruleId: made.id, text: "Rule one.", writer: thePerson, reason: null },
    ]);
    expect((await historyOf("draft")).items.filter((item) => item.kind === "rule")).toEqual([]);
  });

  it("gives the agent that proposed a rule as its writer, with the reason of the task of the proposal", async () => {
    const { sourceId } = await aNote("Note one.", "general", 0.93);
    const leadTask = await aTask("Decide what this note changes: Note one.", lead.id, { openedWith: "setup_change", noteSourceId: sourceId });
    const ruleRow = { companyId, businessFunctionId: functionId, text: "Rule two.", stageKey: "done", effect: "hold" as const, source: "proposed" as const };
    const proposal = { ...ruleRow, id: newId(), status: "proposed" as const, createdByKind: "agent" as const, createdById: lead.id, proposedOnTaskId: leadTask.id, createdAt: new Date(Date.UTC(2030, 0, 1)), retiredAt: new Date(Date.UTC(2030, 0, 2)) };
    const accepted = { ...ruleRow, id: newId(), status: "active" as const, createdByKind: "user" as const, createdById: ctx.operator.id, replacesRuleId: proposal.id, createdAt: new Date(Date.UTC(2030, 0, 2)) };
    // A proposal that the person drops was no rule of the stage, so it gives no item.
    const refused = { ...ruleRow, id: newId(), text: "Rule three.", status: "proposed" as const, createdByKind: "agent" as const, createdById: lead.id, createdAt: new Date(Date.UTC(2030, 0, 3)), retiredAt: new Date(Date.UTC(2030, 0, 4)) };
    const dropped = { ...refused, id: newId(), status: "dropped" as const, createdByKind: "user" as const, createdById: ctx.operator.id, replacesRuleId: refused.id, createdAt: new Date(Date.UTC(2030, 0, 4)), retiredAt: null };
    for (const row of [proposal, accepted, refused, dropped]) await ctx.db.insert(rules).values(row);
    expect((await historyOf("done")).items).toEqual([
      { kind: "rule", at: accepted.createdAt.toISOString(), event: "made", ruleId: accepted.id, text: "Rule two.", writer: { kind: "agent", id: lead.id, name: "Lead" }, reason: expect.objectContaining({ taskId: leadTask.id, kind: "note", text: "Note one." }) },
    ]);
  });

  it("gives the rule to the stage that it moves to, and no item to the stage that it leaves", async () => {
    const forEachStage = await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Rule one." }, person());
    const made = await ctx.services.rules.change(companyId, forEachStage.id, { stageKey: "draft" }, person());
    const moved = await ctx.services.rules.change(companyId, made.id, { stageKey: "done" }, person());
    expect((await historyOf("done")).items).toEqual([expect.objectContaining({ kind: "rule", event: "made", ruleId: moved.id })]);
    expect((await historyOf("draft")).items.filter((item) => item.kind === "rule")).toEqual([expect.objectContaining({ kind: "rule", event: "made", ruleId: made.id })]);
  });

  it("gives the product as the writer of an update, also when a person started it", async () => {
    const versionId = newId();
    await ctx.db.insert(skillVersions).values({ id: versionId, companyId, skillId, versionNumber: 2, summary: "Updated from catalog", authorKind: "user", authorId: ctx.operator.id });
    await ctx.db.insert(skillFiles).values({ id: newId(), companyId, versionId, path: "SKILL.md", body: skillMd("# One", "Text one.") });
    const body = await historyOf("draft");
    expect(body.items[0]).toMatchObject({ kind: "skill_version", versionNumber: 2, writer: { kind: "product", id: null, name: null }, reasonText: "Updated from catalog", parts: { added: 0, changed: 0, removed: 1, partsBefore: 2 } });
  });

  it("gives a stage with no skill and no change an empty history and no text", async () => {
    const body = await historyOf("done");
    expect(body).toMatchObject({ stage: { key: "done", isLast: true, skill: null }, skillText: null, items: [], nextBefore: null });
  });

  it("gives 50 items for each page, and the cursor gives the next page", async () => {
    const rows = Array.from({ length: 58 }, (_, at) => ({ id: newId(), companyId, stageId: stageIds.get("draft")!, field: "description" as const, earlierValue: `Text ${at}.`, newValue: `Text ${at + 1}.`, actorKind: "user" as const, actorId: ctx.operator.id, createdAt: new Date(Date.UTC(2030, 0, 1, 0, at)) }));
    await ctx.db.insert(stageChanges).values(rows);
    const first = await historyOf("draft");
    expect(first.items).toHaveLength(50);
    expect(first.items[0]).toMatchObject({ kind: "stage_change", now: "Text 58." });
    expect(first.nextBefore).toBe(`change:${rows[8]!.id}`);
    const second = await historyOf("draft", `?before=${encodeURIComponent(first.nextBefore!)}`);
    // The second page has the 8 oldest rows of the test, the skill that the person gave the stage, and version 1.
    expect(second.items).toHaveLength(10);
    expect(second.items[0]).toMatchObject({ kind: "stage_change", now: "Text 8." });
    expect(second.items.at(-1)).toMatchObject({ kind: "skill_version", versionNumber: 1 });
    expect(second.nextBefore).toBeNull();
    expect((await ctx.request("GET", historyPath("draft", "?before=change:nothing"))).status).toBe(400);
  });

  it("answers 404 for an unknown stage, a stage of another pipeline and a stage of another organization", async () => {
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/pipelines/${pipelineId}/stages/${UNKNOWN_ID}/history`)).status).toBe(404);
    expect((await ctx.request("GET", historyPath("draft", "", companyId, UNKNOWN_ID))).status).toBe(404);
    expect((await ctx.request("GET", historyPath("draft", "", other))).status).toBe(404);
  });
});
