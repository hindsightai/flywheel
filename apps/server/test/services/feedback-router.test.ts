import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { agentSkills, decisions, lessonInputs, newId, pipelineStages, ruleHits, skills, taskComments, taskInteractions, tasks, teams, agentWakeupRequests, workProductActivity } from "@hindsight-os/db";
import type { RetainItem } from "@hindsight-os/hindsight-client";
import { TaskCreate, type Task } from "@hindsight-os/shared";
import { shippedSkills } from "@hindsight-os/skills-catalog";
import { boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType, startRun, firstTaskOf } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { createDecideService, HOSTED_DECIDE_URL, type ModelAnswer } from "../../src/services/decide";
import type { HarnessAsk, HarnessDecider } from "../../src/services/decide-harness";
import { expectFactLines } from "../support/fact-lines";
import { createFeedbackRouter, EVERY, NOTE_QUESTION_ID, ONLY_THIS } from "../../src/services/feedback-router";

vi.setConfig({ testTimeout: 15_000 });

/**
 * Plan Task C1: each note of the person goes to one path. The decision model runs in its fake mode. The thresholds
 * here are open, so a fake answer above them is decided. The notes and the skills are placeholders that name no work.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
let functionId: string;
let writer: { id: string };
let lead: { id: string };
let reviewer: { id: string };
let skillA: string;
let skillB: string;
let stages: Map<string, string>;
let typeId: string;

const BANK = "hos-acme-team-one";
const dir = mkdtempSync(join(tmpdir(), "hos-decide-"));
const OPEN = join(dir, "open.json");
writeFileSync(OPEN, JSON.stringify({ decisions: { d1: { threshold: 0.8 }, d2: { threshold: 0.8 }, d4: { threshold: 0.8 } } }));

beforeAll(async () => {
  ctx = await createTestContext({ decideThresholdsFile: OPEN }, { runtime: "manual", databaseSuffix: "feedbackrouter" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  ctx.services.decide.fake.clear();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string };
  writer = await hire("Writer");
  lead = await hire("Lead");
  reviewer = await hire("Reviewer");
  teamId = (await createTeam(ctx, companyId, { name: "Team One", slug: "team-one", agentIds: [writer.id, lead.id, reviewer.id] })).id;
  await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
  const made = await createBusinessFunction(ctx, companyId, { teamId, name: "Work", slug: "work", deliverableTypes: [{ key: "piece", label: "Piece", isDeliverable: true }] });
  functionId = made.id;
  typeId = made.deliverableTypes[0]!.id;
  stages = await stagesForType(ctx, companyId, typeId, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "review", name: "Review", ownerAgentId: reviewer.id }, { key: "done", name: "Done" }]);
  const skill = async (slug: string) => {
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/skills`, { files: [{ path: "SKILL.md", body: `---\nname: ${slug}\ndescription: The skill ${slug}.\n---\n\n# Body\n` }] });
    const id = ((await res.json()) as { id: string }).id;
    await ctx.db.insert(agentSkills).values({ agentId: writer.id, skillId: id });
    return id;
  };
  skillA = await skill("doing-a");
  skillB = await skill("doing-b");
});
afterAll(() => ctx.close());

const router = () => ctx.services.feedbackRouter;
const answer = (decision: "d1" | "d2" | "d4", choice: string, confidence = 0.95) => ctx.services.decide.fake.set(decision, { type: "choice", choice, confidence } satisfies ModelAnswer);
const aTask = (over: { skillId?: string; assignee?: string } = {}) =>
  ctx.db.transaction(async (tx) => {
    const task = await ctx.services.tasks.createWithin(tx, companyId, TaskCreate.parse({ title: "A task", assignee: { kind: "agent", id: over.assignee ?? writer.id }, status: "in_progress", businessFunctionId: functionId }), null, { silentAssign: true });
    if (over.skillId) await tx.update(tasks).set({ skillId: over.skillId }).where(eq(tasks.id, task.id));
    return task as Task;
  });
/** A comment of the person, written to the table, so no trigger routes it before the test does. */
async function comment(taskId: string, body: string): Promise<string> {
  const id = newId();
  await ctx.db.insert(taskComments).values({ id, companyId, taskId, authorKind: "user", authorId: ctx.operator.id, body });
  return `comment:${id}`;
}
const inputsOf = (sourceRef: string) => ctx.db.select().from(lessonInputs).where(and(eq(lessonInputs.companyId, companyId), eq(lessonInputs.sourceRef, sourceRef)));
const hitsOf = (sourceId: string) => ctx.db.select().from(ruleHits).where(and(eq(ruleHits.companyId, companyId), eq(ruleHits.sourceId, sourceId)));
const retained = (documentId: string): RetainItem | undefined => ctx.hindsight.retained(BANK).find((item) => item.documentId === documentId);
async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > deadline) return value;
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("D1 sends each note to its path", () => {
  it("rule: the note goes to fromNote, as before the model", async () => {
    answer("d1", "rule");
    const task = await aTask();
    const sourceId = await comment(task.id, "Note one.");
    await router().route({ companyId, sourceId });
    expect((await hitsOf(sourceId)).length).toBeGreaterThan(0);
    expect(await inputsOf(sourceId)).toEqual([]);
  });

  it("setup: the lead gets a setup change task with the person's words and a wake, and nothing goes to fromNote", async () => {
    answer("d1", "setup");
    const task = await aTask();
    const sourceId = await comment(task.id, "Note two.");
    await router().route({ companyId, sourceId });
    const opened = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.openedWith, "setup_change")));
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ assigneeKind: "agent", assigneeId: lead.id, noteSourceId: sourceId, businessFunctionId: functionId });
    expectFactLines(opened[0]!.description, "changing-the-plan");
    expect(opened[0]!.description).toContain("- Note of the person: Note two.");
    expect(opened[0]!.description).not.toMatch(/Make the change|resolution/);
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, lead.id), eq(agentWakeupRequests.reason, "setup_change")));
    expect(wakes).toHaveLength(1);
    expect(await hitsOf(sourceId)).toEqual([]);
    expect(await inputsOf(sourceId)).toEqual([]);
  });

  it("lesson on a task with a skill: one person input for that skill, retained with the tags of spec 6.6", async () => {
    answer("d1", "lesson");
    const task = await aTask({ skillId: skillA });
    const sourceId = await comment(task.id, "Note three.");
    await router().route({ companyId, sourceId });
    const rows = await inputsOf(sourceId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ skillId: skillA, agentId: null, teamId, kind: "note", authority: "person", text: "Note three.", memoryDocumentId: `note:${sourceId}` });
    const item = retained(`note:${sourceId}`);
    expect(item?.tags).toEqual(expect.arrayContaining([`team:${teamId}`, `skill:${skillA}`, "authority:person", "kind:note"]));
    expect(await hitsOf(sourceId)).toEqual([]);
  });

  it("lesson on a task with no skill: D2 names a skill of the agent", async () => {
    answer("d1", "lesson");
    // The options are in the order of the slug. 3 built-in slugs come before doing-a, so doing-b is the fifth.
    answer("d2", "S5");
    const task = await aTask();
    const sourceId = await comment(task.id, "Note four.");
    await router().route({ companyId, sourceId });
    expect((await inputsOf(sourceId)).map((row) => row.skillId)).toEqual([skillB]);
  });

  /** The agent reads the built-in skills, so a note can be about one of them. */
  it("lesson on a task with no skill: D2 can pick a built-in skill", async () => {
    answer("d1", "lesson");
    answer("d2", "S1");
    const task = await aTask();
    const sourceId = await comment(task.id, "Note six.");
    await router().route({ companyId, sourceId });
    const [own] = await ctx.db.select({ id: skills.id }).from(skills).where(and(eq(skills.companyId, companyId), isNull(skills.teamId), eq(skills.slug, "asking-for-and-doing-a-review")));
    expect((await inputsOf(sourceId)).map((row) => row.skillId)).toEqual([own!.id]);
  });

  it("lesson with D2 unsure: the input goes to the agent's own lessons", async () => {
    answer("d1", "lesson");
    answer("d2", "S1", 0.4);
    const task = await aTask();
    const sourceId = await comment(task.id, "Note five.");
    await router().route({ companyId, sourceId });
    const rows = await inputsOf(sourceId);
    expect(rows.map((row) => ({ skillId: row.skillId, agentId: row.agentId }))).toEqual([{ skillId: null, agentId: writer.id }]);
    expect(retained(`note:${sourceId}`)?.tags).toEqual(expect.arrayContaining([`agent:${writer.id}`]));
  });

  it("lesson that D4 finds again: the lesson's repeat count goes up by one, and the input is written", async () => {
    const set = await ctx.services.lessons.propose(companyId, { skillId: skillA }, [{ text: "Lesson one.", authority: "person" }, { text: "Lesson two.", authority: "agent" }], "inputs");
    await ctx.services.lessons.activate(companyId, set.setId);
    answer("d1", "lesson");
    answer("d4", "L2");
    const task = await aTask({ skillId: skillA });
    const sourceId = await comment(task.id, "Note six.");
    await router().route({ companyId, sourceId });
    const counts = (await ctx.services.lessons.activeFor(companyId, { skillId: skillA })).map((row) => [row.text, row.timesRepeated]);
    expect(counts).toEqual([
      ["Lesson one.", 0],
      ["Lesson two.", 1],
    ]);
    expect(await inputsOf(sourceId)).toHaveLength(1);
  });

  it("lesson that D4 finds new: no count changes", async () => {
    const set = await ctx.services.lessons.propose(companyId, { skillId: skillA }, [{ text: "Lesson one.", authority: "person" }], "inputs");
    await ctx.services.lessons.activate(companyId, set.setId);
    answer("d1", "lesson");
    answer("d4", "none");
    const task = await aTask({ skillId: skillA });
    await router().route({ companyId, sourceId: await comment(task.id, "Note seven.") });
    expect((await ctx.services.lessons.activeFor(companyId, { skillId: skillA }))[0]!.timesRepeated).toBe(0);
  });

  it("one-off: nothing more is written, and nothing goes to fromNote", async () => {
    answer("d1", "one-off");
    const task = await aTask();
    const sourceId = await comment(task.id, "Note eight.");
    await router().route({ companyId, sourceId });
    expect(await inputsOf(sourceId)).toEqual([]);
    expect(await hitsOf(sourceId)).toEqual([]);
    expect(retained(`note:${sourceId}`)).toBeUndefined();
  });
});

