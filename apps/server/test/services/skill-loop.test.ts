import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { agentWakeupRequests, companies, decisions, lessonInputs, lessonSets, newId, taskComments, taskInteractions, tasks, teams, workProductActivity, workProducts } from "@hindsight-os/db";
import type { ReflectInput } from "@hindsight-os/hindsight-client";
import { SYSTEM_ACTOR, TaskCreate, type Task } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";
import { createDecideService, HOSTED_DECIDE_URL, type ModelAnswer } from "../../src/services/decide";
import type { HarnessDecider } from "../../src/services/decide-harness";
import type { LessonTarget } from "../../src/services/lessons";
import { PLAN_TASK_TITLE } from "../../src/services/setup";
import { createSkillLoop, KEEP_OLD, MAX_LESSONS, MAX_REFRESHES_PER_RUN, planSet, USE_NEW, WEEK_MS } from "../../src/services/skill-loop";

vi.setConfig({ testTimeout: 15_000 });

/**
 * Plan Part D: the skill loop. Hindsight and the decision model run in their fake modes. The thresholds of D1, D3 and
 * D4 here are open, so a fake answer above them is decided. The lessons and the inputs are placeholders that name no work.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
let functionId: string;
let typeId: string;
let writer: { id: string };
let lead: { id: string };
let reviewer: { id: string };
let skillId: string;
let skill: LessonTarget;

const dir = mkdtempSync(join(tmpdir(), "hos-skill-loop-"));
const OPEN = join(dir, "open.json");
writeFileSync(
  OPEN,
  JSON.stringify({
    decisions: {
      d1: { threshold: 0.8 },
      d3: { threshold: 0.8 },
      d4: { threshold: 0.8 },
    },
  }),
);

beforeAll(async () => {
  ctx = await createTestContext({ decideThresholdsFile: OPEN }, { runtime: "manual", databaseSuffix: "skillloop" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  ctx.services.decide.fake.clear();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string) =>
    (await hireAgent(ctx, companyId, {
      name,
      title: name,
      harness: { kind: "fake", config: {} },
    })) as { id: string };
  writer = await hire("Writer");
  lead = await hire("Lead");
  reviewer = await hire("Reviewer");
  teamId = (
    await createTeam(ctx, companyId, {
      name: "Team One",
      slug: "team-one",
      agentIds: [writer.id, lead.id, reviewer.id],
    })
  ).id;
  await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
  const made = await createBusinessFunction(ctx, companyId, {
    teamId,
    name: "Work",
    slug: "work",
    deliverableTypes: [{ key: "piece", label: "Piece", isDeliverable: true }],
  });
  functionId = made.id;
  typeId = made.deliverableTypes[0]!.id;
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/skills`, {
    files: [
      {
        path: "SKILL.md",
        body: "---\nname: doing-a\ndescription: The skill doing-a.\n---\n\n# Body\n",
      },
    ],
  });
  skillId = ((await res.json()) as { id: string }).id;
  skill = { skillId };
  await turnOn(true);
});
afterAll(() => ctx.close());

const loop = () => ctx.services.skillLoop;
async function turnOn(on: boolean) {
  const [row] = await ctx.db.select().from(companies).where(eq(companies.id, companyId));
  await ctx.db
    .update(companies)
    .set({ settings: { ...row!.settings, lessonRefresh: on } })
    .where(eq(companies.id, companyId));
}
const aTask = (
  over: {
    title?: string;
    assignee?: string;
    parent?: string | null;
    system?: boolean;
  } = {},
) =>
  ctx.db.transaction(async (tx) => {
    const task = await ctx.services.tasks.createWithin(
      tx,
      companyId,
      TaskCreate.parse({
        title: over.title ?? "A task",
        assignee: { kind: "agent", id: over.assignee ?? writer.id },
        status: "in_progress",
        businessFunctionId: functionId,
      }),
      null,
      {
        silentAssign: true,
        ...(over.system ? { createdBy: SYSTEM_ACTOR } : {}),
      },
    );
    await tx.update(tasks).set({ skillId }).where(eq(tasks.id, task.id));
    return task as Task;
  });
async function input(
  over: {
    kind?: "note" | "finding" | "reflection" | "evidence";
    authority?: "person" | "agent" | "self" | "evidence";
    text?: string;
    sourceRef?: string;
    at?: Date;
  } = {},
): Promise<string> {
  const id = newId();
  await ctx.db.insert(lessonInputs).values({
    id,
    companyId,
    teamId,
    skillId,
    agentId: null,
    kind: over.kind ?? "finding",
    authority: over.authority ?? "agent",
    sourceRef: over.sourceRef ?? `review:${newId()}:r1:fail`,
    memoryDocumentId: null,
    text: over.text ?? "Input text.",
    ...(over.at ? { createdAt: over.at } : {}),
  });
  return id;
}
const unused = () =>
  ctx.db
    .select()
    .from(lessonInputs)
    .where(and(eq(lessonInputs.companyId, companyId), isNull(lessonInputs.usedInSetId)));
const setsOfSkill = () => ctx.db.select().from(lessonSets).where(eq(lessonSets.skillId, skillId));
const texts = async () => (await ctx.services.lessons.activeFor(companyId, skill)).map((row) => row.text);
const reflectCalls = () => ctx.hindsight.calls.filter((call) => call.operation === "reflect").map((call) => call.input as ReflectInput);
const BANK = "hos-acme-team-one";
/** The next reflect answers with these lessons. `sources` and `continues` use the short ids of the query. */
async function answerWith(lessons: Array<{ text: string; sources?: string[]; continues?: string[] }>) {
  ctx.hindsight.setReflectAnswer(BANK, () => true, {
    text: "",
    structured: {
      lessons: lessons.map((l) => ({
        text: l.text,
        sources: l.sources ?? [],
        continues: l.continues ?? [],
      })),
    },
    basedOn: { memoryIds: [], mentalModelIds: [], directiveIds: [] },
  });
}
const d3 = (yes: number) =>
  ctx.services.decide.fake.set("d3", {
    type: "noul",
    noul: yes,
  } satisfies ModelAnswer);
