import { and, eq } from "drizzle-orm";
import { agents, decisions, feedbackDecisions, newId, pipelineStages, ruleHits, rules, taskComments, taskInteractions, taskRelations, tasks, teams, agentWakeupRequests } from "@hindsightai/db";
import { InteractionCreate, TaskCreate, type Task } from "@hindsightai/shared";
import { writeTestDeliverable, aWorkProduct, aWrittenTask, boundAgent, createBusinessFunction, createCompany, createTeam, finishRun, hireAgent, stagesForType, startRun } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { createDecideService, HOSTED_DECIDE_URL, type DecideService, type ModelAnswer } from "../../src/services/decide";
import type { HarnessAsk, HarnessDecider } from "../../src/services/decide-harness";
import { expectFactLines } from "../support/fact-lines";
import { createRequestThread } from "../../src/repos/request-threads";
import { createFeedbackRouter } from "../../src/services/feedback-router";
import type { Logger } from "../../src/log";

vi.setConfig({ testTimeout: 15_000 });

/**
 * Each note of the person stays on its task or goes to the team lead. The decision model runs in its fake mode. The
 * threshold of D1 is the one in the shipped file, 0.80. The notes are placeholders.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
let functionId: string;
let pieceTypeId: string;
let writer: { id: string; apiKey: { token: string } };
let lead: { id: string; apiKey: { token: string } };

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "feedbackrouter" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  ctx.services.decide.fake.clear();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string; apiKey: { token: string } };
  writer = await hire("Writer");
  lead = await hire("Lead");
  teamId = (await createTeam(ctx, companyId, { name: "Team One", slug: "team-one", agentIds: [writer.id, lead.id] })).id;
  await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
  const made = await createBusinessFunction(ctx, companyId, { teamId, name: "Work", slug: "work", deliverableTypes: [{ key: "piece", label: "Piece", isDeliverable: true }] });
  functionId = made.id;
  pieceTypeId = made.deliverableTypes[0]!.id;
});
afterAll(() => ctx.close());

const router = () => ctx.services.feedbackRouter;
const answer = (choice: string, confidence = 0.95) => ctx.services.decide.fake.set("d1", { type: "choice", choice, confidence } satisfies ModelAnswer);
const aTask = (agentId = writer.id) =>
  ctx.db.transaction(async (tx) => (await ctx.services.tasks.createWithin(tx, companyId, TaskCreate.parse({ title: "A task", assignee: { kind: "agent", id: agentId }, status: "in_progress", businessFunctionId: functionId }), null, { silentAssign: true })) as Task);
/** A comment of the person, written to the table, so no trigger routes it before the test does. */
async function comment(taskId: string, body: string): Promise<string> {
  const id = newId();
  await ctx.db.insert(taskComments).values({ id, companyId, taskId, authorKind: "user", authorId: ctx.operator.id, body });
  return `comment:${id}`;
}
/** The tasks that a note opened for the lead. */
const leadTasks = (sourceId?: string) =>
  ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.openedWith, "setup_change"), ...(sourceId ? [eq(tasks.noteSourceId, sourceId)] : [])));
const decisionsOf = (sourceId: string) => ctx.db.select().from(decisions).where(and(eq(decisions.companyId, companyId), eq(decisions.subjectRef, sourceId)));
const personRules = () => ctx.db.select().from(rules).where(and(eq(rules.companyId, companyId), eq(rules.source, "person")));
const hits = () => ctx.db.select().from(ruleHits).where(eq(ruleHits.companyId, companyId));
const cards = () => ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId));
/** A logger that keeps each warning. */
const recordingLog = () => {
  const warnings: { msg: string; meta: Record<string, unknown> | undefined }[] = [];
  const log: Logger = { ...silentLog, warn: (msg, meta) => void warnings.push({ msg, meta }) };
  return { warnings, log };
};
/** A router of its own, with the notes and the tasks of the test context. */
const routerWith = (over: { decide?: Pick<DecideService, "decide">; log?: Logger; readNote?: typeof ctx.services.personNotes.readNote } = {}) =>
  createFeedbackRouter({ db: ctx.db, log: over.log ?? silentLog, decide: over.decide ?? ctx.services.decide, notes: { readNote: over.readNote ?? ctx.services.personNotes.readNote, readNoteWithin: ctx.services.personNotes.readNoteWithin }, tasks: ctx.services.tasks });