describe("D1 unsure: the server asks the person", () => {
  const cardsOn = (taskId: string) => ctx.db.select().from(taskInteractions).where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.taskId, taskId)));

  it("opens one card on the note's task, and a second route of the note opens no other", async () => {
    answer("d1", "lesson", 0.5);
    const task = await aTask({ skillId: skillA });
    const sourceId = await comment(task.id, "Note nine.");
    await router().route({ companyId, sourceId });
    await router().route({ companyId, sourceId });
    const cards = await cardsOn(task.id);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ kind: "questions", status: "pending", requestedByAgentId: null, title: "Should this apply to every task, or only this one?" });
    expect(cards[0]!.payload).toMatchObject({ noteSourceId: sourceId, blocksTask: false });
    expect(cards[0]!.payload).not.toHaveProperty("optional");
    expect(await inputsOf(sourceId)).toEqual([]);
    expect(await hitsOf(sourceId)).toEqual([]);
  });

  it("the person sees the card in Waiting on you and in the inbox, the task is not blocked, and a sign-in on the task still shows", async () => {
    answer("d1", "lesson", 0.5);
    const task = await aTask({ skillId: skillA });
    const sourceId = await comment(task.id, "Note twelve.");
    await router().route({ companyId, sourceId });
    const [card] = await cardsOn(task.id);
    const signIn = (await ctx.services.accessRequests.raiseWithin(ctx.db, companyId, { account: "Account one", purpose: "Placeholder purpose", origins: ["https://one.example.com"] }, { kind: "user", id: ctx.operator.id }, { taskId: task.id }))!;

    const waiting = await ctx.services.waiting.list(companyId, new Date());
    expect(waiting.groups.flatMap((group) => group.questions).map((question) => question.id)).toContain(card!.id);
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json()) as { decisions: { kind: string; interaction?: { id: string }; request?: { id: string } }[] };
    expect(inbox.decisions.some((row) => row.interaction?.id === card!.id)).toBe(true);
    expect(inbox.decisions.some((row) => row.kind === "access_request" && row.request?.id === signIn.id)).toBe(true);
    const [row] = await ctx.db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(row).toMatchObject({ status: "in_progress", blockedReasonCode: null });
  });

  /**
   * CI at 23b59e4f: a new task routes its brief as a note, and a comment routed at the same moment lost its card.
   * Two cards on one task, asked at once, must both open.
   */
  it("opens a card for each of two notes on one task routed at the same moment", async () => {
    answer("d1", "lesson", 0.5);
    const task = await aTask({ skillId: skillA });
    for (let round = 0; round < 5; round += 1) {
      const sources = [await comment(task.id, `Note a${round}.`), await comment(task.id, `Note b${round}.`)];
      await Promise.all(sources.map((sourceId) => router().route({ companyId, sourceId })));
      const marks = (await cardsOn(task.id)).map((card) => (card.payload as { noteSourceId?: string }).noteSourceId);
      for (const sourceId of sources) expect(marks).toContain(sourceId);
    }
  });

  it("does not stop the agent's own question: the agent asks with the card open, and the answer releases the task", async () => {
    answer("d1", "lesson", 0.5);
    const asker = (await hireAgent(ctx, companyId, { name: "Asker", title: "Asker", harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
    // `aTask` writes no brief. A task the person writes through the route routes its brief after the response, and
    // that route outlived the test: the next test's reset then met its transaction in a deadlock.
    const task = await aTask({ assignee: asker.id });
    const sourceId = await comment(task.id, "Note thirteen.");
    await router().route({ companyId, sourceId });
    expect((await cardsOn(task.id)).map((card) => (card.payload as { noteSourceId?: string }).noteSourceId)).toEqual([sourceId]);

    const run = await startRun(ctx, companyId, asker.id, task.id);
    const blocked = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/block`, { reason: "Which one?", needsPerson: true }, boundAgent(asker.apiKey.token, run.id));
    expect(blocked.status, await blocked.clone().text()).toBe(200);
    const asked = (await cardsOn(task.id)).find((card) => card.requestedByAgentId === asker.id);
    expect(asked).toMatchObject({ kind: "questions", status: "pending", title: "Which one" });
    expect((await ctx.db.select().from(tasks).where(eq(tasks.id, task.id)))[0]).toMatchObject({ status: "blocked", blockedReasonCode: "question_pending" });

    await ctx.services.interactions.respond(companyId, asked!.id, { answers: [{ questionId: "answer", optionIds: [], otherText: "That one." }] }, { kind: "user", id: ctx.operator.id });
    expect((await ctx.db.select().from(tasks).where(eq(tasks.id, task.id)))[0]).toMatchObject({ status: "todo", blockedReasonCode: null });
  });

  it("the answer Every makes the note a lesson, through the answer's own route", async () => {
    answer("d1", "lesson", 0.5);
    const task = await aTask({ skillId: skillA });
    const sourceId = await comment(task.id, "Note ten.");
    await router().route({ companyId, sourceId });
    const [card] = await cardsOn(task.id);
    await ctx.services.interactions.respond(companyId, card!.id, { answers: [{ questionId: NOTE_QUESTION_ID, optionIds: [EVERY] }] }, { kind: "user", id: ctx.operator.id });
    const rows = await until(() => inputsOf(sourceId), (list) => list.length > 0);
    expect(rows.map((row) => row.skillId)).toEqual([skillA]);
    expect(await hitsOf(`answer:${card!.id}`)).toEqual([]);
  });

  it("the answer Only this one writes nothing", async () => {
    answer("d1", "lesson", 0.5);
    const task = await aTask({ skillId: skillA });
    const sourceId = await comment(task.id, "Note eleven.");
    await router().route({ companyId, sourceId });
    const [card] = await cardsOn(task.id);
    await ctx.services.interactions.respond(companyId, card!.id, { answers: [{ questionId: NOTE_QUESTION_ID, optionIds: [ONLY_THIS] }] }, { kind: "user", id: ctx.operator.id });
    await router().route({ companyId, sourceId: `answer:${card!.id}` });
    expect(await inputsOf(sourceId)).toEqual([]);
    expect(await hitsOf(sourceId)).toEqual([]);
  });
});

describe("the switch and the fallback", () => {
  it("with the threshold at 1.01, every note goes to fromNote, and the model is not called", async () => {
    const closed = createDecideService({ db: ctx.db, log: silentLog, config: { decideUrl: "http://decide.test", decideApiKey: undefined, decideMode: "fake", decideThresholdsFile: undefined }, thresholds: { decisions: {} } });
    closed.fake.set("d1", { type: "choice", choice: "lesson", confidence: 0.99 });
    const fromNote = vi.fn(async () => true);
    const local = createFeedbackRouter({ db: ctx.db, log: silentLog, decide: closed, personRules: { readNote: ctx.services.personRules.readNote, fromNote }, interactions: ctx.services.interactions, tasks: ctx.services.tasks, memory: ctx.services.memory, skillCatalog: shippedSkills });
    const task = await aTask({ skillId: skillA });
    const sources = [await comment(task.id, "Note twelve."), await comment(task.id, "Note thirteen.")];
    for (const sourceId of sources) await local.route({ companyId, sourceId });
    expect(fromNote.mock.calls.map((call) => (call as unknown as [{ sourceId: string }])[0].sourceId)).toEqual(sources);
    expect(await ctx.db.select().from(decisions).where(eq(decisions.companyId, companyId))).toEqual([]);
    expect(await ctx.db.select().from(lessonInputs).where(eq(lessonInputs.companyId, companyId))).toEqual([]);
  });

  it("an unreachable model sends the note to fromNote, opens no card and stores unreachable", async () => {
    const task = await aTask({ skillId: skillA });
    const sourceId = await comment(task.id, "Note fourteen.");
    await router().route({ companyId, sourceId });
    expect((await hitsOf(sourceId)).length).toBeGreaterThan(0);
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id))).toEqual([]);
    const rows = await ctx.db.select().from(decisions).where(and(eq(decisions.companyId, companyId), eq(decisions.subjectRef, sourceId)));
    expect(rows.map((row) => [row.decision, row.outcome])).toEqual([["d1", "unreachable"]]);
  });

  it("with no decision model, the harness sorts the note, and an unsure harness opens a card", async () => {
    // The real mode with no decision model and no calibration. Only the harness answers. No CLI starts.
    let reply: HarnessAsk = { backend: "codex_local", answer: { answer: "lesson", confidence: 0.7 } };
    const harness: HarnessDecider = { ask: async () => reply };
    const decide = createDecideService({ db: ctx.db, log: silentLog, config: { decideUrl: HOSTED_DECIDE_URL, decideApiKey: undefined, decideMode: "real", decideThresholdsFile: undefined }, thresholds: { decisions: {} }, harness });
    const fromNote = vi.fn(async () => true);
    const local = createFeedbackRouter({ db: ctx.db, log: silentLog, decide, personRules: { readNote: ctx.services.personRules.readNote, fromNote }, interactions: ctx.services.interactions, tasks: ctx.services.tasks, memory: ctx.services.memory, skillCatalog: shippedSkills });
    const task = await aTask({ skillId: skillA });
    const lesson = await comment(task.id, "Note of the harness.");
    await local.route({ companyId, sourceId: lesson });
    expect((await inputsOf(lesson)).map((row) => [row.skillId, row.text])).toEqual([[skillA, "Note of the harness."]]);
    expect(fromNote).not.toHaveBeenCalled();
    const [row] = await ctx.db.select().from(decisions).where(and(eq(decisions.companyId, companyId), eq(decisions.subjectRef, lesson)));
    expect(row).toMatchObject({ decision: "d1", outcome: "decided", answer: "lesson", backend: "codex_local" });

    reply = { backend: "codex_local", answer: { unsure: true } };
    const unsure = await comment(task.id, "Another note.");
    await local.route({ companyId, sourceId: unsure });
    expect(await inputsOf(unsure)).toEqual([]);
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id))).toHaveLength(1);
    expect(fromNote).not.toHaveBeenCalled();
  });

  it("the note of a review verdict goes through route", async () => {
    answer("d1", "lesson");
    const task = await aTask({ skillId: skillA });
    const request = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, task.id, { title: "Look at it", detail: "It is ready." }, { kind: "agent", id: writer.id }));
    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/accept`, { note: "Note fifteen." });
    expect(accepted.status).toBe(200);
    const sourceId = `verdict:${task.id}:r1`;
    const rows = await until(() => inputsOf(sourceId), (list) => list.length > 0);
    expect(rows.map((row) => [row.skillId, row.text])).toEqual([[skillA, "Note fifteen."]]);
    expect(await hitsOf(sourceId)).toEqual([]);
  });
});