const d4 = (choice: string, confidence = 0.95) =>
  ctx.services.decide.fake.set("d4", {
    type: "choice",
    choice,
    confidence,
  } satisfies ModelAnswer);
async function seedActive(
  list: Array<{
    text: string;
    authority: "person" | "agent" | "self" | "evidence";
  }>,
) {
  const { setId } = await ctx.services.lessons.propose(companyId, skill, list, "seed");
  await ctx.services.lessons.activate(companyId, setId);
  return setId;
}

describe("Task D1: the trigger and the synthesis", () => {
  it("starts no refresh below 3 inputs, and refreshes at the third", async () => {
    await answerWith([{ text: "Lesson one.", sources: ["I1", "I2", "I3"] }]);
    await input();
    await input();
    expect(await loop().inputAdded(companyId, skill)).toBe("not_yet");
    expect(reflectCalls()).toHaveLength(0);
    await input();
    expect(await loop().inputAdded(companyId, skill)).toBe("active");
    expect(await texts()).toEqual(["Lesson one."]);
    expect(await unused()).toEqual([]);
    const [call] = reflectCalls();
    expect(call).toMatchObject({
      budget: "low",
      tagGroups: [{ tags: [`skill:${skillId}`], match: "any_strict" }],
    });
    expect(call!.responseSchema).toBeDefined();
    expect(call!.query).toContain("[I3]");
  });

  it("does nothing while the organization has the setting off", async () => {
    await turnOn(false);
    for (let i = 0; i < 3; i += 1) await input();
    expect(await loop().inputAdded(companyId, skill)).toBe("off");
    expect(await loop().refresh(companyId, skill)).toBe("off");
    expect(await loop().weekly(new Date(Date.now() + 2 * WEEK_MS))).toBe(0);
    expect(reflectCalls()).toHaveLength(0);
    expect(await unused()).toHaveLength(3);
  });

  it("refreshes once a week with 1 input, and not before the week", async () => {
    await answerWith([{ text: "Lesson one.", sources: ["I1"] }]);
    const now = new Date();
    await input({ at: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000) });
    expect(await loop().weekly(now)).toBe(0);
    expect(await loop().weekly(new Date(now.getTime() + WEEK_MS))).toBe(1);
    expect(await texts()).toEqual(["Lesson one."]);
  });

  it("after a set, the week counts from the newest set", async () => {
    await seedActive([{ text: "Lesson one.", authority: "agent" }]);
    await answerWith([
      { text: "Lesson one.", continues: ["L1"] },
      { text: "Lesson two.", sources: ["I1"] },
    ]);
    await input({ at: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) });
    expect(await loop().weekly(new Date())).toBe(0);
    expect(await loop().weekly(new Date(Date.now() + WEEK_MS + 60_000))).toBe(1);
    expect(await texts()).toEqual(["Lesson one.", "Lesson two."]);
  });

  it("a note that the answer ignores gets 1 reflect in 48 hourly runs, and stays unused for the next week", async () => {
    const day = 24 * 60 * 60 * 1000;
    const setId = await seedActive([{ text: "Lesson one.", authority: "agent" }]);
    await ctx.db.update(lessonSets).set({ createdAt: new Date(Date.now() - 10 * day) }).where(eq(lessonSets.id, setId));
    const note = await input({ kind: "note", authority: "person", text: "A note of the person.", at: new Date(Date.now() - 8 * day) });
    await answerWith([{ text: "Lesson one.", continues: ["L1"] }]);
    const now = Date.now();
    for (let hour = 0; hour < 48; hour += 1) await loop().weekly(new Date(now + hour * 60 * 60 * 1000));
    expect(reflectCalls()).toHaveLength(1);
    expect((await unused()).map((row) => row.id)).toEqual([note]);
    await loop().weekly(new Date(now + WEEK_MS + 60 * 60 * 1000));
    expect(reflectCalls()).toHaveLength(2);
    expect((await unused()).map((row) => row.id)).toEqual([note]);
  });

  it("3 notes that the answer ignores and 1 new input give 1 refresh, not one each hour", async () => {
    await seedActive([{ text: "Lesson one.", authority: "agent" }]);
    await answerWith([{ text: "Lesson one.", continues: ["L1"] }]);
    for (let i = 0; i < 3; i += 1) await input({ kind: "note", authority: "person", text: `Note ${i + 1}.` });
    expect(await loop().inputAdded(companyId, skill)).toBe("unchanged");
    await input();
    expect(await loop().inputAdded(companyId, skill)).toBe("not_yet");
    const now = Date.now();
    for (let hour = 0; hour < 48; hour += 1) await loop().weekly(new Date(now + hour * 60 * 60 * 1000));
    expect(reflectCalls()).toHaveLength(1);
    expect(await unused()).toHaveLength(4);
  });

  it("the weekly run refreshes at most a few skills, with the oldest inputs first", async () => {
    await answerWith([{ text: "Lesson one.", sources: ["I1"] }]);
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const others: string[] = [];
    for (const slug of ["doing-b", "doing-c"]) {
      const res = await ctx.request("POST", `/api/v1/companies/${companyId}/skills`, { files: [{ path: "SKILL.md", body: `---\nname: ${slug}\ndescription: x\n---\n\n# Body\n` }] });
      others.push(((await res.json()) as { id: string }).id);
    }
    const old = async (id: string, daysAgo: number) =>
      ctx.db.insert(lessonInputs).values({ id: newId(), companyId, teamId, skillId: id, agentId: null, kind: "finding", authority: "agent", sourceRef: `review:${newId()}:r1:fail`, text: "Input text.", createdAt: new Date(now - daysAgo * day) });
    await old(skillId, 8);
    await old(others[0]!, 10);
    await old(others[1]!, 9);
    expect(MAX_REFRESHES_PER_RUN).toBe(2);
    expect(await loop().weekly(new Date(now))).toBe(2);
    const refreshed = (await ctx.db.select({ skillId: lessonSets.skillId }).from(lessonSets).where(eq(lessonSets.companyId, companyId))).map((row) => row.skillId);
    expect(refreshed.sort()).toEqual([others[0], others[1]].sort());
    expect(await loop().weekly(new Date(now))).toBe(1);
  });

  it("runs one refresh at a time for a target", async () => {
    await answerWith([{ text: "Lesson one.", sources: ["I1"] }]);
    await input();
    const first = loop().refresh(companyId, skill);
    const second = loop().refresh(companyId, skill);
    expect(await second).toBe("busy");
    expect(await first).toBe("active");
    expect(reflectCalls()).toHaveLength(1);
  });

  it("does not refresh the lessons of an agent, because no run reads them yet", async () => {
    await answerWith([{ text: "Lesson one.", sources: ["I1"] }]);
    for (let i = 0; i < 3; i += 1) await ctx.db.insert(lessonInputs).values({ id: newId(), companyId, teamId, skillId: null, agentId: writer.id, kind: "finding", authority: "agent", sourceRef: `review:${newId()}:r1:fail`, text: "Input text." });
    expect(await loop().inputAdded(companyId, { agentId: writer.id })).toBe("no_reader");
    expect(reflectCalls()).toHaveLength(0);
  });

  it("leaves the inputs unused when reflect fails", async () => {
    ctx.hindsight.setReflectError(BANK, new Error("down"));
    for (let i = 0; i < 3; i += 1) await input();
    expect(await loop().inputAdded(companyId, skill)).toBe("failed");
    expect(await unused()).toHaveLength(3);
    expect(await setsOfSkill()).toEqual([]);
  });

  it("a note that becomes a lesson input reaches the loop, and the third one starts a refresh", async () => {
    await answerWith([{ text: "Lesson one.", sources: ["I1", "I2", "I3"] }]);
    ctx.services.decide.fake.set("d1", {
      type: "choice",
      choice: "lesson",
      confidence: 0.95,
    });
    const task = await aTask();
    for (const body of ["Note one.", "Note two.", "Note three."]) {
      const id = newId();
      await ctx.db.insert(taskComments).values({
        id,
        companyId,
        taskId: task.id,
        authorKind: "user",
        authorId: ctx.operator.id,
        body,
      });
      await ctx.services.feedbackRouter.route({
        companyId,
        sourceId: `comment:${id}`,
      });
    }
    const deadline = Date.now() + 5000;
    while ((await texts()).length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    expect(await texts()).toEqual(["Lesson one."]);
    expect(reflectCalls()).toHaveLength(1);
  });
});

