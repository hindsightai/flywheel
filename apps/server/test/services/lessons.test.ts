import { eq } from "drizzle-orm";
import { businessFunctions, deliverableTypes, documentRevisions, documents, lessonChecks, lessonInputs, lessonSets, lessons as lessonsTable, newId, runs, taskComments, tasks as tasksTable, workProducts } from "@hindsight-os/db";
import { createCompany, createTask, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import type { LessonTarget } from "../../src/services/lessons";

/**
 * Plan Task B1: the lessons of a skill or an agent. A set is proposed, then active. One set is active at a time. A
 * revert makes the earlier set active again. A person's edit or removal makes a new set with the person as its
 * reason. The lesson texts here are placeholders. They say nothing about how to do any work.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
let skill: LessonTarget;
let agent: LessonTarget;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "lessonsservice" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/skills`, { files: [{ path: "SKILL.md", body: "---\nname: doing-a-thing\ndescription: x\n---\n\n# Body\n" }] });
  skill = { skillId: ((await res.json()) as { id: string }).id };
  agent = { agentId: ((await hireAgent(ctx, companyId, { name: "Writer" })) as { id: string }).id };
});
afterAll(() => ctx.close());

const lessons = () => ctx.services.lessons;
const texts = async (target: LessonTarget) => (await lessons().activeFor(companyId, target)).map((row) => row.text);
const one = (text: string) => ({ text, authority: "agent" as const });

describe("activeFor, propose and activate", () => {
  it("returns nothing for a skill with no set, and nothing for a proposed set", async () => {
    expect(await texts(skill)).toEqual([]);
    await lessons().propose(companyId, skill, [one("Lesson A")], "three inputs");
    expect(await texts(skill)).toEqual([]);
  });

  it("returns the lessons of the active set in order, and only that set", async () => {
    const first = await lessons().propose(companyId, skill, [one("Lesson A"), one("Lesson B")], "three inputs");
    await lessons().activate(companyId, first.setId);
    expect(await texts(skill)).toEqual(["Lesson A", "Lesson B"]);
    const second = await lessons().propose(companyId, skill, [one("Lesson C")], "three more inputs");
    expect(second.versionNumber).toBe(2);
    await lessons().activate(companyId, second.setId);
    expect(await texts(skill)).toEqual(["Lesson C"]);
    const statuses = await ctx.db.select({ n: lessonSets.versionNumber, status: lessonSets.status }).from(lessonSets).where(eq(lessonSets.skillId, (skill as { skillId: string }).skillId));
    expect(statuses.sort((a, b) => a.n - b.n)).toEqual([
      { n: 1, status: "inactive" },
      { n: 2, status: "active" },
    ]);
  });

  it("keeps the lessons of an agent apart from the lessons of a skill", async () => {
    const set = await lessons().propose(companyId, agent, [one("Lesson of the agent")], "inputs");
    await lessons().activate(companyId, set.setId);
    expect(await texts(agent)).toEqual(["Lesson of the agent"]);
    expect(await texts(skill)).toEqual([]);
  });

  it("refuses to activate a set twice, and an unknown set", async () => {
    const set = await lessons().propose(companyId, skill, [one("Lesson A")], "inputs");
    await lessons().activate(companyId, set.setId);
    await expect(lessons().activate(companyId, set.setId)).rejects.toMatchObject({ status: 409 });
    await expect(lessons().activate(companyId, newId())).rejects.toMatchObject({ status: 404 });
  });

  it("refuses a skill of another organization", async () => {
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    await expect(lessons().propose(other, skill, [one("Lesson A")], "inputs")).rejects.toMatchObject({ status: 404 });
  });
});

describe("revert", () => {
  it("makes a new active version that copies the earlier set, and marks the current one reverted", async () => {
    await lessons().activate(companyId, (await lessons().propose(companyId, skill, [one("Lesson A")], "inputs")).setId);
    await lessons().activate(companyId, (await lessons().propose(companyId, skill, [one("Lesson B")], "inputs")).setId);
    await lessons().revert(companyId, skill);
    expect(await texts(skill)).toEqual(["Lesson A"]);
    const rows = await ctx.db.select({ n: lessonSets.versionNumber, status: lessonSets.status }).from(lessonSets).where(eq(lessonSets.skillId, (skill as { skillId: string }).skillId));
    expect(rows.sort((a, b) => a.n - b.n).map((row) => row.status)).toEqual(["inactive", "reverted", "active"]);
  });

  it("goes to the version named, and refuses the active version", async () => {
    for (const text of ["Lesson A", "Lesson B", "Lesson C"]) await lessons().activate(companyId, (await lessons().propose(companyId, skill, [one(text)], "inputs")).setId);
    await lessons().revert(companyId, skill, 1);
    expect(await texts(skill)).toEqual(["Lesson A"]);
    await expect(lessons().revert(companyId, skill, 4)).rejects.toMatchObject({ status: 409 });
    await expect(lessons().revert(companyId, skill, 9)).rejects.toMatchObject({ status: 404 });
  });

  it("refuses to go to a proposed version, which was never in use", async () => {
    await lessons().activate(companyId, (await lessons().propose(companyId, skill, [one("Lesson A")], "inputs")).setId);
    await lessons().propose(companyId, skill, [one("Lesson B")], "inputs");
    await expect(lessons().revert(companyId, skill, 2)).rejects.toMatchObject({ status: 409 });
    expect(await texts(skill)).toEqual(["Lesson A"]);
  });

  it("refuses when there is no earlier version", async () => {
    await expect(lessons().revert(companyId, skill)).rejects.toMatchObject({ status: 409 });
    await lessons().activate(companyId, (await lessons().propose(companyId, skill, [one("Lesson A")], "inputs")).setId);
    await expect(lessons().revert(companyId, skill)).rejects.toMatchObject({ status: 409 });
  });
});

describe("a person's edit and removal", () => {
  it("makes a new active set with the person as its reason, and keeps the other lessons", async () => {
    await lessons().activate(companyId, (await lessons().propose(companyId, skill, [one("Lesson A"), one("Lesson B")], "inputs")).setId);
    const [first] = await lessons().activeFor(companyId, skill);
    await lessons().edit(companyId, skill, first!.id, "Lesson A, changed", ctx.operator.id);
    expect(await texts(skill)).toEqual(["Lesson A, changed", "Lesson B"]);
    const board = await lessons().board(companyId, skill);
    expect(board.active?.versionNumber).toBe(2);
    expect(board.versions[0]).toMatchObject({ versionNumber: 2, status: "active", reason: null, byPerson: { id: ctx.operator.id, name: ctx.operator.displayName } });
    expect(board.versions[1]).toMatchObject({ versionNumber: 1, status: "inactive", reason: "inputs", byPerson: null });

    const [, second] = await lessons().activeFor(companyId, skill);
    await lessons().remove(companyId, skill, second!.id, ctx.operator.id);
    expect(await texts(skill)).toEqual(["Lesson A, changed"]);
  });

  it("refuses a lesson of an earlier version, and a lesson of another skill", async () => {
    await lessons().activate(companyId, (await lessons().propose(companyId, skill, [one("Lesson A")], "inputs")).setId);
    const [old] = await lessons().activeFor(companyId, skill);
    await lessons().edit(companyId, skill, old!.id, "Lesson A, changed", ctx.operator.id);
    await expect(lessons().edit(companyId, skill, old!.id, "again", ctx.operator.id)).rejects.toMatchObject({ status: 409 });
    const [current] = await lessons().activeFor(companyId, skill);
    await expect(lessons().remove(companyId, agent, current!.id, ctx.operator.id)).rejects.toMatchObject({ status: 404 });
  });
});

describe("board", () => {
  it("gives each lesson its sources, with the task of a comment as the link", async () => {
    const task = (await createTask(ctx, companyId, { title: "Some task" })) as { id: string; identifier: string };
    const commentId = newId();
    await ctx.db.insert(taskComments).values({ id: commentId, companyId, taskId: task.id, body: "The words of the person", authorKind: "user", authorId: ctx.operator.id });
    const inputs = [
      { id: newId(), kind: "note" as const, authority: "person" as const, sourceRef: `comment:${commentId}`, text: "The words of the person" },
      { id: newId(), kind: "finding" as const, authority: "agent" as const, sourceRef: "review:unknown", text: "A finding" },
    ];
    await ctx.db.insert(lessonInputs).values(inputs.map((input) => ({ ...input, companyId, teamId, ...skill })));
    const set = await lessons().propose(companyId, skill, [{ text: "Lesson A", authority: "person", sourceInputIds: inputs.map((input) => input.id) }], "inputs");
    await lessons().activate(companyId, set.setId);
    const board = await lessons().board(companyId, skill);
    expect(board.active?.items[0]?.sources).toEqual([
      expect.objectContaining({ kind: "note", authority: "person", text: "The words of the person", link: { kind: "task", identifier: task.identifier } }),
      expect.objectContaining({ kind: "finding", authority: "agent", text: "A finding", link: null }),
    ]);
  });

  it("is empty for a skill with no set", async () => {
    expect(await lessons().board(companyId, skill)).toEqual({ active: null, versions: [] });
  });
});

describe("a lesson keeps its history across versions", () => {
  /** A work product with one revision, so a review can check a lesson on it. */
  async function aRevision() {
    const ids = { fn: newId(), type: newId(), wp: newId(), doc: newId(), revision: newId() };
    await ctx.db.insert(businessFunctions).values({ id: ids.fn, companyId, teamId, name: "Function", slug: `function-${ids.fn.slice(-6)}` });
    await ctx.db.insert(deliverableTypes).values({ id: ids.type, companyId, businessFunctionId: ids.fn, key: "item", label: "Item" });
    await ctx.db.insert(workProducts).values({ id: ids.wp, companyId, businessFunctionId: ids.fn, typeId: ids.type, title: "One", source: "person" });
    await ctx.db.insert(documents).values({ id: ids.doc, companyId, ownerKind: "work_product", ownerId: ids.wp, key: "deliverable", title: "One" });
    await ctx.db.insert(documentRevisions).values({ id: ids.revision, companyId, documentId: ids.doc, revisionNumber: 1, body: "text" });
    return ids;
  }
  const check = async (lessonId: string, passed: boolean) => {
    const { wp, revision } = await aRevision();
    const id = newId();
    await ctx.db.insert(lessonChecks).values({ id, companyId, lessonId, workProductId: wp, revisionId: revision, passed });
    return id;
  };
  const rowOf = async (text: string) => (await lessons().activeFor(companyId, skill)).find((row) => row.text === text)!;

  it("keeps the miss count, the repeat count and the checks of a lesson in the next version", async () => {
    const set = await lessons().propose(companyId, skill, [{ ...one("Lesson A"), timesMissed: 2, missedInARow: 2, timesRepeated: 1 }, one("Lesson B")], "inputs");
    await lessons().activate(companyId, set.setId);
    const first = await rowOf("Lesson A");
    const checkId = await check(first.id, false);

    // A new version: the person removes the other lesson, so Lesson A is copied to a new row.
    await lessons().remove(companyId, skill, (await rowOf("Lesson B")).id, ctx.operator.id);
    const copied = await rowOf("Lesson A");
    expect(copied.id).not.toBe(first.id);
    expect(copied).toMatchObject({ lessonKey: first.id, timesMissed: 2, missedInARow: 2, timesRepeated: 1 });
    expect((await lessons().checksOf(companyId, copied.id)).map((row) => row.id)).toEqual([checkId]);
  });

  it("keeps the key, the counts, the sources and the checks of a lesson the person edits", async () => {
    const set = await lessons().propose(companyId, skill, [{ ...one("Lesson A"), timesMissed: 1 }], "inputs");
    await lessons().activate(companyId, set.setId);
    const first = await rowOf("Lesson A");
    const checkId = await check(first.id, true);
    await lessons().edit(companyId, skill, first.id, "Lesson A, changed", ctx.operator.id);
    const edited = await rowOf("Lesson A, changed");
    expect(edited).toMatchObject({ lessonKey: first.id, timesMissed: 1 });
    expect((await lessons().checksOf(companyId, edited.id)).map((row) => row.id)).toEqual([checkId]);
    expect((await lessons().board(companyId, skill)).active?.items[0]?.key).toBe(first.id);
  });

  it("gives a merge a new key that names the keys it replaced, with their counts, sources and checks", async () => {
    const inputs = [newId(), newId()];
    await ctx.db.insert(lessonInputs).values(inputs.map((id, i) => ({ id, companyId, teamId, ...skill, kind: "note" as const, authority: "person" as const, sourceRef: `note:${i}`, text: `Input ${i}` })));
    const set = await lessons().propose(companyId, skill, [{ ...one("Lesson A"), timesMissed: 1, sourceInputIds: [inputs[0]!] }, { ...one("Lesson B"), timesRepeated: 2, sourceInputIds: [inputs[1]!] }], "inputs");
    await lessons().activate(companyId, set.setId);
    const a = await rowOf("Lesson A");
    const b = await rowOf("Lesson B");
    const checks = [await check(a.id, false), await check(b.id, true)];
    const merged = await lessons().propose(companyId, skill, [{ ...one("Lesson A and B"), replacesKeys: [a.lessonKey!, b.lessonKey!] }], "merge");
    await lessons().activate(companyId, merged.setId);
    const row = await rowOf("Lesson A and B");
    expect(row.lessonKey).toBe(row.id);
    expect(row.replacedKeys).toEqual([a.id, b.id]);
    expect(row).toMatchObject({ timesMissed: 1, timesRepeated: 2 });
    expect([...row.sourceInputIds].sort()).toEqual([...inputs].sort());
    expect((await lessons().checksOf(companyId, row.id)).map((r) => r.id).sort()).toEqual([...checks].sort());
  });

  it("reads a row written before keys with its own id as the key", async () => {
    const set = await lessons().propose(companyId, skill, [{ ...one("Lesson A"), timesMissed: 2 }], "inputs");
    await lessons().activate(companyId, set.setId);
    const old = await rowOf("Lesson A");
    await ctx.db.update(lessonsTable).set({ lessonKey: null }).where(eq(lessonsTable.id, old.id));
    const checkId = await check(old.id, false);
    await lessons().edit(companyId, skill, old.id, "Lesson A, changed", ctx.operator.id);
    const edited = await rowOf("Lesson A, changed");
    expect(edited).toMatchObject({ lessonKey: old.id, timesMissed: 2 });
    expect((await lessons().checksOf(companyId, edited.id)).map((row) => row.id)).toEqual([checkId]);
  });
});

