import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { agentSkills, agentWakeupRequests, lessonInputs, newId, pipelineStages, skills, tasks, toolInvocations, toolLessons } from "@hindsight-os/db";
import { TaskCreate, type Task } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType, startRun, firstTaskOf } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

vi.setConfig({ testTimeout: 15_000 });

/**
 * Plan Task F1: an agent names the skill of its task, records the items of its reflection, and searches the team's
 * library. The skills, the tools and the texts are placeholders that name no work.
 */
type Agent = { id: string; apiKey: { token: string } };
let ctx: TestContext;
let companyId: string;
let teamId: string;
let functionId: string;
let writer: Agent;
let other: Agent;
let skillA: string;
let skillB: string;
let workProductId: string;
let stages: Map<string, string>;

const dir = mkdtempSync(join(tmpdir(), "hos-decide-"));
const OPEN = join(dir, "open.json");
writeFileSync(OPEN, JSON.stringify({ decisions: { d4: { threshold: 0.8 } } }));

beforeAll(async () => {
  ctx = await createTestContext({ decideThresholdsFile: OPEN }, { runtime: "manual", databaseSuffix: "agentmemory" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  ctx.services.decide.fake.clear();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as Agent;
  writer = await hire("Writer");
  other = await hire("Other");
  teamId = (await createTeam(ctx, companyId, { name: "Team One", slug: "team-one", agentIds: [writer.id, other.id] })).id;
  const made = await createBusinessFunction(ctx, companyId, { teamId, name: "Work", slug: "work", deliverableTypes: [{ key: "piece", label: "Piece", isDeliverable: true }] });
  functionId = made.id;
  stages = await stagesForType(ctx, companyId, made.deliverableTypes[0]!.id, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "done", name: "Done" }]);
  const skill = async (slug: string, holders: string[]) => {
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/skills`, { files: [{ path: "SKILL.md", body: `---\nname: ${slug}\ndescription: The skill ${slug}.\n---\n\n# Body\n` }] });
    const id = ((await res.json()) as { id: string }).id;
    for (const agentId of holders) await ctx.db.insert(agentSkills).values({ agentId, skillId: id });
    return id;
  };
  skillA = await skill("doing-a", [writer.id]);
  skillB = await skill("doing-b", [other.id]);
  const { workProduct } = await firstTaskOf(ctx, made.deliverableTypes[0]!.id).then((task) => ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId: made.deliverableTypes[0]!.id, title: "Piece one", fields: {}, source: "person", by: { kind: "user", id: ctx.operator.id }, task, scheduled: null })));
  workProductId = workProduct.id;
});
afterAll(() => ctx.close());

/** A task of the agent. `reflection` opens it as the reflection task of C3, on the work product. */
const aTask = (assignee: Agent, over: { reflection?: boolean; skillId?: string; onWork?: boolean } = {}) =>
  ctx.db.transaction(async (tx) => {
    const task = await ctx.services.tasks.createWithin(tx, companyId, TaskCreate.parse({ title: over.reflection ? "Look back" : "A task", assignee: { kind: "agent", id: assignee.id }, status: "in_progress", businessFunctionId: functionId }), null, {
      silentAssign: true,
      ...(over.reflection ? { openedWith: "reflection" as const, reflectsOnWorkProductId: workProductId } : {}),
      ...(over.onWork ? { workProduct: { id: workProductId, stageId: stages.get("draft")! } } : {}),
    });
    if (over.skillId) await tx.update(tasks).set({ skillId: over.skillId }).where(eq(tasks.id, task.id));
    return task as Task;
  });
const keyOn = async (agent: Agent, taskId: string) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, taskId)).id);
const useSkill = (taskId: string, skill: string, key: Record<string, string>) => ctx.request("POST", `/api/v1/agents/me/tasks/${taskId}/skill`, { skill }, key);
const reflect = (taskId: string, items: unknown[], key: Record<string, string>) => ctx.request("POST", `/api/v1/agents/me/tasks/${taskId}/reflection`, { items }, key);
const skillOf = async (taskId: string) => (await ctx.db.select({ skillId: tasks.skillId }).from(tasks).where(eq(tasks.id, taskId)))[0]!.skillId;
const wakeCount = async () => (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, companyId))).length;