async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > deadline) return value;
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("the boss replies in the inbox", () => {
  it("keeps recipient-scoped feedback out of the shared lead task", async () => {
    answer("general", 0.99);
    const task = await aTask(writer.id);
    const approval = await ctx.db.transaction(tx => ctx.services.interactions.requestApprovalWithin(tx, companyId, task.id,
      { title: "Private quote", effect: { kind: "complete_task", taskId: task.id } }, { kind: "agent", id: writer.id }));
    const thread = await createRequestThread(ctx.db, { companyId, teamId, sourceTaskId: task.id, ownerAgentId: writer.id,
      recipientUserId: ctx.operator.id, subject: "Private quote", readCapability: "decisions:answer",
      source: { kind: "interaction", id: approval.id }, attempt: { actions: [{ key: "approve", label: "Approve", capability: "decisions:answer" }] },
      message: { sender: { kind: "agent", id: writer.id, role: "Writer", team: null }, body: "Review the quote.", deliveryKey: newId() } });
    const path = `/api/v1/companies/${companyId}/mailbox/conversations/${thread.id}`;
    const detail = await (await ctx.request("GET", path)).json();
    const sent = await ctx.request("POST", path + "/reply", { body: "Use the confidential price.", intent: "feedback", deliveryKey: newId(), expectedAttemptId: detail.currentAttemptId });
    expect(sent.status).toBe(200);
    const result = await sent.json();
    await router().idle();
    expect(await leadTasks("inbox:" + result.messageId)).toHaveLength(0);
    expect((await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, writer.id), eq(agentWakeupRequests.reason, "question_answered"))))).toHaveLength(1);
  });

  it.each([
    { choice: "general", body: "I should only need to approve each finished video once.", taskless: false },
    { choice: "general", ownedByLead: true, body: "Use this review process on future projects.", taskless: false },
    { choice: "general", confidence: 0.3, body: "Use the existing account.", taskless: false },
    { choice: "this-work", body: "Which voice did you use in this video?", taskless: false },
    { choice: "general", body: "Use this review process for every video.", taskless: true },
    { intent: "question", choice: "general", body: "Can we keep the approved concept and review the script next time?", taskless: false },
    { intent: "question", choice: "this-work", body: "Which source supports this estimate?", taskless: false },
    { intent: "feedback", choice: "this-work", body: "Which vendor supplied this estimate? Correct the unit count.", taskless: false },
    { intent: "feedback", choice: "general", confidence: 0.3, body: "Please show the confirmed count in future quotes.", taskless: false },
    { intent: "question", choice: "general", confidence: 0.3, body: "Could we use this estimate going forward?", taskless: false },
    { intent: "question", choice: "general", ownedByLead: true, body: "Can future reports include sources?", taskless: false },
  ])("routes $choice feedback once (taskless: $taskless)", async ({ choice, body, taskless, ownedByLead = false, confidence = 0.95, intent }) => {
    answer(choice, confidence);
    const owner = ownedByLead ? lead : writer;
    const task = taskless ? null : await aTask(owner.id);
    const approval = task && await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, task.id, {
      title: "Approve this cut?", effect: { kind: "complete_task", taskId: task.id },
    }, { kind: "agent", id: owner.id }));
    const thread = await createRequestThread(ctx.db, {
      companyId, teamId, sourceTaskId: task?.id ?? null, ownerAgentId: owner.id, subject: "Review the finished cut",
      readCapability: "decisions:answer", source: approval ? { kind: "interaction", id: approval.id } : { kind: "rule", id: newId() },
      ...(approval ? { attempt: { actions: [{ key: "accept", label: "Approve", capability: "decisions:answer" as const }] } } : {}),
      message: { sender: { kind: "agent", id: owner.id, role: "Writer", team: null }, body: "Ready for review.", deliveryKey: newId() },
    });
    const path = `/api/v1/companies/${companyId}/mailbox/conversations/${thread.id}`;
    const detail = await (await ctx.request("GET", path)).json();
    if (approval) expect(detail.currentAttemptId).toBeTruthy();
    const input = { body, intent, deliveryKey: newId(), expectedAttemptId: detail.currentAttemptId };
    const [sent, raced] = await Promise.all([ctx.request("POST", path + "/reply", input), ctx.request("POST", path + "/reply", input)]);
    expect(sent.status).toBe(200);
    const result = await sent.json();
    expect(await raced.json()).toEqual(result);
    expect(await (await ctx.request("POST", path + "/reply", input)).json()).toEqual(result);
    await router().idle();
    const source = `inbox:${result.messageId}`;
    expect((await decisionsOf(source)).map((d) => d.answer)).toEqual(ownedByLead ? [] : [choice]);
    const opened = await leadTasks(source);
    expect(opened).toHaveLength(!ownedByLead && choice === "general" && (confidence >= 0.8 || intent === "question" || intent === "feedback") ? 1 : 0);
    if (ownedByLead) {
      const [binding] = await ctx.db.select().from(feedbackDecisions).where(eq(feedbackDecisions.sourceId, source));
      expect(binding?.taskId).toBe(task!.id);
    }
    if (opened.length) {
      expect(opened[0]!.description).toContain(body);
      expect(opened[0]!.description).toContain("The conversation owner handles the immediate request.");
    }
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, owner.id), eq(agentWakeupRequests.reason, "question_answered")));
    expect(wakes).toHaveLength(1);
  });
});

describe("a note that D1 sorts as only this piece of work", () => {
  it("with a confidence of 0.80 produces no rule, no task and no card, and the decision row is the record", async () => {
    answer("this-work", 0.8);
    const task = await aTask();
    const before = await ctx.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.companyId, companyId));
    const sourceId = await comment(task.id, "Note one.");
    await router().route({ companyId, sourceId });
    expect(await personRules()).toEqual([]);
    expect(await hits()).toEqual([]);
    expect(await ctx.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.companyId, companyId))).toEqual(before);
    expect(await cards()).toEqual([]);
    expect(await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, lead.id))).toEqual([]);
    expect((await decisionsOf(sourceId)).map((row) => [row.decision, row.answer, row.confidence, row.threshold, row.outcome])).toEqual([["d1", "this-work", 0.8, 0.8, "decided"]]);
  });

  it("with a confidence under 0.80 opens the task for the team lead", async () => {
    answer("this-work", 0.79);
    const task = await aTask();
    const sourceId = await comment(task.id, "Note two.");
    await router().route({ companyId, sourceId });
    const opened = await leadTasks(sourceId);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ assigneeKind: "agent", assigneeId: lead.id });
    expect(opened[0]!.description).toContain("- Answer of the sorting model: The note is only about this piece of work.");
    expect(opened[0]!.description).toContain("- Confidence of the answer: 0.79");
    expect((await decisionsOf(sourceId)).map((row) => row.outcome)).toEqual(["asked"]);
    expect(await personRules()).toEqual([]);
    expect(await cards()).toEqual([]);
  });
});