describe("review of Part B: an edit, a revert and its preview", () => {
  const rowOf = async (text: string) => (await lessons().activeFor(companyId, skill)).find((row) => row.text === text)!;

  it("gives an edited lesson the person's authority, and keeps its old sources", async () => {
    const input = newId();
    await ctx.db.insert(lessonInputs).values({ id: input, companyId, teamId, ...skill, kind: "finding", authority: "agent", sourceRef: "review:none", text: "A finding" });
    await lessons().activate(companyId, (await lessons().propose(companyId, skill, [{ ...one("Lesson A"), sourceInputIds: [input] }], "inputs")).setId);
    await lessons().edit(companyId, skill, (await rowOf("Lesson A")).id, "Lesson A, changed", ctx.operator.id);
    expect(await rowOf("Lesson A, changed")).toMatchObject({ authority: "person", sourceInputIds: [input] });
  });

  it("records who went back, as a new version that copies the earlier one with its keys", async () => {
    await lessons().activate(companyId, (await lessons().propose(companyId, skill, [one("Lesson A")], "inputs")).setId);
    const first = await rowOf("Lesson A");
    await lessons().activate(companyId, (await lessons().propose(companyId, skill, [one("Lesson B")], "inputs")).setId);
    await lessons().revert(companyId, skill, 1, ctx.operator.id);
    expect((await rowOf("Lesson A")).lessonKey).toBe(first.id);
    const board = await lessons().board(companyId, skill);
    expect(board.active?.versionNumber).toBe(3);
    expect(board.versions.map((v) => [v.versionNumber, v.status, v.revertedTo, v.replacedBy])).toEqual([
      [3, "active", 1, null],
      [2, "reverted", null, 3],
      [1, "inactive", null, null],
    ]);
    expect(board.versions[0]?.byPerson).toEqual({ id: ctx.operator.id, name: ctx.operator.displayName });
  });

  it("previews a version: the lessons that come back, and which of them a person removed", async () => {
    await lessons().activate(companyId, (await lessons().propose(companyId, skill, [one("Lesson A"), one("Lesson B")], "inputs")).setId);
    await lessons().remove(companyId, skill, (await rowOf("Lesson B")).id, ctx.operator.id);
    const preview = await lessons().preview(companyId, skill, 1);
    expect(preview).toEqual({
      versionNumber: 1,
      items: [
        { key: expect.any(String), text: "Lesson A", removedBy: null },
        { key: expect.any(String), text: "Lesson B", removedBy: { id: ctx.operator.id, name: ctx.operator.displayName } },
      ],
    });
    await expect(lessons().preview(companyId, skill, 9)).rejects.toMatchObject({ status: 404 });
  });
});