/** The organization's row of a built-in skill. */
const builtInRow = async (slug: string) => (await ctx.db.select({ id: skills.id }).from(skills).where(and(eq(skills.companyId, companyId), isNull(skills.teamId), eq(skills.slug, slug))))[0]!.id;
/** The refusal lists the skills of the writer: the skill it holds and the built-in skills. */
const expectSkillsOfWriter = (message: string, refused: string) => {
  const [first, list] = message.split(" Your skills: ");
  expect(first).toBe(`You do not have the skill ${refused}.`);
  const listed = list!.replace(/\.$/, "").split(", ");
  expect(listed).toEqual(expect.arrayContaining(["doing-a", "starting-and-ending-a-task"]));
  expect(listed).not.toContain(refused);
};

describe("use_skill", () => {
  /** Every agent reads the built-in skills, so an agent can give one as the skill of its task. */
  it("takes a built-in skill that nobody gave to the agent", async () => {
    const task = await aTask(writer);
    const res = await useSkill(task.id, "starting-and-ending-a-task", await keyOn(writer, task.id));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await skillOf(task.id)).toBe(await builtInRow("starting-and-ending-a-task"));
  });

  it("stores the skill of the agent's own task", async () => {
    const task = await aTask(writer);
    const res = await useSkill(task.id, "doing-a", await keyOn(writer, task.id));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.json()) as { skill: { id: string } }).skill.id).toBe(skillA);
    expect(await skillOf(task.id)).toBe(skillA);
  });

  it("gives 400 for a skill the agent does not have, and names the skills it has", async () => {
    const task = await aTask(writer);
    const res = await useSkill(task.id, "doing-b", await keyOn(writer, task.id));
    expect(res.status).toBe(400);
    expectSkillsOfWriter(((await res.json()) as { error: { message: string } }).error.message, "doing-b");
    expect(await skillOf(task.id)).toBeNull();
  });

  it("gives 400 on a task that uses another skill, and keeps the skill", async () => {
    await ctx.db.insert(agentSkills).values({ agentId: writer.id, skillId: skillB });
    const task = await aTask(writer, { skillId: skillA });
    expect((await useSkill(task.id, "doing-b", await keyOn(writer, task.id))).status).toBe(400);
    expect(await skillOf(task.id)).toBe(skillA);
  });

  /** Review of Part F: use_skill reads the skills the prompt reads. A team skill reaches only the agents of its team. */
  const teamSkill = async (slug: string, ofTeam: string, holder: string) => {
    const made = await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: `---\nname: ${slug}\ndescription: The team skill ${slug}.\n---\n\n# Body\n` }] } as Parameters<typeof ctx.services.skills.create>[1], null, { teamId: ofTeam });
    await ctx.db.insert(agentSkills).values({ agentId: holder, skillId: made.id });
    return made.id;
  };

  it("gives 400 on a task whose stage has another skill, and takes the skill of the stage with no write", async () => {
    await ctx.db.insert(agentSkills).values({ agentId: writer.id, skillId: skillB });
    await ctx.db.update(pipelineStages).set({ skillId: skillA }).where(eq(pipelineStages.id, stages.get("draft")!));
    const task = await aTask(writer, { onWork: true });
    const key = await keyOn(writer, task.id);
    const refused = await useSkill(task.id, "doing-b", key);
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toContain("doing-a");
    expect((await useSkill(task.id, "doing-a", key)).status).toBe(200);
    expect(await skillOf(task.id)).toBeNull();
  });

  it("gives 400 for a skill of another team, even when the agent holds it", async () => {
    const otherTeam = (await createTeam(ctx, companyId, { name: "Team Two", slug: "team-two", agentIds: [] })).id;
    await teamSkill("doing-c", otherTeam, writer.id);
    const task = await aTask(writer);
    const res = await useSkill(task.id, "doing-c", await keyOn(writer, task.id));
    expect(res.status).toBe(400);
    expectSkillsOfWriter(((await res.json()) as { error: { message: string } }).error.message, "doing-c");
    expect(await skillOf(task.id)).toBeNull();
  });

  it("takes the team's skill over the organization's skill of the same slug", async () => {
    const own = await teamSkill("doing-a", teamId, writer.id);
    const task = await aTask(writer);
    const res = await useSkill(task.id, "doing-a", await keyOn(writer, task.id));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await skillOf(task.id)).toBe(own);
    expect(own).not.toBe(skillA);
  });

  it("gives 403 on the task of another agent", async () => {
    const theirs = await aTask(other);
    const mine = await aTask(writer);
    expect((await useSkill(theirs.id, "doing-a", await keyOn(writer, mine.id))).status).toBe(403);
  });
});