describe("a note that D1 sorts as how the team works", () => {
  it("opens the task for the team lead, with the words of the boss, the answer, the confidence and a wake", async () => {
    answer("general", 0.95);
    const task = await aTask();
    const sourceId = await comment(task.id, "Note three.");
    await router().route({ companyId, sourceId });
    const opened = await leadTasks();
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ assigneeKind: "agent", assigneeId: lead.id, noteSourceId: sourceId, businessFunctionId: functionId, title: "Decide what this note changes: Note three." });
    expectFactLines(opened[0]!.description, "changing-how-the-team-works");
    expect(opened[0]!.description.split("\n")).toEqual([
      "- From: " + ctx.operator.displayName,
      `- Written on: ${task.identifier} (A task)`,
      "- Note of the boss: Note three.",
      "- Answer of the sorting model: The note says how the team works in general.",
      "- Confidence of the answer: 0.95",
      "- Skill: changing-how-the-team-works",
    ]);
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, lead.id), eq(agentWakeupRequests.reason, "setup_change")));
    expect(wakes).toHaveLength(1);
    expect(await personRules()).toEqual([]);
    expect(await hits()).toEqual([]);
    expect(await cards()).toEqual([]);
  });

  it("opens the task with a confidence under 0.80 too", async () => {
    answer("general", 0.3);
    const task = await aTask();
    const sourceId = await comment(task.id, "Note four.");
    await router().route({ companyId, sourceId });
    const opened = await leadTasks(sourceId);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.description).toContain("- Confidence of the answer: 0.30");
    expect(await personRules()).toEqual([]);
  });
});

describe("a note that D1 gives no answer to", () => {
  const noAnswer = "- Answer of the sorting model: The model gave no answer.";

  it("goes to the team lead when no backend can decide, and the decision row says unreachable", async () => {
    // The fake mode holds no answer and runs no harness.
    const task = await aTask();
    const sourceId = await comment(task.id, "Note five.");
    await router().route({ companyId, sourceId });
    const opened = await leadTasks(sourceId);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.description).toContain(noAnswer);
    expect(opened[0]!.description).not.toContain("Confidence of the answer");
    expect((await decisionsOf(sourceId)).map((row) => [row.decision, row.outcome])).toEqual([["d1", "unreachable"]]);
    expect(await personRules()).toEqual([]);
    expect(await cards()).toEqual([]);
  });

  it("goes to the team lead when the model cannot be reached", async () => {
    // The real mode, with a model that refuses the connection and no harness.
    const decide = createDecideService({ db: ctx.db, log: silentLog, config: { decideUrl: "http://127.0.0.1:9", decideApiKey: "test-key", decideMode: "real", decideThresholdsFile: undefined } });
    const task = await aTask();
    const sourceId = await comment(task.id, "Note six.");
    await routerWith({ decide }).route({ companyId, sourceId });
    expect((await leadTasks(sourceId)).map((row) => row.description.includes(noAnswer))).toEqual([true]);
    expect((await decisionsOf(sourceId)).map((row) => row.outcome)).toEqual(["unreachable"]);
  });

  it("goes to the team lead when the harness is unsure, and stays on its task when the harness decides this-work at 0.80", async () => {
    // The real mode with no decision model. Only the harness answers. No CLI starts.
    let reply: HarnessAsk = { backend: "codex_local", answer: { unsure: true } };
    const harness: HarnessDecider = { ask: async () => reply };
    const decide = createDecideService({ db: ctx.db, log: silentLog, config: { decideUrl: HOSTED_DECIDE_URL, decideApiKey: undefined, decideMode: "real", decideThresholdsFile: undefined }, harness });
    const local = routerWith({ decide });
    const task = await aTask();
    const unsure = await comment(task.id, "Note seven.");
    await local.route({ companyId, sourceId: unsure });
    expect((await leadTasks(unsure)).map((row) => row.description.includes(noAnswer))).toEqual([true]);
    expect((await decisionsOf(unsure))[0]).toMatchObject({ outcome: "asked", answer: null, backend: "codex_local" });

    reply = { backend: "codex_local", answer: { answer: "this-work", confidence: 0.7 } };
    const low = await comment(task.id, "Note eight.");
    await local.route({ companyId, sourceId: low });
    expect(await leadTasks(low)).toHaveLength(1);
    expect((await decisionsOf(low))[0]).toMatchObject({ outcome: "asked", answer: "this-work", threshold: 0.8, backend: "codex_local" });

    reply = { backend: "codex_local", answer: { answer: "this-work", confidence: 0.8 } };
    const sure = await comment(task.id, "Note nine.");
    await local.route({ companyId, sourceId: sure });
    expect(await leadTasks(sure)).toEqual([]);
    expect((await decisionsOf(sure))[0]).toMatchObject({ outcome: "decided", answer: "this-work", backend: "codex_local" });
  });

  it("goes to the team lead when the call of D1 fails", async () => {
    const { warnings, log } = recordingLog();
    const decide: Pick<DecideService, "decide"> = {
      decide: async () => {
        throw new Error("The context is gone.");
      },
    };
    const task = await aTask();
    const sourceId = await comment(task.id, "Note ten.");
    await routerWith({ decide, log }).route({ companyId, sourceId });
    expect((await leadTasks(sourceId)).map((row) => row.description.includes(noAnswer))).toEqual([true]);
    expect(warnings.map((line) => line.msg)).toEqual(["a note of the person was not sorted"]);
  });

  it("logs a warning and opens no task when the note cannot be read", async () => {
    const { warnings, log } = recordingLog();
    answer("general");
    const task = await aTask();
    const sourceId = await comment(task.id, "Note eleven.");
    const readNote = async () => {
      throw new Error("The note is gone.");
    };
    await routerWith({ log, readNote }).route({ companyId, sourceId });
    expect(await leadTasks()).toEqual([]);
    expect(await decisionsOf(sourceId)).toEqual([]);
    expect(warnings).toEqual([{ msg: "a note of the person was not routed", meta: { companyId, sourceId, error: "The note is gone." } }]);
  });
});