describe("Task D2: the checks and the apply", () => {
  it("the cap never drops a lesson from a person: it keeps that lesson, then fills the rest", () => {
    const current = [{ key: "k1", text: "Lesson of the person.", authority: "person" as const, sourceInputIds: [], timesRepeated: 0, timesMissed: 0, missedInARow: 0, replacedKeys: null }];
    const inputs = [{ id: "i1", kind: "note", authority: "person" as const, text: "Note.", sourceRef: "comment:x", teamId: "t" }];
    const drafted = [...Array.from({ length: 12 }, (_, i) => ({ text: `New lesson ${i + 1}.`, sources: ["I1"], continues: [] })), { text: "Lesson of the person.", sources: [], continues: ["L1"] }];
    const planned = planSet(current, inputs, drafted);
    expect(planned).toHaveLength(MAX_LESSONS);
    expect(planned.map((plan) => plan.text)).toContain("Lesson of the person.");
    expect(planned.filter((plan) => plan.text.startsWith("New lesson"))).toHaveLength(MAX_LESSONS - 1);
  });

  it("the cap keeps a new lesson from a person's note before the lessons of agents", () => {
    const current = [{ key: "k1", text: "Lesson of the person.", authority: "person" as const, sourceInputIds: [], timesRepeated: 0, timesMissed: 0, missedInARow: 0, replacedKeys: null }];
    const inputs = [
      { id: "i1", kind: "finding", authority: "agent" as const, text: "Finding.", sourceRef: "review:x", teamId: "t" },
      { id: "i2", kind: "note", authority: "person" as const, text: "Note.", sourceRef: "comment:x", teamId: "t" },
    ];
    const drafted = [
      ...Array.from({ length: 12 }, (_, i) => ({ text: `Agent lesson ${i + 1}.`, sources: ["I1"], continues: [] })),
      { text: "Lesson from the note.", sources: ["I2"], continues: [] },
      { text: "Lesson of the person.", sources: [], continues: ["L1"] },
    ];
    const texts = planSet(current, inputs, drafted).map((plan) => plan.text);
    expect(texts).toHaveLength(MAX_LESSONS);
    expect(texts).toContain("Lesson from the note.");
    expect(texts).toContain("Lesson of the person.");
  });

  it("marks an input as used only when a lesson from it is in the set in use", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 13; i += 1) ids.push(await input({ text: `Finding ${i + 1}.` }));
    await answerWith(Array.from({ length: 13 }, (_, i) => ({ text: `Lesson ${i + 1}.`, sources: [`I${i + 1}`] })));
    expect(await loop().refresh(companyId, skill)).toBe("active");
    expect(await texts()).toHaveLength(MAX_LESSONS);
    expect((await unused()).map((row) => row.id)).toEqual([ids[12]]);
  });

  it("puts back a lesson of a higher authority that the answer dropped", async () => {
    await seedActive([
      { text: "Lesson of the person.", authority: "person" },
      { text: "Lesson of a reviewer.", authority: "agent" },
    ]);
    d3(0.05);
    await answerWith([
      {
        text: "Lesson of a reviewer, changed.",
        sources: ["I1"],
        continues: ["L2"],
      },
    ]);
    await input({ authority: "agent" });
    expect(await loop().refresh(companyId, skill)).toBe("active");
    expect(await texts()).toEqual(["Lesson of the person.", "Lesson of a reviewer, changed."]);
  });

  it("keeps the words of a lesson of a higher authority that the answer changed", async () => {
    await seedActive([{ text: "Lesson of the person.", authority: "person" }]);
    await answerWith([
      {
        text: "Lesson of the person, weaker.",
        sources: ["I1"],
        continues: ["L1"],
      },
    ]);
    await input({ authority: "self", kind: "reflection" });
    expect(await loop().refresh(companyId, skill)).toBe("active");
    expect(await texts()).toEqual(["Lesson of the person."]);
  });

  it("with every D3 answer no, the set becomes active and the inputs name it", async () => {
    const seed = await seedActive([
      { text: "Lesson of the person.", authority: "person" },
      { text: "Lesson A.", authority: "agent" },
    ]);
    d3(0.05);
    await answerWith([
      { text: "Lesson of the person.", continues: ["L1"] },
      { text: "Lesson A, better.", sources: ["I1", "I2"], continues: ["L2"] },
    ]);
    const ids = [await input({ authority: "person", kind: "note" }), await input()];
    expect(await loop().refresh(companyId, skill)).toBe("active");
    const active = (await setsOfSkill()).find((set) => set.status === "active")!;
    expect(active.id).not.toBe(seed);
    expect(active.reason).toBe("Made from 1 note from a person and 1 finding from a reviewer.");
    const rows = await ctx.db.select().from(lessonInputs).where(eq(lessonInputs.companyId, companyId));
    expect(rows.filter((row) => ids.includes(row.id)).map((row) => row.usedInSetId)).toEqual([active.id, active.id]);
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).toEqual([]);
  });

  it("with a D3 answer yes, the set waits on one card for the skill, on the task of the newest input", async () => {
    await seedActive([{ text: "Lesson of the person.", authority: "person" }]);
    d3(0.95);
    await answerWith([{ text: "A new lesson that replaces it.", sources: ["I1"] }]);
    const task = await aTask();
    const commentId = newId();
    await ctx.db.insert(taskComments).values({
      id: commentId,
      companyId,
      taskId: task.id,
      authorKind: "user",
      authorId: ctx.operator.id,
      body: "Note.",
    });
    await input({
      authority: "evidence",
      kind: "evidence",
      text: "The results said so.",
    });
    await input({
      authority: "person",
      kind: "note",
      sourceRef: `comment:${commentId}`,
      text: "Note.",
    });
    expect(await loop().refresh(companyId, skill)).toBe("proposed");
    expect(await texts()).toEqual(["Lesson of the person."]);
    const cards = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId));
    expect(cards).toHaveLength(1);
    const card = cards[0]!;
    expect(card).toMatchObject({
      taskId: task.id,
      kind: "confirmation",
      status: "pending",
      title: "New lessons for doing-a",
    });
    const payload = card.payload as Record<string, unknown>;
    expect(payload).toMatchObject({
      acceptLabel: USE_NEW,
      rejectLabel: KEEP_OLD,
      blocksTask: false,
    });
    expect(payload.prompt).toBe("The new lessons for doing-a remove 1 lesson that came from a person. Choose the lessons to keep for doing-a.");
    expect(payload.details).toContain('Lessons from a person that change or go:\n- "Lesson of the person." goes.');
    expect(payload.details).not.toContain("The lessons in use now");
    expect(payload.details).not.toContain("The new lessons:");
    expect(payload.details).toContain("- The results showed: The results said so.");
    expect(payload.details).toContain("- A person said: Note.");
    expect(await unused()).toHaveLength(2);
    // A second refresh waits for the answer, and opens no second card.
    await input();
    expect(await loop().refresh(companyId, skill)).toBe("waiting");
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).toHaveLength(1);
    // The card holds nothing, so the task's agent is not blocked.
    const [after] = await ctx.db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(after!.status).toBe("in_progress");
  });

  it("with D3 unsure, the set waits on a card", async () => {
    await seedActive([
      { text: "Lesson of the person.", authority: "person" },
      { text: "Lesson A.", authority: "agent" },
    ]);
    d3(0.4);
    await answerWith([
      { text: "Lesson of the person.", continues: ["L1"] },
      { text: "Lesson A, changed.", sources: ["I1"], continues: ["L2"] },
    ]);
    await aTask();
    await input();
    expect(await loop().refresh(companyId, skill)).toBe("proposed");
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).toHaveLength(1);
  });

  it("with no answer from D3, the person's lessons keep their words, the other changes apply, and no card opens", async () => {
    await seedActive([
      { text: "Lesson of the person.", authority: "person" },
      { text: "Lesson A.", authority: "agent" },
    ]);
    // The fake model has no D3 answer, so D3 is unreachable.
    await answerWith([
      { text: "Lesson of the person and lesson A, as one.", sources: ["I1"], continues: ["L1", "L2"] },
      { text: "Lesson B.", sources: ["I1"] },
    ]);
    await aTask();
    await input();
    expect(await loop().refresh(companyId, skill)).toBe("active");
    expect(await texts()).toEqual(["Lesson of the person.", "Lesson of the person and lesson A, as one.", "Lesson B."]);
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).toEqual([]);
    const rows = await ctx.db
      .select()
      .from(decisions)
      .where(and(eq(decisions.companyId, companyId), eq(decisions.decision, "d3")));
    expect(rows.map((row) => row.outcome)).toEqual(["unreachable"]);
  });

  it("with no calibration of D3, the refresh asks no model and opens no card", async () => {
    await seedActive([{ text: "Lesson of the person.", authority: "person" }]);
    d3(0.95);
    const closed = vi.spyOn(ctx.services.decide, "canDecide").mockImplementation((decision) => decision !== "d3");
    try {
      await answerWith([{ text: "A new lesson that replaces it.", sources: ["I1"] }]);
      await aTask();
      await input();
      expect(await loop().refresh(companyId, skill)).toBe("active");
    } finally {
      closed.mockRestore();
    }
    expect(await texts()).toEqual(["Lesson of the person.", "A new lesson that replaces it."]);
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).toEqual([]);
    expect(
      await ctx.db
        .select()
        .from(decisions)
        .where(and(eq(decisions.companyId, companyId), eq(decisions.decision, "d3"))),
    ).toEqual([]);
  });

  it("with no decision model, the harness answers D3, and its yes holds the set on a card", async () => {
    await seedActive([
      { text: "Lesson of the person.", authority: "person" },
      { text: "Lesson A.", authority: "agent" },
    ]);
    // The real mode with no decision model: the hosted URL with no key, and no calibration. Only the harness answers.
    const asked: string[] = [];
    const harness: HarnessDecider = {
      ask: async (input) => {
        asked.push(input.decision);
        return { backend: "claude_local", answer: input.decision === "d3" ? { answer: "yes", confidence: 0.9 } : { answer: "none", confidence: 0.9 } };
      },
    };
    const decide = createDecideService({ db: ctx.db, log: silentLog, config: { decideUrl: HOSTED_DECIDE_URL, decideApiKey: undefined, decideMode: "real", decideThresholdsFile: undefined }, thresholds: { decisions: {} }, harness });
    // The loop of the server reads this service in place of its fake one.
    const canDecide = vi.spyOn(ctx.services.decide, "canDecide").mockImplementation(decide.canDecide);
    const decideCall = vi.spyOn(ctx.services.decide, "decide").mockImplementation(decide.decide);
    try {
      await answerWith([
        { text: "Lesson of the person.", continues: ["L1"] },
        { text: "Lesson A, changed.", sources: ["I1"], continues: ["L2"] },
      ]);
      await aTask();
      await input();
      expect(await loop().refresh(companyId, skill)).toBe("proposed");
    } finally {
      canDecide.mockRestore();
      decideCall.mockRestore();
    }
    expect(asked).toContain("d3");
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).toHaveLength(1);
    const rows = await ctx.db
      .select()
      .from(decisions)
      .where(and(eq(decisions.companyId, companyId), eq(decisions.decision, "d3")));
    expect(rows.map((row) => [row.outcome, row.answer, row.backend])).toEqual([["decided", "yes", "claude_local"]]);
  });

  it("with no answer from D3, a note that changes a person's lesson adds the change next to it, and the note is read", async () => {
    await seedActive([{ text: "Lesson of the person.", authority: "person" }]);
    await answerWith([{ text: "Lesson of the person, corrected by the person.", sources: ["I1"], continues: ["L1"] }]);
    await aTask();
    const note = await input({ authority: "person", kind: "note" });
    expect(await loop().refresh(companyId, skill)).toBe("active");
    expect(await texts()).toEqual(["Lesson of the person.", "Lesson of the person, corrected by the person."]);
    expect((await unused()).map((row) => row.id)).not.toContain(note);
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).toEqual([]);
  });

  it("with no lesson from a person, a change needs no D3 and no card", async () => {
    await seedActive([{ text: "Lesson A.", authority: "self" }]);
    await answerWith([{ text: "Lesson B.", sources: ["I1"] }]);
    await input();
    expect(await loop().refresh(companyId, skill)).toBe("active");
    expect(await texts()).toEqual(["Lesson B."]);
    expect(
      await ctx.db
        .select()
        .from(decisions)
        .where(and(eq(decisions.companyId, companyId), eq(decisions.decision, "d3"))),
    ).toEqual([]);
  });

  it("a person's yes on the card makes the set active, and a no keeps the lessons in use and the person's notes", async () => {
    for (const yes of [true, false]) {
      await ctx.db.delete(lessonSets).where(eq(lessonSets.skillId, skillId));
      await ctx.db.delete(lessonInputs).where(eq(lessonInputs.companyId, companyId));
      await seedActive([{ text: "Lesson of the person.", authority: "person" }]);
      d3(0.95);
      await answerWith([{ text: "Another lesson.", sources: ["I1", "I2"] }]);
      await aTask();
      const note = await input({ authority: "person", kind: "note" });
      await input({ authority: "agent", kind: "finding" });
      expect(await loop().refresh(companyId, skill)).toBe("proposed");
      const [card] = await ctx.db.select().from(taskInteractions).where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.status, "pending")));
      const res = yes
        ? await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${card!.id}/accept`, {})
        : await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${card!.id}/reject`, { reason: "" });
      expect(res.status).toBe(200);
      const setId = (card!.payload as { lessonSetId: string }).lessonSetId;
      const settled = async () => {
        const set = (await setsOfSkill()).find((row) => row.id === setId)!;
        // A yes makes the set active, then marks the inputs read in a second step. The check waits for both.
        return yes ? set.status === "active" && (await unused()).length === 0 : /kept the lessons in use\.$/.test(set.reason ?? "");
      };
      const deadline = Date.now() + 5000;
      while (!(await settled()) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
      expect(await settled()).toBe(true);
      if (yes) {
        expect(await unused()).toEqual([]);
        expect(await texts()).toEqual(["Another lesson."]);
      } else {
        // The finding is read. The person's own note stays unused, so a later refresh reads it again.
        expect((await unused()).map((row) => row.id)).toEqual([note]);
        expect(await texts()).toEqual(["Lesson of the person."]);
      }
    }
  });

  it("a decided repeat folds into the lesson in use with its sources, and adds no lesson", async () => {
    await seedActive([{ text: "Lesson A.", authority: "agent" }]);
    d4("L1");
    await answerWith([
      { text: "Lesson A.", continues: ["L1"] },
      { text: "Lesson A in other words.", sources: ["I1"] },
    ]);
    const id = await input();
    expect(await loop().refresh(companyId, skill)).toBe("active");
    const rows = await ctx.services.lessons.activeFor(companyId, skill);
    expect(rows.map((row) => row.text)).toEqual(["Lesson A."]);
    expect(rows[0]!.sourceInputIds).toContain(id);
  });

  it("stores the review failures of the last 10 work products of the skill as the baseline", async () => {
    for (let i = 0; i < 12; i += 1)
      await workProduct({
        failed: i < 2,
        settledAt: new Date(Date.now() - (i + 1) * 60_000),
      });
    await answerWith([{ text: "Lesson one.", sources: ["I1"] }]);
    await input();
    expect(await loop().refresh(companyId, skill)).toBe("active");
    const [set] = await setsOfSkill();
    expect(set).toMatchObject({ baselineFailures: 2, baselineCount: 10 });
  });
});

