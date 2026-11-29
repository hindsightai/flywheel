import { and, eq, inArray } from "drizzle-orm";
import { agentWakeupRequests, rules, tasks, teams } from "@hindsight-os/db";
import { TaskCreate, type Task } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { expectFactLines } from "../support/fact-lines";

vi.setConfig({ testTimeout: 15_000 });

/**
 * The lead of a function gets 1 task when the person makes, changes or removes a rule of that function. The server
 * decides that the task opens. The texts of the rules are placeholders.
 */
let ctx: TestContext;
let companyId: string;
let functionId: string;
let writer: { id: string };
let lead: { id: string };

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "ruleleadtasks" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string };
  writer = await hire("Writer");
  lead = await hire("Lead");
  const teamId = (await createTeam(ctx, companyId, { name: "Team One", slug: "team-one", agentIds: [writer.id, lead.id] })).id;
  await ctx.db.update(teams).set({ leadAgentId: lead.id }).where(eq(teams.id, teamId));
  functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Work", slug: "work", deliverableTypes: [{ key: "piece", label: "Piece", isDeliverable: true }] })).id;
});
afterAll(() => ctx.close());

const SKILL = "changing-how-the-team-works";
const WAKES = ["rule_made", "rule_changed", "rule_removed"] as const;
const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const service = () => ctx.services.rules;
/** The tasks that a rule opened for a lead, oldest first. */
const ruleTasks = () => ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), inArray(tasks.openedWith, [...WAKES]))).orderBy(tasks.createdAt, tasks.identifier);
const wakesOf = (reason: (typeof WAKES)[number]) => ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.agentId, lead.id), eq(agentWakeupRequests.reason, reason)));
const aRule = (text: string, over: { businessFunctionId?: string | null } = {}) => service().create(companyId, { text, businessFunctionId: over.businessFunctionId === undefined ? functionId : (over.businessFunctionId ?? undefined) }, person());
const propose = (text: string, agentId: string, taskId: string | null) => service().propose(companyId, { businessFunctionId: functionId, text, reason: "The work needs it." }, { kind: "agent", id: agentId }, taskId);
/** A task of the lead. With a note, it is a task that a note of the person opened. */
const aLeadTask = (noteSourceId?: string) =>
  ctx.db.transaction(async (tx) => (await ctx.services.tasks.createWithin(tx, companyId, TaskCreate.parse({ title: "A task", assignee: { kind: "agent", id: lead.id }, businessFunctionId: functionId }), null, { silentAssign: true, ...(noteSourceId ? { noteSourceId } : {}) })) as Task);

describe("a rule that the person writes by hand", () => {
  it("opens 1 task for the lead of its function, with the text, the stage and the role as facts, and a wake", async () => {
    const rule = await aRule("Rule one.");
    const opened = await ruleTasks();
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ assigneeKind: "agent", assigneeId: lead.id, businessFunctionId: functionId, openedWith: "rule_made", noteSourceId: null, ruleId: rule.id, title: "Check the setup of the team against this new rule: Rule one." });
    expectFactLines(opened[0]!.description, SKILL);
    expect(opened[0]!.description.split("\n")).toEqual(["- Rule of the person: Rule one.", "- Stage of the rule: Each stage", "- Role of the rule: Each role", `- Skill: ${SKILL}`]);
    expect(await wakesOf("rule_made")).toHaveLength(1);
  });

  it("opens no task when the rule is for every team", async () => {
    const rule = await aRule("Rule for every team.", { businessFunctionId: null });
    await service().change(companyId, rule.id, { text: "Rule for every team, changed." }, person());
    const [current] = (await service().list(companyId)).filter((row) => row.text === "Rule for every team, changed.");
    await service().drop(companyId, current!.id, person());
    expect(await ruleTasks()).toEqual([]);
  });

  it("opens no task when the function has no lead, and the rule is written", async () => {
    await ctx.db.update(teams).set({ leadAgentId: null }).where(eq(teams.companyId, companyId));
    const rule = await aRule("Rule one.");
    expect(rule.status).toBe("active");
    expect(await ruleTasks()).toEqual([]);
  });
});

describe("a rule that the person changes", () => {
  it("opens 1 task with the rule now and the rule before, when the text, the stage or the role changes", async () => {
    const rule = await aRule("Rule one.");
    const changed = await service().change(companyId, rule.id, { text: "Rule two.", stageKey: "check", roleKey: "reviewer" }, person());
    const opened = (await ruleTasks()).filter((task) => task.openedWith === "rule_changed");
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ assigneeId: lead.id, title: "Check the setup of the team against this changed rule: Rule two." });
    expectFactLines(opened[0]!.description, SKILL);
    expect(opened[0]!.description.split("\n")).toEqual([
      "- Rule of the person: Rule two.",
      "- Stage of the rule: check",
      "- Role of the rule: reviewer",
      "- Rule before the change: Rule one.",
      "- Stage before the change: Each stage",
      "- Role before the change: Each role",
      `- Skill: ${SKILL}`,
    ]);
    expect(await wakesOf("rule_changed")).toHaveLength(1);
    await service().change(companyId, changed.id, { roleKey: null }, person());
    expect((await ruleTasks()).filter((task) => task.openedWith === "rule_changed")).toHaveLength(2);
  });

  it("opens no task when only the check question changes", async () => {
    const rule = await aRule("Rule one.");
    await service().change(companyId, rule.id, { checkQuestion: "Does the work follow rule one?" }, person());
    expect((await ruleTasks()).map((task) => task.openedWith)).toEqual(["rule_made"]);
  });
});

