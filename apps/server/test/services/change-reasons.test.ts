import { and, eq, inArray } from "drizzle-orm";
import { rules, tasks, teams } from "@hindsight-os/db";
import { TaskCreate, type Task, type WakeReason } from "@hindsight-os/shared";
import { reasonInWords, reasonTaskOf } from "../../src/services/change-reasons";
import { factOf, factsDescription } from "../../src/services/triggered-tasks";
import { createBusinessFunction, createCompany, createTask, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/** The reason of a change: the task that the server opened for the lead, and its words. The texts are placeholders. */
let ctx: TestContext;
let companyId: string;
let functionId: string;
let lead: { id: string };

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "changereasons" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  lead = (await hireAgent(ctx, companyId, { name: "Lead", title: "Lead" })) as { id: string };
  const teamId = (await createTeam(ctx, companyId, { name: "Team One", slug: "team-one", agentIds: [lead.id] })).id;
  await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
  functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Work", slug: "work" })).id;
});
afterAll(() => ctx.close());

const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const aTask = (title: string, over: { parentTaskId?: string; openedWith?: WakeReason; noteSourceId?: string } = {}) =>
  ctx.db.transaction(async (tx) => {
    const { parentTaskId, ...extra } = over;
    return (await ctx.services.tasks.createWithin(tx, companyId, TaskCreate.parse({ title, assignee: { kind: "agent", id: lead.id }, businessFunctionId: functionId, ...(parentTaskId ? { parentTaskId } : {}) }), null, { silentAssign: true, ...extra })) as Task;
  });
const deps = () => ({ db: ctx.db, notes: ctx.services.personNotes });

describe("the reason task of a task", () => {
  it("is the task itself when the server opened it for the lead", async () => {
    const reason = await aTask("Reason", { openedWith: "rule_made" });
    expect(await reasonTaskOf(ctx.db, companyId, reason.id)).toBe(reason.id);
  });

  it("is the lead's task 2 levels above a subtask", async () => {
    const reason = await aTask("Reason", { openedWith: "setup_change" });
    const child = await aTask("Child", { parentTaskId: reason.id });
    const grandchild = await aTask("Grandchild", { parentTaskId: child.id });
    expect(await reasonTaskOf(ctx.db, companyId, child.id)).toBe(reason.id);
    expect(await reasonTaskOf(ctx.db, companyId, grandchild.id)).toBe(reason.id);
  });

  it("is null for a task with no reason task above it, and for a task that the server opened with another wake", async () => {
    const root = await aTask("Root", { openedWith: "plan_ahead" });
    const child = await aTask("Child", { parentTaskId: root.id });
    expect(await reasonTaskOf(ctx.db, companyId, child.id)).toBeNull();
    expect(await reasonTaskOf(ctx.db, companyId, root.id)).toBeNull();
  });

  it("is null for a task of another organization", async () => {
    const reason = await aTask("Reason", { openedWith: "rule_made" });
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect(await reasonTaskOf(ctx.db, other, reason.id)).toBeNull();
  });

  it("ends when the parents of a task make a loop", async () => {
    const first = await aTask("First");
    const second = await aTask("Second", { parentTaskId: first.id });
    await ctx.db.update(tasks).set({ parentTaskId: second.id }).where(eq(tasks.id, first.id));
    expect(await reasonTaskOf(ctx.db, companyId, second.id)).toBeNull();
  });
});