describe("the task for the team lead", () => {
  it("shows the version of the work product and the marked passage of a send-back note, between the note and the answer", async () => {
    answer("general", 0.95);
    const task = await aTask();
    const withVersion = (marked: string | null) => async (source: { companyId: string; sourceId: string }) => {
      const note = await ctx.services.personNotes.readNote(source);
      return note && { ...note, version: { workProductTitle: "Piece one", revisionNumber: 3, marked } };
    };
    const marked = await comment(task.id, "Note twenty.");
    await routerWith({ readNote: withVersion("Line one.\nLine two.") }).route({ companyId, sourceId: marked });
    const [first] = await leadTasks(marked);
    expectFactLines(first!.description, "changing-how-the-team-works");
    expect(first!.description.split("\n")).toEqual([
      "- From: " + ctx.operator.displayName,
      `- Written on: ${task.identifier} (A task)`,
      "- Note of the boss: Note twenty.",
      "- Version of the work product: Piece one, version 3",
      "- Passage that the boss marked:",
      "  > Line one.",
      "  > Line two.",
      "- Answer of the sorting model: The note says how the team works in general.",
      "- Confidence of the answer: 0.95",
      "- Skill: changing-how-the-team-works",
    ]);

    const unmarked = await comment(task.id, "Note twenty-one.");
    await routerWith({ readNote: withVersion(null) }).route({ companyId, sourceId: unmarked });
    const [second] = await leadTasks(unmarked);
    expect(second!.description).toContain("- Version of the work product: Piece one, version 3");
    expect(second!.description).not.toContain("Passage that the boss marked");
  });

  it("is not opened when the function has no team lead, and the router logs a warning", async () => {
    const { warnings, log } = recordingLog();
    await ctx.db.update(teams).set({ leadAgentId: null }).where(eq(teams.id, teamId));
    answer("general");
    const task = await aTask();
    const sourceId = await comment(task.id, "Note twelve.");
    await routerWith({ log }).route({ companyId, sourceId });
    expect(await leadTasks()).toEqual([]);
    expect(await personRules()).toEqual([]);
    expect(await cards()).toEqual([]);
    expect(warnings).toEqual([{ msg: "a note of the person has no team lead to go to", meta: { companyId, sourceId, businessFunctionId: functionId } }]);
  });

  it("is opened 1 time for a note that is routed 2 times, one after the other", async () => {
    answer("general");
    const task = await aTask();
    const sourceId = await comment(task.id, "Note thirteen.");
    await router().route({ companyId, sourceId });
    await router().route({ companyId, sourceId });
    expect(await leadTasks()).toHaveLength(1);
    expect(await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, lead.id), eq(agentWakeupRequests.reason, "setup_change")))).toHaveLength(1);
  });

  it("is opened 1 time for each of 2 notes on one task, when each note is routed 2 times at the same moment", async () => {
    answer("general");
    const task = await aTask();
    const sources = [await comment(task.id, "Note fourteen."), await comment(task.id, "Note fifteen.")];
    await Promise.all([...sources, ...sources].map((sourceId) => router().route({ companyId, sourceId })));
    expect((await leadTasks()).map((row) => row.noteSourceId).sort()).toEqual([...sources].sort());
  });
});

