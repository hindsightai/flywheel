import { eq } from "drizzle-orm";
import { decisions, newId, pipelines, tasks, teams } from "@hindsight-os/db";
import { TaskCreate, type ReasonChanges, type Task, type TeamChange, type WakeReason } from "@hindsight-os/shared";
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
  const pipelineId = (await ctx.services.pipelines.listPipelines(companyId)).find((pipeline) => pipeline.stages.some((stage) => stage.id === stageIds.get("draft")))!.id;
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
    const leadKey = boundAgent(lead.apiKey.token, (await startRun(ctx, companyId, lead.id, leadTask.id)).id);

    const wrote = await ctx.request("POST", "/api/v1/agents/me/skills", { slug: "writing-a-draft", files: [{ path: "SKILL.md", body: skillMd("# One", "Text one.", "## Two", "New text two.", "## Three", "Text three.") }], reason: "The note asks for part three." }, leadKey);
    expect(wrote.status, await wrote.clone().text()).toBe(201);
    const staged = await ctx.request("PATCH", "/api/v1/agents/me/stages", { stageKey: "draft", description: "Write the draft with part three.", ownerAgentId: lead.id }, leadKey);
    expect(staged.status, await staged.clone().text()).toBe(200);
    await ctx.services.documents.create(companyId, { ownerKind: "company", ownerId: companyId, key: "style-guide", title: "Style guide", body: "Text of the guide.", summary: "The note asks for a guide." }, { kind: "agent", id: lead.id }, { taskId: leadTask.id });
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
    expect(body.leadTask).toEqual({ id: leadTask.id, identifier: leadTask.identifier, title: "Decide what this note changes: Note one.", status: "done", resolution: "The skill of the Draft stage has part three and part four." });
    expect(body.changes.map((change) => change.at)).toEqual(body.changes.map((change) => change.at).sort());

    const stage = { id: stageIds.get("draft")!, key: "draft", name: "Draft", businessFunction: { id: functionId, name: "Work" } };
    expect(ofKind(body.changes, "skill_version")).toEqual([
      { kind: "skill_version", at: expect.any(String), skill: { id: skillId, slug: "writing-a-draft", name: "writing-a-draft" }, versionNumber: 2, versionBefore: 1, writer: { kind: "agent", id: lead.id, name: "Lead" }, reasonText: "The note asks for part three.", parts: { added: 1, changed: 1, removed: 0, partsBefore: 2 }, stages: [stage] },
      { kind: "skill_version", at: expect.any(String), skill: { id: skillId, slug: "writing-a-draft", name: "writing-a-draft" }, versionNumber: 3, versionBefore: 2, writer: { kind: "agent", id: writer.id, name: "Writer" }, reasonText: "The lead asked for part four.", parts: { added: 1, changed: 0, removed: 1, partsBefore: 3 }, stages: [stage] },
    ]);
    const stageChanges = ofKind(body.changes, "stage_change").sort((a, b) => a.field.localeCompare(b.field));
    expect(stageChanges).toEqual([
      { kind: "stage_change", at: expect.any(String), stage: { id: stageIds.get("draft")!, key: "draft", name: "Draft" }, field: "description", earlier: "Write the draft.", now: "Write the draft with part three.", writer: { kind: "agent", id: lead.id, name: "Lead" } },
      { kind: "stage_change", at: expect.any(String), stage: { id: stageIds.get("draft")!, key: "draft", name: "Draft" }, field: "owner", earlier: "Writer", now: "Lead", writer: { kind: "agent", id: lead.id, name: "Lead" } },
    ]);
    expect(ofKind(body.changes, "document_revision")).toEqual([{ kind: "document_revision", at: expect.any(String), document: { id: expect.any(String), title: "Style guide", key: "style-guide", ownerKind: "company" }, revisionNumber: 1, note: "The note asks for a guide." }]);
    expect(ofKind(body.changes, "proposed_rule").map((rule) => [rule.text, rule.status])).toEqual([
      ["Rule that the person accepts.", "accepted"],
      ["Rule that the person drops.", "dropped"],
      ["Rule that waits.", "proposed"],
    ]);
    expect(ofKind(body.changes, "subtask")).toEqual([{ kind: "subtask", at: expect.any(String), task: { id: given.id, identifier: given.identifier, title: "Write part four", status: "in_progress" }, assignee: { id: writer.id, name: "Writer" } }]);

    // The note and a task under the lead's task give the same answer.
    expect(await changesFor(`noteSourceId=${encodeURIComponent(sourceId)}`)).toEqual(body);
    expect(await changesFor(`taskId=${given.id}`)).toEqual(body);
  });

  it("says that a note stayed on its task when it opened no task for the lead", async () => {
    const { sourceId, noted } = await aNote("Note two.", "this-work", 0.88);
    const body = await changesFor(`noteSourceId=${encodeURIComponent(sourceId)}`);
    expect(body).toEqual({
      reason: { taskId: null, identifier: null, kind: "note", text: "Note two.", personName: ctx.operator.displayName, at: expect.any(String), noteSourceId: sourceId, writtenOn: { identifier: noted.identifier, title: "A task" } },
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