describe("record_reflection", () => {
  /** A lesson reaches a built-in skill through the skill that the agent gave to its task. */
  it("writes an input for a built-in skill that the agent used on the work", async () => {
    const work = await aTask(writer, { onWork: true });
    expect((await useSkill(work.id, "starting-and-ending-a-task", await keyOn(writer, work.id))).status).toBe(200);
    const task = await aTask(writer, { reflection: true });
    const res = await reflect(task.id, [{ text: "Check the first line before the rest." }], await keyOn(writer, task.id));
    expect(res.status, await res.clone().text()).toBe(200);
    const inputs = await ctx.db.select().from(lessonInputs).where(eq(lessonInputs.companyId, companyId));
    expect(inputs.map((row) => [row.skillId, row.kind, row.text])).toEqual([[await builtInRow("starting-and-ending-a-task"), "reflection", "Check the first line before the rest."]]);
  });

  it("writes a tool lesson and an input for the skill the agent used on the work, and starts no run", async () => {
    const work = await aTask(writer, { onWork: true, skillId: skillA });
    const run = await startRun(ctx, companyId, writer.id, work.id);
    await ctx.db.insert(toolInvocations).values({ id: newId(), companyId, toolName: "tool_one", agentId: writer.id, runId: run.id, taskId: work.id, status: "failed", argumentsHash: "h", errorCode: "bad_input" });
    const task = await aTask(writer, { reflection: true });
    const before = await wakeCount();
    const res = await reflect(task.id, [{ tool: "tool_one", mistake: "Sent a field it does not take.", fix: "Read the fields first." }, { text: "Check the first line before the rest." }], await keyOn(writer, task.id));
    expect(res.status, await res.clone().text()).toBe(200);
    const lessons = await ctx.db.select().from(toolLessons).where(eq(toolLessons.companyId, companyId));
    expect(lessons.map((row) => [row.toolName, row.mistake, row.fix, row.timesWritten])).toEqual([["tool_one", "Sent a field it does not take.", "Read the fields first.", 1]]);
    const inputs = await ctx.db.select().from(lessonInputs).where(eq(lessonInputs.companyId, companyId));
    expect(inputs.map((row) => ({ skillId: row.skillId, agentId: row.agentId, kind: row.kind, authority: row.authority, text: row.text, teamId: row.teamId }))).toEqual([
      { skillId: skillA, agentId: null, kind: "reflection", authority: "self", text: "Check the first line before the rest.", teamId },
    ]);
    // The organization has lessonRefresh off, so the input starts no refresh and no wake.
    expect(await wakeCount()).toBe(before);
  });

  it("writes an input for the agent when the agent used no skill on the work", async () => {
    const task = await aTask(writer, { reflection: true });
    expect((await reflect(task.id, [{ text: "One thing." }], await keyOn(writer, task.id))).status).toBe(200);
    const inputs = await ctx.db.select().from(lessonInputs).where(eq(lessonInputs.companyId, companyId));
    expect(inputs.map((row) => [row.skillId, row.agentId])).toEqual([[null, writer.id]]);
  });

  it("is refused from any task that is no reflection task", async () => {
    const task = await aTask(writer, { skillId: skillA });
    const res = await reflect(task.id, [{ text: "One thing." }], await keyOn(writer, task.id));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain("reflection task");
    expect(await ctx.db.select().from(lessonInputs).where(eq(lessonInputs.companyId, companyId))).toEqual([]);
  });

  it("is refused on the reflection task of another agent", async () => {
    const theirs = await aTask(other, { reflection: true });
    const mine = await aTask(writer, { reflection: true });
    expect((await reflect(theirs.id, [{ text: "One thing." }], await keyOn(writer, mine.id))).status).toBe(403);
  });

  it("takes at most three items, and records them once", async () => {
    const task = await aTask(writer, { reflection: true });
    const key = await keyOn(writer, task.id);
    const four = [1, 2, 3, 4].map((n) => ({ text: `Item ${n}.` }));
    expect((await reflect(task.id, four, key)).status).toBe(400);
    expect((await reflect(task.id, four.slice(0, 3), key)).status).toBe(200);
    expect((await reflect(task.id, [{ text: "Item 5." }], key)).status).toBe(409);
    expect(await ctx.db.select().from(lessonInputs).where(eq(lessonInputs.companyId, companyId))).toHaveLength(3);
  });

  it("a tool lesson with the same words adds one to the lesson in use", async () => {
    await ctx.db.insert(toolLessons).values({ id: newId(), companyId, toolName: "tool_one", mistake: "Sent a field it does not take.", fix: "Read the fields first." });
    const task = await aTask(writer, { reflection: true });
    const res = await reflect(task.id, [{ tool: "tool_one", mistake: "sent a field  it does not take.", fix: "Read the fields first." }], await keyOn(writer, task.id));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { toolLessons: Array<{ restated: boolean }> }).toolLessons[0]!.restated).toBe(true);
    expect((await ctx.db.select().from(toolLessons).where(eq(toolLessons.companyId, companyId))).map((row) => row.timesWritten)).toEqual([2]);
  });

  it("D4 finds a tool lesson that says the same in other words, and adds one to it", async () => {
    const id = newId();
    await ctx.db.insert(toolLessons).values({ id, companyId, toolName: "tool_one", mistake: "Sent a field it does not take.", fix: "Read the fields first." });
    ctx.services.decide.fake.set("d4", { type: "choice", choice: id, confidence: 0.95 });
    const task = await aTask(writer, { reflection: true });
    expect((await reflect(task.id, [{ tool: "tool_one", mistake: "Gave an unknown field.", fix: "List the fields before the call." }], await keyOn(writer, task.id))).status).toBe(200);
    const rows = await ctx.db.select().from(toolLessons).where(and(eq(toolLessons.companyId, companyId), eq(toolLessons.toolName, "tool_one")));
    expect(rows.map((row) => row.timesWritten)).toEqual([2]);
  });

  it("an unsure D4 writes a new tool lesson", async () => {
    await ctx.db.insert(toolLessons).values({ id: newId(), companyId, toolName: "tool_one", mistake: "Sent a field it does not take.", fix: "Read the fields first." });
    ctx.services.decide.fake.set("d4", { type: "choice", choice: "none", confidence: 0.5 });
    const task = await aTask(writer, { reflection: true });
    expect((await reflect(task.id, [{ tool: "tool_one", mistake: "Called it twice.", fix: "Call it once." }], await keyOn(writer, task.id))).status).toBe(200);
    expect(await ctx.db.select().from(toolLessons).where(eq(toolLessons.companyId, companyId))).toHaveLength(2);
  });
});