describe("the reason in words", () => {
  it("gives the note, its writer, its date and the task that the note is on", async () => {
    const noted = (await createTask(ctx, companyId, { title: "A task", businessFunctionId: functionId })) as Task;
    const said = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${noted.id}/comments`, { body: "Note one." });
    const sourceId = `comment:${((await said.json()) as { id: string }).id}`;
    const reason = await aTask("Decide what this note changes", { openedWith: "setup_change", noteSourceId: sourceId });
    const words = await reasonInWords(deps(), companyId, reason.id);
    expect(words).toMatchObject({ taskId: reason.id, identifier: reason.identifier, kind: "note", text: "Note one.", personName: ctx.operator.displayName, noteSourceId: sourceId, writtenOn: { identifier: noted.identifier, title: "A task" } });
    expect(Date.parse(words!.at)).toBeGreaterThan(Date.now() - 60_000);
  });

  it("gives no text for a note that is gone, with the date of the lead's task", async () => {
    const reason = await aTask("Decide what this note changes", { openedWith: "setup_change", noteSourceId: "comment:00000000-0000-4000-8000-000000000000" });
    expect(await reasonInWords(deps(), companyId, reason.id)).toMatchObject({ kind: "note", text: null, personName: null, writtenOn: null, rule: null, at: reason.createdAt });
  });

  /** A rule that the person makes, changes and removes. Gives the 3 tasks of the lead, oldest first, and the 3 rows of the rule. */
  const aRuleWithItsTasks = async () => {
    const made = await ctx.services.rules.create(companyId, { text: "Rule one.", businessFunctionId: functionId }, person());
    const changed = await ctx.services.rules.change(companyId, made.id, { text: "Rule one,\nchanged.", stageKey: "check" }, person());
    const removed = await ctx.services.rules.drop(companyId, changed.id, person());
    const opened = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), inArray(tasks.openedWith, ["rule_made", "rule_changed", "rule_removed"]))).orderBy(tasks.createdAt, tasks.identifier);
    return { opened, made, changed, removed };
  };

  it("gives the text and the stage of a rule that the person made, changed and removed, from the row of the rule", async () => {
    const { opened, made, changed, removed } = await aRuleWithItsTasks();
    expect(opened.map((task) => task.ruleId)).toEqual([made.id, changed.id, removed.id]);
    const words = await Promise.all(opened.map((task) => reasonInWords(deps(), companyId, task.id)));
    expect(words.map((reason) => [reason!.kind, reason!.text, reason!.rule])).toEqual([
      ["rule_made", "Rule one.", { id: made.id, stageKey: null, textBefore: null }],
      ["rule_changed", "Rule one,\nchanged.", { id: changed.id, stageKey: "check", textBefore: "Rule one." }],
      ["rule_removed", "Rule one,\nchanged.", { id: removed.id, stageKey: "check", textBefore: null }],
    ]);
    expect(words[0]).toMatchObject({ personName: null, noteSourceId: null, writtenOn: null, at: opened[0]!.createdAt.toISOString() });
  });

  it("keeps the text of a rule when an edit of the description of the lead's task loses the facts", async () => {
    const { opened } = await aRuleWithItsTasks();
    await ctx.db.update(tasks).set({ description: "Other words." }).where(eq(tasks.companyId, companyId));
    const words = await Promise.all(opened.map((task) => reasonInWords(deps(), companyId, task.id)));
    expect(words.map((reason) => [reason!.text, reason!.rule?.textBefore])).toEqual([
      ["Rule one.", null],
      ["Rule one,\nchanged.", null],
      ["Rule one,\nchanged.", null],
    ]);
  });

  it("gives no text and no rule when the row of the rule is gone", async () => {
    const { opened } = await aRuleWithItsTasks();
    await ctx.db.delete(rules).where(eq(rules.companyId, companyId));
    expect((await ctx.db.select({ ruleId: tasks.ruleId }).from(tasks).where(inArray(tasks.id, opened.map((task) => task.id)))).map((task) => task.ruleId)).toEqual([null, null, null]);
    expect(await reasonInWords(deps(), companyId, opened[1]!.id)).toMatchObject({ kind: "rule_changed", text: null, rule: null });
  });

  it("is null for a task that is no reason task", async () => {
    const task = await aTask("A task");
    expect(await reasonInWords(deps(), companyId, task.id)).toBeNull();
  });
});

describe("the fact of a description", () => {
  const description = factsDescription([["One", "Text one."], ["Two", "Line one.\n\nLine three."], ["Three", ["Item one.", "Item two."]]], "a-skill");

  it("reads a fact of 1 line and a fact of more lines", () => {
    expect(factOf(description, "One")).toBe("Text one.");
    expect(factOf(description, "Two")).toBe("Line one.\n\nLine three.");
  });

  it("is null for a list and for a label that the description does not have", () => {
    expect(factOf(description, "Three")).toBeNull();
    expect(factOf(description, "Four")).toBeNull();
  });
});
