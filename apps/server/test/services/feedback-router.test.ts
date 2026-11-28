import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { decisions, newId, ruleHits, taskComments, taskInteractions, tasks, teams, agentWakeupRequests } from "@hindsight-os/db";
import { TaskCreate, type Task } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunction, createCompany, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { createDecideService, HOSTED_DECIDE_URL, type ModelAnswer } from "../../src/services/decide";
import type { HarnessAsk, HarnessDecider } from "../../src/services/decide-harness";
import { expectFactLines } from "../support/fact-lines";
import { createFeedbackRouter, EVERY, NOTE_QUESTION_ID, ONLY_THIS } from "../../src/services/feedback-router";

vi.setConfig({ testTimeout: 15_000 });

/**
 * Each note of the person goes to one path. The decision model runs in its fake mode. The thresholds here are open,
 * so a fake answer above them is decided. The notes are placeholders.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
let functionId: string;
let writer: { id: string };
let lead: { id: string };

const dir = mkdtempSync(join(tmpdir(), "hos-decide-"));
const OPEN = join(dir, "open.json");
writeFileSync(OPEN, JSON.stringify({ decisions: { d1: { threshold: 0.8 } } }));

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
  teamId = (await createTeam(ctx, companyId, { name: "Team One", slug: "team-one", agentIds: [writer.id, lead.id] })).id;
  await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
  functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Work", slug: "work", deliverableTypes: [{ key: "piece", label: "Piece", isDeliverable: true }] })).id;
});
afterAll(() => ctx.close());

const router = () => ctx.services.feedbackRouter;
const answer = (choice: string, confidence = 0.95) => ctx.services.decide.fake.set("d1", { type: "choice", choice, confidence } satisfies ModelAnswer);
const aTask = (over: { assignee?: string } = {}) =>
  ctx.db.transaction(async (tx) => (await ctx.services.tasks.createWithin(tx, companyId, TaskCreate.parse({ title: "A task", assignee: { kind: "agent", id: over.assignee ?? writer.id }, status: "in_progress", businessFunctionId: functionId }), null, { silentAssign: true })) as Task);
/** A comment of the person, written to the table, so no trigger routes it before the test does. */
async function comment(taskId: string, body: string): Promise<string> {
  const id = newId();
  await ctx.db.insert(taskComments).values({ id, companyId, taskId, authorKind: "user", authorId: ctx.operator.id, body });
  return `comment:${id}`;
}
const hitsOf = (sourceId: string) => ctx.db.select().from(ruleHits).where(and(eq(ruleHits.companyId, companyId), eq(ruleHits.sourceId, sourceId)));
async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > deadline) return value;
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("D1 sends each note to its path", () => {
  it("rule: the note goes to fromNote", async () => {
    answer("rule");
    const task = await aTask();
    const sourceId = await comment(task.id, "Note one.");
    await router().route({ companyId, sourceId });
    expect((await hitsOf(sourceId)).length).toBeGreaterThan(0);
  });

  it("setup: the lead gets a setup change task with the person's words and a wake, and nothing goes to fromNote", async () => {
    answer("setup");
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
  });

  it("one-off: nothing more is written, and nothing goes to fromNote", async () => {
    answer("one-off");
    const task = await aTask();
    const sourceId = await comment(task.id, "Note eight.");
    await router().route({ companyId, sourceId });
    expect(await hitsOf(sourceId)).toEqual([]);
    expect(await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.openedWith, "setup_change")))).toEqual([]);
  });
});

describe("D1 unsure: the server asks the person", () => {
  const cardsOn = (taskId: string) => ctx.db.select().from(taskInteractions).where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.taskId, taskId)));

  it("opens one card on the note's task, and a second route of the note opens no other", async () => {
    answer("rule", 0.5);
    const task = await aTask();
    const sourceId = await comment(task.id, "Note nine.");
    await router().route({ companyId, sourceId });
    await router().route({ companyId, sourceId });
    const cards = await cardsOn(task.id);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ kind: "questions", status: "pending", requestedByAgentId: null, title: "Should this apply to every task, or only this one?" });
    expect(cards[0]!.payload).toMatchObject({ noteSourceId: sourceId, blocksTask: false });
    expect(cards[0]!.payload).not.toHaveProperty("optional");
    expect(await hitsOf(sourceId)).toEqual([]);
  });

  it("the person sees the card in Waiting on you and in the inbox, the task is not blocked, and a sign-in on the task still shows", async () => {
    answer("rule", 0.5);
    const task = await aTask();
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
    answer("rule", 0.5);
    const task = await aTask();
    for (let round = 0; round < 5; round += 1) {
      const sources = [await comment(task.id, `Note a${round}.`), await comment(task.id, `Note b${round}.`)];
      await Promise.all(sources.map((sourceId) => router().route({ companyId, sourceId })));
      const marks = (await cardsOn(task.id)).map((card) => (card.payload as { noteSourceId?: string }).noteSourceId);
      for (const sourceId of sources) expect(marks).toContain(sourceId);
    }
  });

  it("does not stop the agent's own question: the agent asks with the card open, and the answer releases the task", async () => {
    answer("rule", 0.5);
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

  it("the answer Every makes the note a rule, through the answer's own route", async () => {
    answer("rule", 0.5);
    const task = await aTask();
    const sourceId = await comment(task.id, "Note ten.");
    await router().route({ companyId, sourceId });
    const [card] = await cardsOn(task.id);
    await ctx.services.interactions.respond(companyId, card!.id, { answers: [{ questionId: NOTE_QUESTION_ID, optionIds: [EVERY] }] }, { kind: "user", id: ctx.operator.id });
    expect((await until(() => hitsOf(sourceId), (list) => list.length > 0)).length).toBeGreaterThan(0);
    expect(await hitsOf(`answer:${card!.id}`)).toEqual([]);
  });

  it("the answer Only this one writes nothing", async () => {
    answer("rule", 0.5);
    const task = await aTask();
    const sourceId = await comment(task.id, "Note eleven.");
    await router().route({ companyId, sourceId });
    const [card] = await cardsOn(task.id);
    await ctx.services.interactions.respond(companyId, card!.id, { answers: [{ questionId: NOTE_QUESTION_ID, optionIds: [ONLY_THIS] }] }, { kind: "user", id: ctx.operator.id });
    await router().route({ companyId, sourceId: `answer:${card!.id}` });
    expect(await hitsOf(sourceId)).toEqual([]);
  });
});