describe("the brief of a task that the boss opens", () => {
  /** A task that the person wrote, with no trigger, so the test routes its brief. Answers the source of the brief. */
  async function aBrief(title: string): Promise<string> {
    const input = TaskCreate.parse({ title, assignee: { kind: "agent", id: writer.id }, businessFunctionId: functionId });
    const task = await ctx.db.transaction((tx) => ctx.services.tasks.createWithin(tx, companyId, input, { kind: "user", id: ctx.operator.id }, { silentAssign: true, fromPerson: true }));
    return `brief:${task.id}`;
  }
  const nothingMore = async () => {
    expect(await leadTasks()).toEqual([]);
    expect(await personRules()).toEqual([]);
    expect(await cards()).toEqual([]);
  };

  it("goes to the team lead when D1 sorts it as how the team works with a confidence of 0.80", async () => {
    answer("general", 0.8);
    const sourceId = await aBrief("Brief one.");
    await router().route({ companyId, sourceId });
    const opened = await leadTasks(sourceId);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ assigneeKind: "agent", assigneeId: lead.id });
    expect(opened[0]!.description).toContain("- Note of the boss: Brief one.");
    expect(opened[0]!.description).toContain("- Confidence of the answer: 0.80");
    expect(await personRules()).toEqual([]);
  });

  it("does nothing more when D1 sorts it as how the team works with a confidence under 0.80", async () => {
    answer("general", 0.79);
    const sourceId = await aBrief("Brief two.");
    await router().route({ companyId, sourceId });
    await nothingMore();
    expect((await decisionsOf(sourceId)).map((row) => [row.answer, row.outcome])).toEqual([["general", "asked"]]);
  });

  it("does nothing more when D1 sorts it as only this piece of work, with a high or a low confidence", async () => {
    answer("this-work", 0.95);
    const sure = await aBrief("Brief three.");
    await router().route({ companyId, sourceId: sure });
    answer("this-work", 0.3);
    const unsure = await aBrief("Brief four.");
    await router().route({ companyId, sourceId: unsure });
    await nothingMore();
    expect((await decisionsOf(sure)).map((row) => row.outcome)).toEqual(["decided"]);
    expect((await decisionsOf(unsure)).map((row) => row.outcome)).toEqual(["asked"]);
  });

  it("does nothing more when no backend can decide", async () => {
    const sourceId = await aBrief("Brief five.");
    await router().route({ companyId, sourceId });
    await nothingMore();
    expect((await decisionsOf(sourceId)).map((row) => row.outcome)).toEqual(["unreachable"]);
  });

  it("does nothing more when the model cannot be reached", async () => {
    const decide = createDecideService({ db: ctx.db, log: silentLog, config: { decideUrl: "http://127.0.0.1:9", decideApiKey: "test-key", decideMode: "real", decideThresholdsFile: undefined } });
    const sourceId = await aBrief("Brief six.");
    await routerWith({ decide }).route({ companyId, sourceId });
    await nothingMore();
    expect((await decisionsOf(sourceId)).map((row) => row.outcome)).toEqual(["unreachable"]);
  });

  it("does nothing more when the harness gives no answer, or the call of D1 fails", async () => {
    const harness: HarnessDecider = { ask: async (): Promise<HarnessAsk> => ({ backend: "codex_local", answer: { unsure: true } }) };
    const unsure = createDecideService({ db: ctx.db, log: silentLog, config: { decideUrl: HOSTED_DECIDE_URL, decideApiKey: undefined, decideMode: "real", decideThresholdsFile: undefined }, harness });
    await routerWith({ decide: unsure }).route({ companyId, sourceId: await aBrief("Brief seven.") });
    const failing: Pick<DecideService, "decide"> = {
      decide: async () => {
        throw new Error("The context is gone.");
      },
    };
    await routerWith({ decide: failing }).route({ companyId, sourceId: await aBrief("Brief eight.") });
    await nothingMore();
  });

  it("goes through route when the boss opens the task", async () => {
    answer("general");
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks`, { title: "Brief nine.", businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id } });
    expect(res.status).toBe(201);
    const sourceId = `brief:${((await res.json()) as { id: string }).id}`;
    await router().idle();
    expect(await leadTasks(sourceId)).toHaveLength(1);
  });
});

describe("the places where the boss writes", () => {
  it("the note of a review verdict goes through route", async () => {
    answer("this-work");
    const task = await aTask();
    const request = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, task.id, { title: "Look at it", detail: "It is ready." }, { kind: "agent", id: writer.id }));
    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/accept`, { note: "Note sixteen." });
    expect(accepted.status).toBe(200);
    const sourceId = `verdict:${task.id}:r1`;
    expect((await until(() => decisionsOf(sourceId), (list) => list.length > 0)).map((row) => [row.decision, row.answer])).toEqual([["d1", "this-work"]]);
    await router().idle();
    expect(await leadTasks()).toEqual([]);
    expect(await personRules()).toEqual([]);
  });

  it("a change that the boss asks on a request of the team lead stays with the lead: the router sorts nothing and opens no task", async () => {
    answer("general");
    const task = await aTask(lead.id);
    const request = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, task.id, { title: "Look at it", detail: "It is ready." }, { kind: "agent", id: lead.id }));
    const sentBack = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/request-change`, { note: "Note twenty-two." });
    expect(sentBack.status).toBe(200);
    const sourceId = `verdict:${task.id}:r1`;
    await router().route({ companyId, sourceId });
    await router().idle();
    expect(await decisionsOf(sourceId)).toEqual([]);
    expect(await leadTasks()).toEqual([]);
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.agentId, lead.id), eq(agentWakeupRequests.taskId, task.id)));
    expect(wakes.map((wake) => (wake.payload as { sentBack?: { note?: string } }).sentBack?.note)).toEqual(["Note twenty-two."]);
  });

  it("a change that the boss asks on a request of another agent goes to the team lead when D1 sorts it as how the team works", async () => {
    answer("general");
    const task = await aTask();
    const request = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, task.id, { title: "Look at it", detail: "It is ready." }, { kind: "agent", id: writer.id }));
    const sentBack = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/request-change`, { note: "Note twenty-three." });
    expect(sentBack.status).toBe(200);
    const sourceId = `verdict:${task.id}:r1`;
    expect(await until(() => leadTasks(sourceId), (list) => list.length > 0)).toHaveLength(1);
  });

  it("a yes with a note on a request of the team lead goes through route, because no wake gives the lead the note as a change to make", async () => {
    answer("general");
    const task = await aTask(lead.id);
    const request = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, task.id, { title: "Look at it", detail: "It is ready." }, { kind: "agent", id: lead.id }));
    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/accept`, { note: "Note twenty-four." });
    expect(accepted.status).toBe(200);
    expect(await until(() => leadTasks(`verdict:${task.id}:r1`), (list) => list.length > 0)).toHaveLength(1);
  });

  const question = (allowOther: boolean) =>
    InteractionCreate.parse({ kind: "questions", title: "Which one?", payload: { questions: [{ id: "q", prompt: "Which one?", selectionMode: "single", required: true, allowOther, options: [{ id: "a", label: "One" }, { id: "b", label: "Two" }] }] } });

  it.each([
    ["the team lead", () => lead.id],
    ["another agent", () => writer.id],
  ])("an answer in typed words to a question that %s asked goes to the agent that has the task: the router sorts nothing and opens no task", async (_who, asker) => {
    answer("this-work", 0.7);
    const task = await aTask(asker());
    const asked = await ctx.services.interactions.ask(companyId, asker(), task.id, null, question(true));
    await ctx.services.interactions.respond(companyId, asked.id, { answers: [{ questionId: "q", optionIds: [], otherText: "Note twenty-five." }] }, { kind: "user", id: ctx.operator.id });
    await router().route({ companyId, sourceId: `answer:${asked.id}` });
    await router().idle();
    expect(await decisionsOf(`answer:${asked.id}`)).toEqual([]);
    expect(await leadTasks()).toEqual([]);
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.taskId, task.id)));
    expect(wakes.map((wake) => [wake.agentId, wake.reason])).toEqual([[asker(), "question_answered"]]);
  });

  it("an answer in typed words to a question that the team lead asked on the task of another agent opens no task for the lead", async () => {
    answer("this-work", 0.68);
    const task = await aTask();
    const asked = await ctx.services.interactions.ask(companyId, lead.id, task.id, null, question(true));
    await ctx.services.interactions.respond(companyId, asked.id, { answers: [{ questionId: "q", optionIds: [], otherText: "Note twenty-six." }] }, { kind: "user", id: ctx.operator.id });
    await router().route({ companyId, sourceId: `answer:${asked.id}` });
    await router().idle();
    expect(await decisionsOf(`answer:${asked.id}`)).toEqual([]);
    expect(await leadTasks()).toEqual([]);
  });

  it("a comment of the boss on a task of the team lead wakes the lead on that task: the router sorts nothing and opens no task", async () => {
    answer("general");
    const task = await aTask(lead.id);
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Note twenty-seven." });
    expect(res.status).toBe(201);
    const sourceId = `comment:${((await res.json()) as { id: string }).id}`;
    await router().route({ companyId, sourceId });
    await router().idle();
    expect(await decisionsOf(sourceId)).toEqual([]);
    expect(await leadTasks()).toEqual([]);
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.agentId, lead.id)));
    expect(wakes.map((wake) => [wake.taskId, wake.reason, (wake.payload as { commentIds?: string[] }).commentIds])).toEqual([[task.id, "commented", [sourceId.slice("comment:".length)]]]);
  });

  it("a comment of the boss on a task of another agent goes through route", async () => {
    answer("general");
    const task = await aTask();
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Note twenty-eight." });
    expect(res.status).toBe(201);
    const sourceId = `comment:${((await res.json()) as { id: string }).id}`;
    expect(await until(() => leadTasks(sourceId), (list) => list.length > 0)).toHaveLength(1);
  });

  it("an answer with no words of the boss is no note: the router sorts nothing and opens nothing", async () => {
    answer("general");
    const task = await aTask();
    const input = InteractionCreate.parse({ kind: "questions", title: "Which one?", payload: { questions: [{ id: "q", prompt: "Which one?", selectionMode: "single", required: true, allowOther: false, options: [{ id: "a", label: "One" }, { id: "b", label: "Two" }] }] } });
    const asked = await ctx.services.interactions.ask(companyId, writer.id, task.id, null, input);
    await ctx.services.interactions.respond(companyId, asked.id, { answers: [{ questionId: "q", optionIds: ["a"] }] }, { kind: "user", id: ctx.operator.id });
    await router().idle();
    expect(await decisionsOf(`answer:${asked.id}`)).toEqual([]);
    expect(await leadTasks()).toEqual([]);
  });
});

describe("a note that sends back the work of a stage", () => {
  const skillMd = (line: string) => `---\nname: writing-pieces\ndescription: How the team writes a piece.\n---\n\n# Writing a piece\n\n## How this team does it\n\n${line}\n`;
  /** A piece in the stage Draft, whose skill is writing-pieces of the team. Answers the task of the stage. */
  async function aDraft(ownerId: string) {
    const stages = await stagesForType(ctx, companyId, pieceTypeId, [{ key: "draft", name: "Draft", ownerAgentId: ownerId }, { key: "published", name: "Published" }]);
    const skill = await ctx.services.skills.create(companyId, { files: [{ path: "SKILL.md", body: skillMd("Open with the question.") }] }, { kind: "user", id: ctx.operator.id }, { teamId });
    await ctx.db.update(pipelineStages).set({ skillId: skill.id }).where(eq(pipelineStages.id, stages.get("draft")!));
    const { task } = await aWorkProduct(ctx, companyId, { functionId, typeId: pieceTypeId, title: "Piece one" });
    return task!;
  }
  async function sendBack(task: { id: string }, agentId: string, note: string) {
    const request = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, task.id, { title: "Look at it", detail: "It is ready." }, { kind: "agent", id: agentId }));
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/request-change`, { note });
    expect(res.status, await res.clone().text()).toBe(200);
    return `verdict:${task.id}:r1`;
  }

  it("goes to the team lead with the stage and its skill when D1 sorts it as only this piece of work", async () => {
    answer("this-work", 0.95);
    const task = await aDraft(writer.id);
    const sourceId = await sendBack(task, writer.id, "Note thirty.");
    const opened = await until(() => leadTasks(sourceId), (list) => list.length > 0);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ assigneeKind: "agent", assigneeId: lead.id });
    expectFactLines(opened[0]!.description, "changing-how-the-team-works");
    expect(opened[0]!.description).toContain("- Note of the boss: Note thirty.");
    expect(opened[0]!.description).toContain("- Stage of this work: Draft");
    expect(opened[0]!.description).toContain("- Skill of that stage: writing-pieces, version 1");
    await router().idle();
    expect((await decisionsOf(sourceId)).map((row) => row.answer)).toEqual(["this-work"]);
  });

  it("of the lead's own work still opens a task for the lead about the skill of the stage", async () => {
    answer("this-work", 0.95);
    const task = await aDraft(lead.id);
    const sourceId = await sendBack(task, lead.id, "Note thirty-one.");
    const opened = await until(() => leadTasks(sourceId), (list) => list.length > 0);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.id).not.toBe(task.id);
    expect(opened[0]!.description).toContain("- Stage of this work: Draft");
    // The lead is still woken on its own task with the note, to make the change.
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, lead.id), eq(agentWakeupRequests.taskId, task.id)));
    expect(wakes.map((wake) => (wake.payload as { sentBack?: { note?: string } }).sentBack?.note)).toContain("Note thirty-one.");
  });

  it("blocks the fix until the lead closes its task, then wakes the fix with the note, and the fix reads the skill as the lead left it", async () => {
    answer("this-work", 0.95);
    const task = await aDraft(writer.id);
    const sourceId = await sendBack(task, writer.id, "Note thirty-two.");
    // The decision opened the lead's task and the block on its own transaction, before the router sorted the note.
    const [leadTask] = await leadTasks(sourceId);
    expect(leadTask).toBeDefined();
    expect(leadTask!.description).toContain(`- Fix that waits for this task: ${task.identifier} (${task.title})`);
    const blocks = await ctx.db.select().from(taskRelations).where(and(eq(taskRelations.companyId, companyId), eq(taskRelations.kind, "blocks")));
    expect(blocks.map((row) => [row.taskId, row.relatedTaskId])).toEqual([[leadTask!.id, task.id]]);
    await router().idle();
    expect(await leadTasks(sourceId)).toHaveLength(1);

    // The scheduler refuses the fix while the lead's task is open.
    const writerRuns = () => ctx.fakeAdapter.calls.filter((call) => call.prompt.includes("Note thirty-two.") && call.prompt.includes("## The boss asked for a change"));
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    expect(writerRuns()).toEqual([]);
    expect((await ctx.db.select().from(tasks).where(eq(tasks.id, task.id)))[0]!.status).toBe("blocked");

    // The lead changes the stage skill with its key, then closes its task.
    const run = await startRun(ctx, companyId, lead.id, leadTask!.id);
    const written = await ctx.request("POST", "/api/v1/agents/me/skills", { slug: "writing-pieces", files: [{ path: "SKILL.md", body: skillMd("End on the answer to the question.") }], reason: "The boss sent a piece back for its ending." }, boundAgent(lead.apiKey.token, run.id));
    expect(written.status, await written.clone().text()).toBe(201);
    const closed = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${leadTask!.id}`, { status: "done", resolution: "The skill of Draft says how a piece ends." }, boundAgent(lead.apiKey.token, run.id));
    expect(closed.status, await closed.clone().text()).toBe(200);

    const cleared = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, writer.id), eq(agentWakeupRequests.taskId, task.id), eq(agentWakeupRequests.reason, "dependency_cleared")));
    expect(cleared).toHaveLength(1);
    expect(cleared[0]!.payload).toMatchObject({ blockerTaskId: leadTask!.id, sentBack: { note: "Note thirty-two." } });
    // The run of the fix reads the stage skill at the version the lead wrote.
    const read = vi.spyOn(ctx.services.skills, "forAgent");
    try {
      await ctx.runtime.tick();
      await ctx.runtime.drain();
      const [fix] = writerRuns();
      expect(fix).toBeDefined();
      const ofWriter = read.mock.calls.map((call, i) => ({ call, result: read.mock.results[i]!.value as Promise<Array<{ slug: string; body: string }>> })).filter(({ call }) => call[1] === writer.id);
      expect(ofWriter).toHaveLength(1);
      const stageSkill = (await ofWriter[0]!.result).find((skill) => skill.slug === "writing-pieces");
      expect(stageSkill?.body).toContain("End on the answer to the question.");
      expect(stageSkill?.body).not.toContain("Open with the question.");
    } finally {
      read.mockRestore();
    }
  });

  const blocksOn = async (taskId: string) => (await ctx.db.select().from(taskRelations).where(and(eq(taskRelations.companyId, companyId), eq(taskRelations.kind, "blocks"), eq(taskRelations.relatedTaskId, taskId)))).map((row) => row.taskId);
  const clearedWakes = (agentId: string, taskId: string) => ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, agentId), eq(agentWakeupRequests.taskId, taskId), eq(agentWakeupRequests.reason, "dependency_cleared")));
  const tick = async () => {
    await ctx.runtime.tick();
    await ctx.runtime.drain();
  };

  it("a held send-out sent back blocks the task that the move opened in the earlier stage", async () => {
    answer("this-work", 0.95);
    const stages = await stagesForType(ctx, companyId, pieceTypeId, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "review", name: "Review", ownerAgentId: lead.id }, { key: "published", name: "Published" }]);
    await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Hold every piece before it goes out.", act: "send_out_deliverable" }, { kind: "user", id: ctx.operator.id });
    const { workProduct, task } = await aWorkProduct(ctx, companyId, { functionId, typeId: pieceTypeId, title: "Piece one" });
    await writeTestDeliverable(ctx, companyId, workProduct.id);
    await aWrittenTask(ctx, companyId, workProduct.id, "review");
    const done = async (agent: { id: string; apiKey: { token: string } }, taskId: string) => {
      const run = await startRun(ctx, companyId, agent.id, taskId);
      const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${taskId}`, { status: "done", resolution: "Done." }, boundAgent(agent.apiKey.token, run.id));
      await finishRun(ctx, run.id);
      return res;
    };
    expect((await done(writer, task!.id)).status).toBe(200);
    const [review] = await ctx.db.select().from(tasks).where(and(eq(tasks.workProductId, workProduct.id), eq(tasks.workProductStageId, stages.get("review")!), eq(tasks.status, "todo")));
    const held = await done(lead, review!.id);
    expect(held.status).toBe(409);
    const requestId = String((await held.json()).error.details.requestId);
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${requestId}/request-change`, { note: "Note thirty-three." });
    expect(res.status, await res.clone().text()).toBe(200);
    const [rework] = (await ctx.db.select().from(tasks).where(and(eq(tasks.workProductId, workProduct.id), eq(tasks.workProductStageId, stages.get("draft")!)))).filter((row) => row.status !== "done" && row.status !== "cancelled");
    expect(rework).toBeDefined();
    const [leadTask] = await leadTasks(`verdict:${review!.id}:r1`);
    expect(leadTask!.description).toContain("- Stage of this work: Draft");
    expect(await blocksOn(rework!.id)).toEqual([leadTask!.id]);
    expect(await blocksOn(review!.id)).toEqual([]);
  });

  it("a cancelled lead task releases the fix with the note", async () => {
    answer("this-work", 0.95);
    const task = await aDraft(writer.id);
    const sourceId = await sendBack(task, writer.id, "Note thirty-four.");
    const [leadTask] = await leadTasks(sourceId);
    await tick();
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${leadTask!.id}`, { status: "cancelled" })).status).toBe(200);
    const cleared = await clearedWakes(writer.id, task.id);
    expect(cleared).toHaveLength(1);
    expect(cleared[0]!.payload).toMatchObject({ sentBack: { note: "Note thirty-four." } });
  });

  it("a block removed by hand releases the fix with the note", async () => {
    answer("this-work", 0.95);
    const task = await aDraft(writer.id);
    await sendBack(task, writer.id, "Note thirty-five.");
    await tick();
    const [relation] = await ctx.db.select().from(taskRelations).where(and(eq(taskRelations.companyId, companyId), eq(taskRelations.relatedTaskId, task.id)));
    expect((await ctx.request("DELETE", `/api/v1/companies/${companyId}/relations/${relation!.id}`)).status).toBeLessThan(300);
    const cleared = await clearedWakes(writer.id, task.id);
    expect(cleared).toHaveLength(1);
    expect(cleared[0]!.payload).toMatchObject({ sentBack: { note: "Note thirty-five." } });
  });

  it("with no lead, opens no task and the fix starts at once", async () => {
    answer("this-work", 0.95);
    await ctx.db.update(teams).set({ leadAgentId: null }).where(eq(teams.id, teamId));
    const task = await aDraft(writer.id);
    await sendBack(task, writer.id, "Note thirty-six.");
    await router().idle();
    expect(await leadTasks()).toEqual([]);
    expect(await blocksOn(task.id)).toEqual([]);
    await tick();
    expect(ctx.fakeAdapter.calls.some((call) => call.env.FLYWHEEL_TASK_ID === task.id && call.prompt.includes("Note thirty-six."))).toBe(true);
  });

  it.each([["paused"], ["retired"]])("with a %s lead, the lead's task opens and the fix starts at once", async (status) => {
    answer("this-work", 0.95);
    const task = await aDraft(writer.id);
    await ctx.db.update(agents).set({ status: status as "paused" | "retired" }).where(eq(agents.id, lead.id));
    const sourceId = await sendBack(task, writer.id, "Note thirty-seven.");
    expect(await leadTasks(sourceId)).toHaveLength(1);
    expect(await blocksOn(task.id)).toEqual([]);
    await tick();
    expect(ctx.fakeAdapter.calls.some((call) => call.env.FLYWHEEL_TASK_ID === task.id && call.prompt.includes("Note thirty-seven."))).toBe(true);
  });

  it("two send-backs of one piece open 2 lead tasks, the fix waits for both, and is woken once", async () => {
    answer("this-work", 0.95);
    const task = await aDraft(writer.id);
    const first = await sendBack(task, writer.id, "Note thirty-eight.");
    await tick();
    const again = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, task.id, { title: "Look again", detail: "It is ready." }, { kind: "agent", id: writer.id }));
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${again.id}/request-change`, { note: "Note thirty-nine." })).status).toBe(200);
    const second = `verdict:${task.id}:r2`;
    const [one] = await leadTasks(first);
    const [two] = await leadTasks(second);
    expect(new Set(await blocksOn(task.id))).toEqual(new Set([one!.id, two!.id]));
    await tick();
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${one!.id}`, { status: "done", resolution: "Changed the skill." })).status).toBe(200);
    expect(await clearedWakes(writer.id, task.id)).toEqual([]);
    await tick();
    expect(ctx.fakeAdapter.calls.some((call) => call.env.FLYWHEEL_TASK_ID === task.id)).toBe(false);
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${two!.id}`, { status: "done", resolution: "Changed the skill." })).status).toBe(200);
    const cleared = await clearedWakes(writer.id, task.id);
    expect(cleared).toHaveLength(1);
    expect(cleared[0]!.payload).toMatchObject({ sentBack: { note: "Note thirty-nine." } });
  });
});