describe("Task G3: the work a lesson changed and the checks it passed or missed", () => {
  const at = (iso: string) => new Date(iso);
  let fnId: string;
  let typeId: string;

  beforeEach(async () => {
    fnId = newId();
    typeId = newId();
    await ctx.db.insert(businessFunctions).values({ id: fnId, companyId, teamId, name: "Function", slug: `function-${fnId.slice(-6)}` });
    await ctx.db.insert(deliverableTypes).values({ id: typeId, companyId, businessFunctionId: fnId, key: "item", label: "Item" });
  });

  /** A work product with one task and one run that started at `startedAt`. The task uses the skill unless `skillId` is null. */
  async function work(title: string, startedAt: Date, over: { skillId?: string | null; agentId?: string } = {}) {
    const wp = newId();
    await ctx.db.insert(workProducts).values({ id: wp, companyId, businessFunctionId: fnId, typeId, title, source: "agent" });
    const agentId = over.agentId ?? (agent as { agentId: string }).agentId;
    const task = (await createTask(ctx, companyId, { title: `Make ${title}`, assignee: { kind: "agent", id: agentId } })) as { id: string };
    const skillId = over.skillId === undefined ? (skill as { skillId: string }).skillId : over.skillId;
    await ctx.db.update(tasksTable).set({ workProductId: wp, skillId }).where(eq(tasksTable.id, task.id));
    await ctx.db.insert(runs).values({ id: newId(), companyId, agentId, taskId: task.id, scope: "task", invocationSource: "assigned", status: "completed", harness: "fake", startedAt });
    return wp;
  }
  async function activeAt(target: LessonTarget, list: string[], when: Date) {
    const set = await lessons().propose(companyId, target, list.map(one), "inputs");
    await lessons().activate(companyId, set.setId);
    await ctx.db.update(lessonSets).set({ activatedAt: when }).where(eq(lessonSets.id, set.setId));
  }
  const rowOf = async (target: LessonTarget, text: string) => (await lessons().activeFor(companyId, target)).find((row) => row.text === text)!;

  it("lists the work of the skill that started while a version with the lesson was in use, newest first", async () => {
    await activeAt(skill, ["Lesson A", "Lesson B"], at("2026-11-01T00:00:00Z"));
    const lesson = await rowOf(skill, "Lesson A");
    await work("Before the lesson", at("2026-10-30T00:00:00Z"));
    await work("First with the lesson", at("2026-11-02T00:00:00Z"));
    await work("Of no skill", at("2026-11-02T00:00:00Z"), { skillId: null });
    // A person removes Lesson B. The new version keeps Lesson A, so the work after it counts too.
    await lessons().remove(companyId, skill, (await rowOf(skill, "Lesson B")).id, ctx.operator.id);
    const [v2] = await ctx.db.select().from(lessonSets).where(eq(lessonSets.status, "active"));
    await ctx.db.update(lessonSets).set({ activatedAt: at("2026-11-05T00:00:00Z") }).where(eq(lessonSets.id, v2!.id));
    await work("Second with the lesson", at("2026-11-06T00:00:00Z"));
    // Version 3 has no Lesson A. The work after it does not count.
    await activeAt(skill, ["Lesson C"], at("2026-11-10T00:00:00Z"));
    await work("After the lesson went away", at("2026-11-11T00:00:00Z"));

    const read = await lessons().work(companyId, skill, lesson.id);
    expect(read.workProducts.map((item) => item.title)).toEqual(["Second with the lesson", "First with the lesson"]);
    expect(read.moreWorkProducts).toBe(0);
    expect(read.since).toBe(lesson.createdAt.toISOString());
  });

  it("lists each review check of the lesson, newest first, with the work product's title and the reviewer's name", async () => {
    await activeAt(skill, ["Lesson A"], at("2026-11-01T00:00:00Z"));
    const lesson = await rowOf(skill, "Lesson A");
    const wp = await work("The checked one", at("2026-11-02T00:00:00Z"));
    const reviewer = (await hireAgent(ctx, companyId, { name: "Reviewer" })) as { id: string };
    const doc = newId();
    const revision = newId();
    await ctx.db.insert(documents).values({ id: doc, companyId, ownerKind: "work_product", ownerId: wp, key: "deliverable", title: "The checked one" });
    await ctx.db.insert(documentRevisions).values({ id: revision, companyId, documentId: doc, revisionNumber: 1, body: "text" });
    await ctx.db.insert(lessonChecks).values({ id: newId(), companyId, lessonId: lesson.id, workProductId: wp, revisionId: revision, agentId: reviewer.id, passed: false, note: "It did not do it.", createdAt: at("2026-11-03T00:00:00Z") });
    await ctx.db.insert(lessonChecks).values({ id: newId(), companyId, lessonId: lesson.id, workProductId: wp, revisionId: revision, agentId: reviewer.id, passed: true, note: null, createdAt: at("2026-11-04T00:00:00Z") });

    const read = await lessons().work(companyId, skill, lesson.id);
    expect(read.checks.map((check) => [check.passed, check.note, check.workProduct.title, check.reviewer?.name])).toEqual([
      [true, null, "The checked one", "Reviewer"],
      [false, "It did not do it.", "The checked one", "Reviewer"],
    ]);
    expect(read.checks[0]?.workProduct.id).toBe(wp);
  });

  it("lists the work of the agent for an agent's own lesson", async () => {
    await activeAt(agent, ["Lesson A"], at("2026-11-01T00:00:00Z"));
    const lesson = await rowOf(agent, "Lesson A");
    await work("By the agent", at("2026-11-02T00:00:00Z"), { skillId: null });
    const other = (await hireAgent(ctx, companyId, { name: "Other" })) as { id: string };
    await work("By another agent", at("2026-11-02T00:00:00Z"), { skillId: null, agentId: other.id });
    expect((await lessons().work(companyId, agent, lesson.id)).workProducts.map((item) => item.title)).toEqual(["By the agent"]);
  });

  it("does not find a lesson of another target", async () => {
    await activeAt(agent, ["Lesson A"], at("2026-11-01T00:00:00Z"));
    const lesson = await rowOf(agent, "Lesson A");
    await expect(lessons().work(companyId, skill, lesson.id)).rejects.toMatchObject({ status: 404 });
  });
});