describe("search_library", () => {
  type LibraryBody = { items: Array<{ title: string; text: string; cut: boolean; team: { slug: string; name: string } }> };
  const writeTwo = async () => {
    const otherTeam = (await createTeam(ctx, companyId, { name: "Team Two", slug: "team-two" })).id;
    await ctx.services.library.write({ companyId, teamId, kind: "research", title: "Notes on widgets", body: "The widget counts went up.", sourceRef: "task:a" });
    await ctx.services.library.write({ companyId, teamId: otherTeam, kind: "research", title: "Widgets elsewhere", body: "The widget counts went down.", sourceRef: "task:b" });
  };
  const searchAs = async (query: string) => ctx.request("GET", `/api/v1/agents/me/library?${query}`, undefined, await keyOn(writer, (await aTask(writer)).id));

  it("with no team filter, gives the text and the team of the best matches of every team", async () => {
    await writeTwo();
    const res = await searchAs(`q=${encodeURIComponent("widget counts")}`);
    expect(res.status, await res.clone().text()).toBe(200);
    const body = (await res.json()) as LibraryBody;
    expect(body.items.map((item) => [item.title, item.text, item.cut, item.team.slug]).sort()).toEqual([
      ["Notes on widgets", "The widget counts went up.", false, "team-one"],
      ["Widgets elsewhere", "The widget counts went down.", false, "team-two"],
    ]);
  });

  it("with a team filter, gives the documents of the teams it names only", async () => {
    await writeTwo();
    const res = await searchAs(`q=${encodeURIComponent("widget counts")}&teams=team-two`);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.json()) as LibraryBody).items.map((item) => [item.title, item.team.name])).toEqual([["Widgets elsewhere", "Team Two"]]);
  });

  it("a team slug that the organization does not have gives 400 and names the teams", async () => {
    await writeTwo();
    const res = await searchAs(`q=widget&teams=${encodeURIComponent("team-two,no-such-team")}`);
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).toContain("no-such-team");
    expect(text).toContain("team-two");
  });
});