describe("plan Task C2: an override reaches both skills", () => {
  it("a lesson note on a work product whose last review failed writes one person input for each skill", async () => {
    answer("d1", "lesson");
    const { workProduct } = await firstTaskOf(ctx, typeId).then((task) => ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId, title: "Piece one", fields: {}, source: "person", by: { kind: "user", id: ctx.operator.id }, task, scheduled: null })));
    const make = (stageKey: string, assignee: string, skillId: string) =>
      ctx.db.transaction(async (tx) => {
        const task = await ctx.services.tasks.createWithin(tx, companyId, TaskCreate.parse({ title: stageKey, assignee: { kind: "agent", id: assignee }, status: "in_progress", businessFunctionId: functionId }), null, { silentAssign: true, workProduct: { id: workProduct.id, stageId: stages.get(stageKey)! } });
        await tx.update(tasks).set({ skillId }).where(eq(tasks.id, task.id));
        return task;
      });
    const rework = await make("draft", writer.id, skillA);
    const review = await make("review", reviewer.id, skillB);
    await ctx.db.insert(workProductActivity).values({ id: newId(), companyId, workProductId: workProduct.id, kind: "sent_back", fromStageId: stages.get("review")!, toStageId: stages.get("draft")!, actorKind: "agent", actorId: reviewer.id, taskId: review.id, note: "Fix it." });
    const sourceId = await comment(rework.id, "Note sixteen.");
    await router().route({ companyId, sourceId });
    const rows = await inputsOf(sourceId);
    expect(rows.map((row) => row.skillId).sort()).toEqual([skillA, skillB].sort());
    expect(rows.every((row) => row.authority === "person")).toBe(true);
    expect(retained(`note:${sourceId}`)?.tags).toEqual(expect.arrayContaining([`skill:${skillA}`, `skill:${skillB}`, "authority:person", `work-product:${workProduct.id}`]));
  });
});