describe("the switch and the fallback", () => {
  it("with the threshold at 1.01, every note goes to fromNote, and the model is not called", async () => {
    const closed = createDecideService({ db: ctx.db, log: silentLog, config: { decideUrl: "http://decide.test", decideApiKey: undefined, decideMode: "fake", decideThresholdsFile: undefined }, thresholds: { decisions: {} } });
    closed.fake.set("d1", { type: "choice", choice: "one-off", confidence: 0.99 });
    const fromNote = vi.fn(async () => true);
    const local = createFeedbackRouter({ db: ctx.db, log: silentLog, decide: closed, personRules: { readNote: ctx.services.personRules.readNote, fromNote }, interactions: ctx.services.interactions, tasks: ctx.services.tasks });
    const task = await aTask();
    const sources = [await comment(task.id, "Note twelve."), await comment(task.id, "Note thirteen.")];
    for (const sourceId of sources) await local.route({ companyId, sourceId });
    expect(fromNote.mock.calls.map((call) => (call as unknown as [{ sourceId: string }])[0].sourceId)).toEqual(sources);
    expect(await ctx.db.select().from(decisions).where(eq(decisions.companyId, companyId))).toEqual([]);
  });

  it("an unreachable model sends the note to fromNote, opens no card and stores unreachable", async () => {
    const task = await aTask();
    const sourceId = await comment(task.id, "Note fourteen.");
    await router().route({ companyId, sourceId });
    expect((await hitsOf(sourceId)).length).toBeGreaterThan(0);
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id))).toEqual([]);
    const rows = await ctx.db.select().from(decisions).where(and(eq(decisions.companyId, companyId), eq(decisions.subjectRef, sourceId)));
    expect(rows.map((row) => [row.decision, row.outcome])).toEqual([["d1", "unreachable"]]);
  });

  it("with no decision model, the harness sorts the note, and an unsure harness opens a card", async () => {
    // The real mode with no decision model and no calibration. Only the harness answers. No CLI starts.
    let reply: HarnessAsk = { backend: "codex_local", answer: { answer: "rule", confidence: 0.7 } };
    const harness: HarnessDecider = { ask: async () => reply };
    const decide = createDecideService({ db: ctx.db, log: silentLog, config: { decideUrl: HOSTED_DECIDE_URL, decideApiKey: undefined, decideMode: "real", decideThresholdsFile: undefined }, thresholds: { decisions: {} }, harness });
    const fromNote = vi.fn(async () => true);
    const local = createFeedbackRouter({ db: ctx.db, log: silentLog, decide, personRules: { readNote: ctx.services.personRules.readNote, fromNote }, interactions: ctx.services.interactions, tasks: ctx.services.tasks });
    const task = await aTask();
    const sorted = await comment(task.id, "Note of the harness.");
    await local.route({ companyId, sourceId: sorted });
    expect(fromNote.mock.calls.map((call) => (call as unknown as [{ sourceId: string }])[0].sourceId)).toEqual([sorted]);
    const [row] = await ctx.db.select().from(decisions).where(and(eq(decisions.companyId, companyId), eq(decisions.subjectRef, sorted)));
    expect(row).toMatchObject({ decision: "d1", outcome: "decided", answer: "rule", backend: "codex_local" });

    reply = { backend: "codex_local", answer: { unsure: true } };
    const unsure = await comment(task.id, "Another note.");
    await local.route({ companyId, sourceId: unsure });
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id))).toHaveLength(1);
    expect(fromNote).toHaveBeenCalledTimes(1);
  });

  it("the note of a review verdict goes through route", async () => {
    answer("one-off");
    const task = await aTask();
    const request = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, task.id, { title: "Look at it", detail: "It is ready." }, { kind: "agent", id: writer.id }));
    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/accept`, { note: "Note fifteen." });
    expect(accepted.status).toBe(200);
    const sourceId = `verdict:${task.id}:r1`;
    const sorted = () => ctx.db.select().from(decisions).where(and(eq(decisions.companyId, companyId), eq(decisions.subjectRef, sourceId)));
    expect((await until(sorted, (list) => list.length > 0)).map((row) => [row.decision, row.answer])).toEqual([["d1", "one-off"]]);
    expect(await hitsOf(sourceId)).toEqual([]);
  });
});