describe("a proposed rule that the person accepts", () => {
  it("opens 1 task for the lead when another agent proposed it", async () => {
    const proposal = await propose("Rule one.", writer.id, null);
    expect(await ruleTasks()).toEqual([]);
    await service().accept(companyId, proposal.id, person());
    const opened = await ruleTasks();
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ assigneeId: lead.id, openedWith: "rule_made", title: "Check the setup of the team against this new rule: Rule one." });
    expect(await wakesOf("rule_made")).toHaveLength(1);
  });

  it("opens no task when the lead proposed it on a task that a note of the person opened", async () => {
    const forNote = await aLeadTask("comment:note-one");
    const proposal = await propose("Rule one.", lead.id, forNote.id);
    const accepted = await service().accept(companyId, proposal.id, person());
    expect(accepted.status).toBe("active");
    expect(await ruleTasks()).toEqual([]);
  });

  it("opens 1 task when the lead proposed it on a task that no note opened, or another agent proposed it on the note task", async () => {
    const other = await aLeadTask();
    const forNote = await aLeadTask("comment:note-one");
    await service().accept(companyId, (await propose("Rule one.", lead.id, other.id)).id, person());
    await service().accept(companyId, (await propose("Rule two.", writer.id, forNote.id)).id, person());
    expect((await ruleTasks()).map((task) => task.title)).toEqual(["Check the setup of the team against this new rule: Rule one.", "Check the setup of the team against this new rule: Rule two."]);
  });

  it("opens 1 task when the person changes the text of a proposal that the lead checked, and none when the text stays", async () => {
    const forNote = await aLeadTask("comment:note-one");
    const kept = await propose("Rule one.", lead.id, forNote.id);
    await service().change(companyId, kept.id, { checkQuestion: "Does the work follow rule one?" }, person());
    expect(await ruleTasks()).toEqual([]);
    const reworded = await propose("Rule two.", lead.id, forNote.id);
    await service().change(companyId, reworded.id, { text: "Rule two, in the words of the person." }, person());
    expect((await ruleTasks()).map((task) => [task.openedWith, task.title])).toEqual([["rule_made", "Check the setup of the team against this new rule: Rule two, in the words of the person."]]);
  });

  it("opens 1 task when 2 accepts of 1 proposal come at the same moment", async () => {
    const proposal = await propose("Rule one.", writer.id, null);
    const results = await Promise.allSettled([service().accept(companyId, proposal.id, person()), service().accept(companyId, proposal.id, person())]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await ruleTasks()).toHaveLength(1);
    expect(await wakesOf("rule_made")).toHaveLength(1);
  });
});

describe("a rule that the person removes", () => {
  it("opens 1 task for the lead with the text of the rule as a fact", async () => {
    const rule = await aRule("Rule one.");
    await service().drop(companyId, rule.id, person(), "The team does not need it.");
    const opened = (await ruleTasks()).filter((task) => task.openedWith === "rule_removed");
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ assigneeId: lead.id, businessFunctionId: functionId, title: "Decide what to take back for this removed rule: Rule one." });
    expectFactLines(opened[0]!.description, SKILL);
    expect(opened[0]!.description.split("\n")).toEqual(["- Rule that the person removed: Rule one.", `- Skill: ${SKILL}`]);
    expect(await wakesOf("rule_removed")).toHaveLength(1);
  });

  it("opens no task when the person removes a proposal", async () => {
    const proposal = await propose("Rule one.", writer.id, null);
    await service().drop(companyId, proposal.id, person());
    expect(await ruleTasks()).toEqual([]);
  });

  it("opens 1 task of a new rule when the person restores it", async () => {
    const rule = await aRule("Rule one.");
    const dropped = await service().drop(companyId, rule.id, person());
    await service().restore(companyId, dropped.id, person());
    expect((await ruleTasks()).map((task) => task.openedWith)).toEqual(["rule_made", "rule_removed", "rule_made"]);
  });
});

describe("the rules that the product writes", () => {
  it("open no task at the install of a team", async () => {
    await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "", variables: {}, team: { kind: "new", name: "Watchers" } }, person());
    expect((await ctx.db.select({ id: rules.id }).from(rules).where(and(eq(rules.companyId, companyId), inArray(rules.source, ["entry", "guardrail"])))).length).toBeGreaterThan(0);
    expect(await ruleTasks()).toEqual([]);
  });

  it("open no task when the person removes a guardrail of a function", async () => {
    const [guardrail] = await ctx.db.select().from(rules).where(and(eq(rules.companyId, companyId), eq(rules.businessFunctionId, functionId), eq(rules.source, "guardrail"), eq(rules.status, "active")));
    expect(guardrail).toBeDefined();
    await service().drop(companyId, guardrail!.id, person());
    expect(await ruleTasks()).toEqual([]);
  });
});