describe("a note on a stage task goes to the skill of the stage", () => {
  const operator = () => ({ kind: "user", id: ctx.operator.id }) as const;
  const stageSkill = (skillId: string | null) => ctx.db.update(pipelineStages).set({ skillId }).where(eq(pipelineStages.id, stages.get("draft")!));
  /** A work product in Draft, and the task that its entry opened for the owner of Draft. */
  async function aStageTask(): Promise<{ workProductId: string; taskId: string }> {
    const { workProduct } = await firstTaskOf(ctx, typeId).then((task) => ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId, title: "Piece one", fields: {}, source: "person", by: operator(), task, scheduled: null })));
    const [task] = await ctx.db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, workProduct.id)));
    return { workProductId: workProduct.id, taskId: task!.id };
  }
  async function skillsOfNote(taskId: string, body: string): Promise<(string | null)[]> {
    answer("d1", "lesson");
    const sourceId = await comment(taskId, body);
    await router().route({ companyId, sourceId });
    return (await inputsOf(sourceId)).map((row) => row.skillId);
  }

  it("the note becomes an input of the skill of the stage", async () => {
    await stageSkill(skillA);
    const { taskId } = await aStageTask();
    expect(await skillsOfNote(taskId, "Note twenty.")).toEqual([skillA]);
  });

  it("after the person changes the skill of the stage, the note becomes an input of the new skill", async () => {
    await stageSkill(skillA);
    const { taskId } = await aStageTask();
    await stageSkill(skillB);
    expect(await skillsOfNote(taskId, "Note twenty-one.")).toEqual([skillB]);
  });

  it("the same holds for a task that a person makes on the work product", async () => {
    await stageSkill(skillA);
    const { workProductId } = await aStageTask();
    const made = await ctx.services.tasks.create(companyId, TaskCreate.parse({ title: "A second task", assignee: { kind: "agent", id: writer.id }, workProductId }), operator());
    expect(await skillsOfNote(made.id, "Note twenty-two.")).toEqual([skillA]);
    await stageSkill(skillB);
    expect(await skillsOfNote(made.id, "Note twenty-three.")).toEqual([skillB]);
  });

  it("a stage with no skill leaves the skill that the agent gave to the task", async () => {
    const { taskId } = await aStageTask();
    await ctx.db.update(tasks).set({ skillId: skillB }).where(eq(tasks.id, taskId));
    expect(await skillsOfNote(taskId, "Note twenty-four.")).toEqual([skillB]);
  });
});