/** A work product of the skill, sent out at `settledAt`. A failed one went back from a reviewer once. */
async function workProduct(over: { failed: boolean; settledAt: Date | null }) {
  const id = newId();
  await ctx.db.insert(workProducts).values({
    id,
    companyId,
    businessFunctionId: functionId,
    typeId,
    title: "A piece",
    source: "agent",
    sentOutAt: over.settledAt,
  });
  const task = await aTask();
  await ctx.db.update(tasks).set({ workProductId: id }).where(eq(tasks.id, task.id));
  if (over.failed)
    await ctx.db.insert(workProductActivity).values({
      id: newId(),
      companyId,
      workProductId: id,
      kind: "sent_back",
      actorKind: "agent",
      actorId: reviewer.id,
    });
  return id;
}

describe("Task D3: the revert", () => {
  async function trial(failures: number, over: { earlier?: boolean; note?: boolean } = {}) {
    // The baseline: 2 failures in the 10 work products before the set.
    for (let i = 0; i < 10; i += 1)
      await workProduct({
        failed: i < 2,
        settledAt: new Date(Date.now() - (i + 1) * 60_000),
      });
    if (over.earlier !== false) await seedActive([{ text: "Lesson zero.", authority: "agent" }]);
    await answerWith([{ text: "Lesson one.", sources: ["I1"] }]);
    const inputId = over.note ? await input({ authority: "person", kind: "note" }) : await input();
    expect(await loop().refresh(companyId, skill)).toBe("active");
    const set = (await setsOfSkill()).find((row) => row.status === "active")!;
    expect(set).toMatchObject({ baselineFailures: 2, baselineCount: 10 });
    await new Promise((r) => setTimeout(r, 5));
    const plan = await aTask({
      title: PLAN_TASK_TITLE,
      assignee: lead.id,
      system: true,
    });
    for (let i = 0; i < 5; i += 1)
      await workProduct({
        failed: i < failures,
        settledAt: new Date(Date.now() + (i + 1) * 60_000),
      });
    return { set, plan, inputId };
  }

  it("a baseline of 2 in 10 and 3 failures in 5 reverts the set, and tells the lead on the plan task", async () => {
    const { set, plan } = await trial(3);
    expect(await loop().checkReverts(new Date(Date.now() + WEEK_MS))).toBe(1);
    expect(await texts()).toEqual(["Lesson zero."]);
    const [after] = await ctx.db.select().from(lessonSets).where(eq(lessonSets.id, set.id));
    expect(after!.status).toBe("reverted");
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, plan.id));
    expect(comments).toHaveLength(1);
    expect(comments[0]!.body).toBe(
      "The lessons for doing-a went back to the lessons in use before the last change. With the new lessons, 3 of the 5 newest finished pieces of work failed review. Before them, 2 of 10 failed.",
    );
    const wakes = await ctx.db
      .select()
      .from(agentWakeupRequests)
      .where(and(eq(agentWakeupRequests.agentId, lead.id), eq(agentWakeupRequests.taskId, plan.id)));
    expect(wakes.length).toBeGreaterThan(0);
    // A set is judged once.
    expect(await loop().checkReverts(new Date(Date.now() + WEEK_MS))).toBe(0);
  });

  it("a revert of the first lessons leaves the skill with none, and the lead reads that", async () => {
    const { set, plan } = await trial(3, { earlier: false });
    expect(await loop().checkReverts(new Date(Date.now() + WEEK_MS))).toBe(1);
    expect(await texts()).toEqual([]);
    const [after] = await ctx.db.select().from(lessonSets).where(eq(lessonSets.id, set.id));
    expect(after!.status).toBe("reverted");
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, plan.id));
    expect(comments.map((row) => row.body)).toEqual([
      "doing-a has no lessons in use now. With its first lessons, 3 of the 5 newest finished pieces of work failed review. Before them, 2 of 10 failed.",
    ]);
  });

  it("a revert puts the person's own notes back as unused, so a later refresh reads them again", async () => {
    const { inputId } = await trial(3, { note: true });
    expect(await loop().checkReverts(new Date(Date.now() + WEEK_MS))).toBe(1);
    expect((await unused()).map((row) => row.id)).toEqual([inputId]);
  });

  it("does not revert a set that a person's edit replaced during the check, and records why", async () => {
    const { set, plan } = await trial(3);
    const [lesson] = await ctx.services.lessons.activeFor(companyId, skill);
    const services = ctx.services;
    const racing = createSkillLoop({
      db: ctx.db,
      log: silentLog,
      banks: { for: async () => Promise.reject(new Error("not used")) },
      decide: services.decide,
      interactions: services.interactions,
      tasks: services.tasks,
      lessons: {
        activeFor: services.lessons.activeFor,
        propose: services.lessons.propose,
        activate: services.lessons.activate,
        // The person edits the lessons after the tally and before the revert.
        revertSet: async (...args) => {
          await services.lessons.edit(companyId, skill, lesson!.id, "Lesson one, edited.", ctx.operator.id);
          return services.lessons.revertSet(...args);
        },
      },
    });
    expect(await racing.checkReverts(new Date(Date.now() + WEEK_MS))).toBe(0);
    expect(await texts()).toEqual(["Lesson one, edited."]);
    const [after] = await ctx.db.select().from(lessonSets).where(eq(lessonSets.id, set.id));
    expect(after!.status).toBe("inactive");
    expect(after!.judgedAt).not.toBeNull();
    expect(after!.reason).toMatch(/It did not go back, because a later version was in use\.$/);
    expect(await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, plan.id))).toEqual([]);
  });

  it("2 failures in 5 do not revert the set, and the set is judged", async () => {
    const { set } = await trial(2);
    expect(await loop().checkReverts(new Date(Date.now() + WEEK_MS))).toBe(0);
    expect(await texts()).toEqual(["Lesson one."]);
    const [after] = await ctx.db.select().from(lessonSets).where(eq(lessonSets.id, set.id));
    expect(after!.status).toBe("active");
    expect(after!.judgedAt).not.toBeNull();
  });

  it("waits until 5 work products on the set are finished", async () => {
    await seedActive([{ text: "Lesson zero.", authority: "agent" }]);
    await answerWith([{ text: "Lesson one.", sources: ["I1"] }]);
    await input();
    await loop().refresh(companyId, skill);
    await new Promise((r) => setTimeout(r, 5));
    for (let i = 0; i < 4; i += 1)
      await workProduct({
        failed: true,
        settledAt: new Date(Date.now() + 60_000),
      });
    await workProduct({ failed: true, settledAt: null });
    expect(await loop().checkReverts(new Date(Date.now() + WEEK_MS))).toBe(0);
    const set = (await setsOfSkill()).find((row) => row.status === "active")!;
    expect(set.judgedAt).toBeNull();
  });
});