it("binds distinct direct feedback to the same lead task and deduplicates retries", async () => {
  const { feedbackDecisions } = await import("@hindsightai/db");
  const task = await aTask(lead.id);
  const first = await comment(task.id, "Send the final text.");
  const second = await comment(task.id, "Include the source.");
  for (const sourceId of [first, second, first]) await router().route({ companyId, sourceId });
  const bound = await ctx.db.select().from(feedbackDecisions).where(eq(feedbackDecisions.taskId, task.id));
  expect(bound.map(row => row.sourceId).sort()).toEqual([first, second].sort());
});

it("routes a specialist conversation once and leaves the immediate reply with its owner", async () => {
  answer("general");
  const intro = { subject: "Stock policy", body: "Reconcile returns before every stock count.", agentId: writer.id, deliveryKey: newId() };
  const { id } = await ctx.services.mail.compose(companyId, ctx.operator.id, intro);
  await ctx.services.mail.compose(companyId, ctx.operator.id, intro);
  await router().idle();
  const sourceId = "comment:" + intro.deliveryKey;
  const followup = { deliveryKey: newId(), body: "Check all stock counts against shipment receipts." };
  await ctx.services.mail.reply(companyId, ctx.operator.id, id, followup);
  await ctx.services.mail.reply(companyId, ctx.operator.id, id, followup);
  await router().idle();
  expect(await leadTasks("comment:" + followup.deliveryKey)).toHaveLength(1);
  const opened = await leadTasks(sourceId);
  expect(opened).toHaveLength(1);
  expect(opened[0]!.assigneeId).toBe(lead.id);
  expect(opened[0]!.description).toContain("The conversation owner handles the immediate request.");
  expect(await ctx.db.select().from(feedbackDecisions).where(eq(feedbackDecisions.sourceId, sourceId))).toHaveLength(1);
});
