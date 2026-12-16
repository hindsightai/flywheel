import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, isNull, sql } from "drizzle-orm";
import { businessFunctions, experiments, measures, newId, routineRevisions, routineSkills, skills as skillsTable, routineRuns, routineTriggers, routines as routinesTable, tasks as tasksTable } from "@hindsightai/db";
import { MeasureDefine, type Routine, type RoutineCreate, type RoutineRun, type RoutineTrigger } from "@hindsightai/shared";
import { RUN_ID_HEADER } from "../../src/auth/current-actor";
import { ValidationError } from "../../src/errors";
import { nextDueAt } from "../../src/services/routine-schedule";
import { asAgent, createBusinessFunction, createCompany, createTask, createProject, createTeam, hireAgent, startRun } from "../support/fixtures";
import { settleSetup } from "../support/setup-requests";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;

type Created = Routine & { secret: string | null };
const make = (body: Record<string, unknown> = {}) =>
  json<Created>("POST", "/routines", { name: "Morning standup", taskTitle: "Standup for {date}", instructions: "Read the board and post a summary.", ...body });

describe("the reason link of a routine change (PRD 4.11)", () => {
  it("stores the test the change names on the revision, and refuses a test of no organization with 400", async () => {
    const teamId = (await createTeam(ctx, companyId, { name: "Site", slug: "site-team" })).id;
    const functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Site", slug: "site" })).id;
    await ctx.services.facts.define(companyId, functionId, MeasureDefine.parse({ key: "readers", name: "Readers", source: "agent", from: "An agent of the team" }));
    const [measure] = await ctx.db.select().from(measures).where(eq(measures.businessFunctionId, functionId));
    const experimentId = newId();
    await ctx.db.insert(experiments).values({ id: experimentId, companyId, businessFunctionId: functionId, question: "Long or short?", choiceField: "length", values: ["long", "short"], measureId: measure!.id, expected: "More readers.", startedAt: "2026-11-01", reviewOn: "2026-11-20" });
    const routine = await make();
    const res = await ctx.request("PATCH", `${base()}/routines/${routine.id}`, { instructions: "Read the board, then the test.", summary: "The test needs a daily read.", experimentId });
    expect(res.status, await res.clone().text()).toBe(200);
    const revisions = (await ctx.db.select().from(routineRevisions).where(eq(routineRevisions.routineId, routine.id))).sort((a, b) => b.revisionNumber - a.revisionNumber);
    expect(revisions[0]).toMatchObject({ reasonExperimentId: experimentId, reasonHypothesisId: null });
    expect((await ctx.request("PATCH", `${base()}/routines/${routine.id}`, { instructions: "Again.", summary: "Why.", experimentId: newId() })).status).toBe(400);
  });
});

describe("a routine", () => {
  it("is written once, with what it will ask for and who it will ask", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    const routine = await make({ agentId: agent.id, description: "Every weekday." });
    expect(routine).toMatchObject({ name: "Morning standup", taskTitle: "Standup for {date}", agentId: agent.id, agentName: "Writer", enabled: true, skipWhenOpen: true });
    // Revision 1 is written with it, so a routine is never a definition with no history.
    expect(routine.revisionCount).toBe(1);
  });

  it("names the project it belongs to, so the list can be scanned", async () => {
    const project = (await createProject(ctx, companyId, { key: "LNCH", name: "Launch" })) as { id: string };
    const routine = await make({ projectId: project.id });
    expect(routine).toMatchObject({ projectId: project.id, projectName: "Launch" });
  });

  /** Off is a state, not a deletion: the common act is "stop this for now". */
  it("turns off and on without losing anything", async () => {
    const routine = await make();
    expect((await json<Routine>("PATCH", `/routines/${routine.id}`, { enabled: false })).enabled).toBe(false);
    expect((await json<Routine>("PATCH", `/routines/${routine.id}`, { enabled: true })).enabled).toBe(true);
  });

  it("writes a revision for every change, and puts one back", async () => {
    const routine = await make();
    await ctx.request("PATCH", `${base()}/routines/${routine.id}`, { name: "Afternoon standup", summary: "Moved it" });
    const revisions = await json<{ items: { revisionNumber: number; summary: string | null }[] }>("GET", `/routines/${routine.id}/revisions`);
    expect(revisions.items.map((item) => item.revisionNumber)).toEqual([2, 1]);
    expect(revisions.items[0]?.summary).toBe("Moved it");

    const restored = await json<Routine>("POST", `/routines/${routine.id}/revisions/1/restore`);
    expect(restored.name).toBe("Morning standup");
    // The restore is itself a revision: the history stays a record of what happened.
    const after = await json<{ items: { revisionNumber: number; summary: string | null }[] }>("GET", `/routines/${routine.id}/revisions`);
    expect(after.items[0]).toMatchObject({ revisionNumber: 3, summary: "Restored revision 1" });
  });

  it("is not found in another company", async () => {
    const routine = await make();
    const other = (await createCompany(ctx, { name: "Elsewhere", slug: "elsewhere" })).id;
    expect((await ctx.request("GET", `/api/v1/companies/${other}/routines/${routine.id}`)).status).toBe(404);
  });
});

describe("the skills of a routine (plan 2026-11-24, Part B)", () => {
  /** A team with a function, and one skill row. `teamId` null makes an organization skill. */
  async function aSkill(teamId: string | null, slug: string, description = `How to do ${slug}.`): Promise<string> {
    const id = newId();
    await ctx.db.insert(skillsTable).values({ id, companyId, teamId, slug, name: slug, description });
    return id;
  }
  async function aFunction(slug: string): Promise<{ teamId: string; functionId: string }> {
    const teamId = (await createTeam(ctx, companyId, { name: slug, slug: `${slug}-team` })).id;
    const functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: slug, slug })).id;
    return { teamId, functionId };
  }

  it("keeps the skills a routine names, and returns each with its description", async () => {
    const { teamId, functionId } = await aFunction("site");
    const skillId = await aSkill(teamId, "writing-a-summary", "Write the summary of the week.");
    const routine = await make({ businessFunctionId: functionId, skills: ["writing-a-summary"] });
    expect(routine.skills).toEqual([{ id: skillId, slug: "writing-a-summary", name: "writing-a-summary", description: "Write the summary of the week." }]);
    const read = await json<Routine>("GET", `/routines/${routine.id}`);
    expect(read.skills).toEqual(routine.skills);
    // A routine with no function reads organization skills only. It names none here.
    expect((await make()).skills).toEqual([]);
  });

  it("a change to the skills writes a revision, and a restore brings the old list back", async () => {
    const { teamId, functionId } = await aFunction("site");
    await aSkill(teamId, "first-skill");
    await aSkill(teamId, "second-skill");
    await aSkill(null, "organization-skill");
    const routine = await make({ businessFunctionId: functionId, skills: ["first-skill"] });
    const res = await ctx.request("PATCH", `${base()}/routines/${routine.id}`, { skills: ["second-skill", "organization-skill"] });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(((await res.json()) as Routine).skills.map((skill) => skill.slug).sort()).toEqual(["organization-skill", "second-skill"]);
    const revisions = (await ctx.db.select().from(routineRevisions).where(eq(routineRevisions.routineId, routine.id))).sort((a, b) => a.revisionNumber - b.revisionNumber);
    expect(revisions.map((revision) => revision.definition.skills)).toEqual([["first-skill"], ["organization-skill", "second-skill"]]);

    const restored = await json<Routine>("POST", `/routines/${routine.id}/revisions/1/restore`);
    expect(restored.skills.map((skill) => skill.slug)).toEqual(["first-skill"]);
  });

  it("skips a slug that no longer resolves when it restores a revision", async () => {
    const { teamId, functionId } = await aFunction("site");
    const goneId = await aSkill(teamId, "gone-skill");
    await aSkill(teamId, "kept-skill");
    const routine = await make({ businessFunctionId: functionId, skills: ["gone-skill", "kept-skill"] });
    await ctx.request("PATCH", `${base()}/routines/${routine.id}`, { skills: [] });
    await ctx.db.delete(skillsTable).where(eq(skillsTable.id, goneId));
    const restored = await json<Routine>("POST", `/routines/${routine.id}/revisions/1/restore`);
    expect(restored.skills.map((skill) => skill.slug)).toEqual(["kept-skill"]);
  });

  it("keeps the routine's skills when it restores a revision with no skills", async () => {
    const { teamId, functionId } = await aFunction("site");
    await aSkill(teamId, "kept-skill");
    const routine = await make({ businessFunctionId: functionId, skills: ["kept-skill"] });
    // A revision from before Part B has no skills key.
    const [first] = await ctx.db.select().from(routineRevisions).where(eq(routineRevisions.routineId, routine.id));
    const { skills: _skills, ...older } = first!.definition as Record<string, unknown>;
    await ctx.db.update(routineRevisions).set({ definition: older }).where(eq(routineRevisions.id, first!.id));
    const restored = await json<Routine>("POST", `/routines/${routine.id}/revisions/1/restore`);
    expect(restored.skills.map((skill) => skill.slug)).toEqual(["kept-skill"]);

    // A revision with an empty list still clears them.
    await ctx.request("PATCH", `${base()}/routines/${routine.id}`, { skills: [] });
    await ctx.request("PATCH", `${base()}/routines/${routine.id}`, { skills: ["kept-skill"] });
    const cleared = await json<Routine>("POST", `/routines/${routine.id}/revisions/3/restore`);
    expect(cleared.skills).toEqual([]);
  });

  it("refuses a skill of another team", async () => {
    const { functionId } = await aFunction("site");
    const other = await aFunction("shop");
    await aSkill(other.teamId, "shop-skill");
    const res = await ctx.request("POST", `${base()}/routines`, { name: "Morning standup", taskTitle: "Standup", businessFunctionId: functionId, skills: ["shop-skill"] });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("Your team has no skill called shop-skill.");
    expect(await ctx.db.select().from(routinesTable)).toEqual([]);

    // A patch refuses it too, and leaves the list as it was.
    const routine = await make({ businessFunctionId: functionId });
    const patched = await ctx.request("PATCH", `${base()}/routines/${routine.id}`, { skills: ["shop-skill"] });
    expect(patched.status).toBe(400);
    expect((await patched.json()).error.message).toBe("Your team has no skill called shop-skill.");
    // A routine with no function reads organization skills only.
    const loose = await ctx.request("POST", `${base()}/routines`, { name: "Loose", taskTitle: "Loose", skills: ["shop-skill"] });
    expect(loose.status).toBe(400);
  });

  it("a skill delete removes it from the routine", async () => {
    const { teamId, functionId } = await aFunction("site");
    const skillId = await aSkill(teamId, "short-lived");
    const routine = await make({ businessFunctionId: functionId, skills: ["short-lived"] });
    await ctx.db.delete(skillsTable).where(eq(skillsTable.id, skillId));
    expect((await json<Routine>("GET", `/routines/${routine.id}`)).skills).toEqual([]);
    expect(await ctx.db.select().from(routineSkills).where(eq(routineSkills.routineId, routine.id))).toEqual([]);
  });
});

describe("what a firing produces", () => {
  it("materialises a task assigned to the routine's agent, with the instructions as its description", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    const routine = await make({ agentId: agent.id });
    const { run } = await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`);
    expect(run).toMatchObject({ outcome: "materialised", trigger: "manual" });
    expect(run.taskId).not.toBeNull();
    const task = await json<{ title: string; description: string; assignee: { kind: string; id: string } | null; routineRunId: string | null }>("GET", `/tasks/${run.taskId}`);
    expect(task.description).toBe("Read the board and post a summary.");
    expect(task.assignee).toEqual({ kind: "agent", id: agent.id });
    // The stamp the task list filters on.
    expect(task.routineRunId).toBe(run.id);
  });

  /** Thirty tasks called "Standup" is an unreadable list, which is why the title is a template. */
  it("substitutes the date into the task title", async () => {
    const routine = await make();
    const { run } = await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`);
    const task = await json<{ title: string }>("GET", `/tasks/${run.taskId}`);
    expect(task.title).toMatch(/^Standup for \d{4}-\d{2}-\d{2}$/);
  });

  /** A fire that did nothing is still a run: "why is there no task today" has to have an answer. */
  it("records a skip when the routine is off, and says so", async () => {
    const routine = await make({ enabled: false });
    const { run } = await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`);
    expect(run).toMatchObject({ outcome: "skipped", detail: "The routine is off.", taskId: null });
  });

  /**
   * A function that is still setting up has work nobody has done yet.
   *
   * The catalog says nothing happens until the person answers, and the clock did not know that. A routine
   * fired on its cron while its function waited for the one answer and the one sign-in that start it, so an
   * agent went to work on a channel that did not exist.
   */
  it("holds a routine back while its function is still setting up, and runs it once the function runs", async () => {
    const teamId = (await createTeam(ctx, companyId)).id;
    const fn = await createBusinessFunction(ctx, companyId, { teamId, name: "Example channel", slug: "example-channel", status: "setting_up", traits: { hasStages: true } });
    const routine = await make({ businessFunctionId: fn.id });

    const held = await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`);
    expect(held.run).toMatchObject({ outcome: "skipped", taskId: null });
    expect(held.run.detail).toBe("Example channel is still setting up. It runs once the work it waits on is done.");

    await ctx.request("PATCH", `${base()}/business-functions/${fn.id}`, { status: "running" });
    expect((await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`)).run.outcome).toBe("materialised");
  });

  /** A routine somebody wrote by hand answers to no function, so nothing holds it back. */
  it("runs a routine that belongs to no function", async () => {
    const routine = await make();
    expect((await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`)).run.outcome).toBe("materialised");
  });

  /**
   * A daily routine whose task takes three days otherwise leaves three open copies of the same work, and
   * nobody can tell which one is being done.
   */
  it("does not make a second task while the last one is still open", async () => {
    const routine = await make();
    const first = await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`);
    const second = await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`);
    expect(second.run.outcome).toBe("skipped");
    expect(second.run.detail).toContain("is still open");

    // Once the task is closed it makes the next one.
    await ctx.db.update(tasksTable).set({ status: "done" }).where(eq(tasksTable.id, first.run.taskId as string));
    expect((await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`)).run.outcome).toBe("materialised");
  });

  it("makes one anyway when the routine says to", async () => {
    const routine = await make({ skipWhenOpen: false });
    await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`);
    expect((await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`)).run.outcome).toBe("materialised");
  });

  it("lists every firing, newest first, including the ones that produced nothing", async () => {
    const routine = await make({ enabled: false });
    await json<unknown>("POST", `/routines/${routine.id}/run`);
    await json<unknown>("POST", `/routines/${routine.id}/run`);
    const runs = await json<{ items: RoutineRun[] }>("GET", "/routine-runs");
    expect(runs.items).toHaveLength(2);
    expect(runs.items.every((item) => item.outcome === "skipped")).toBe(true);
    expect(runs.items[0]?.routineName).toBe("Morning standup");
  });

  /** The board's "Routine work today" reads the two: the task's status, and the sentence the agent wrote when it finished. */
  it("says what the task is at and what the agent did", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    const routine = await make({ agentId: agent.id });
    const { run } = await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`);
    const agentRun = await startRun(ctx, companyId, agent.id, run.taskId);
    await ctx.runtime.runs.finish(agentRun.id, { status: "completed", exitCode: 0, signal: null, usage: null, costCents: null, summary: "Planned the day and started nothing.", outcome: "advanced", effects: null, failureCode: null, failureMessage: null, result: {} });
    const runs = await json<{ items: RoutineRun[] }>("GET", "/routine-runs");
    // Starting the agent's run moved the task from todo to in progress.
    expect(runs.items[0]).toMatchObject({ taskStatus: "in_progress", summary: "Planned the day and started nothing." });

    // A second run that has not finished has no summary yet. The sentence from the first one stays.
    await startRun(ctx, companyId, agent.id, run.taskId);
    const again = await json<{ items: RoutineRun[] }>("GET", "/routine-runs");
    expect(again.items[0]?.summary).toBe("Planned the day and started nothing.");
  });

  it("carries no task status and no summary for a firing that made nothing", async () => {
    const routine = await make({ enabled: false });
    await json<unknown>("POST", `/routines/${routine.id}/run`);
    const runs = await json<{ items: RoutineRun[] }>("GET", "/routine-runs");
    expect(runs.items[0]).toMatchObject({ taskStatus: null, summary: null });
  });

  it("puts the last firing on the routine, so the list needs one request", async () => {
    const routine = await make();
    await json<unknown>("POST", `/routines/${routine.id}/run`);
    const listed = (await json<{ items: Routine[] }>("GET", "/routines")).items[0];
    expect(listed?.lastRun).toMatchObject({ outcome: "materialised", trigger: "manual" });
  });
});

/**
 * The reason the stamp exists.
 *
 * In an organization that leans on routines, most of the task list is their output. Without the filter the list
 * is unusable; without the stamp the filter is impossible.
 */
describe("telling routine output from work somebody asked for", () => {
  it("leaves routine output out when asked, and keeps only it when asked the other way", async () => {
    const routine = await make();
    const { run } = await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`);
    const byHand = (await (await ctx.request("POST", `${base()}/tasks`, { title: "Somebody asked for this" })).json()) as { id: string };

    const all = await json<{ items: { id: string }[] }>("GET", "/tasks");
    expect(all.items.map((item) => item.id).sort()).toEqual([run.taskId as string, byHand.id].sort());

    const hidden = await json<{ items: { id: string }[] }>("GET", "/tasks?hideRoutineRuns=true");
    expect(hidden.items.map((item) => item.id)).toEqual([byHand.id]);

    const only = await json<{ items: { id: string; routineRunId: string | null }[] }>("GET", "/tasks?routineRunsOnly=true");
    expect(only.items.map((item) => item.id)).toEqual([run.taskId as string]);
    expect(only.items[0]?.routineRunId).toBe(run.id);
  });
});

describe("the clock", () => {
  const schedule = (everyMinutes: number) => ({ kind: "schedule" as const, schedule: { kind: "interval" as const, everyMinutes } });

  it("is created with the routine and says when it next comes round", async () => {
    const routine = await make({ trigger: schedule(60) });
    expect(routine.triggers).toHaveLength(1);
    expect(routine.triggers[0]).toMatchObject({ kind: "schedule", enabled: true, describes: "Every hour" });
    expect(routine.nextDueAt).not.toBeNull();
  });

  it("refuses a schedule it cannot keep", async () => {
    expect((await ctx.request("POST", `${base()}/routines`, { name: "Bad", taskTitle: "x", trigger: { kind: "schedule", schedule: { kind: "cron", expression: "not cron", timeZone: "UTC" } } })).status).toBe(400);
    expect((await ctx.request("POST", `${base()}/routines`, { name: "Bad", taskTitle: "x", trigger: { kind: "schedule", schedule: { kind: "cron", expression: "0 9 * * *", timeZone: "Mars/Olympus" } } })).status).toBe(400);
    // And a schedule trigger with no schedule at all.
    expect((await ctx.request("POST", `${base()}/routines`, { name: "Bad", taskTitle: "x", trigger: { kind: "schedule", schedule: null } })).status).toBe(400);
  });

  /** The sweep is what makes a schedule a schedule; everything above it is bookkeeping. */
  it("fires when its time has come, and not before", async () => {
    const routine = await make({ trigger: schedule(60) });
    const triggerId = routine.triggers[0]?.id as string;

    expect(await ctx.services.routines.sweep(new Date())).toEqual({ fired: 0 });
    const [due] = await ctx.db.select({ nextDueAt: routineTriggers.nextDueAt }).from(routineTriggers).where(eq(routineTriggers.id, triggerId));
    const at = new Date((due?.nextDueAt as Date).getTime() + 1000);
    expect(await ctx.services.routines.sweep(at)).toEqual({ fired: 1 });

    const runs = await json<{ items: RoutineRun[] }>("GET", "/routine-runs");
    expect(runs.items[0]).toMatchObject({ outcome: "materialised", trigger: "schedule", triggerId });
  });

  /**
   * A sweep that ran late must not push the schedule later, or an hourly routine drifts by the sweep's own
   * lateness every hour until it is firing at twenty past.
   */
  it("advances from the time that was due, not from when the sweep happened to run", async () => {
    const routine = await make({ trigger: schedule(60) });
    const triggerId = routine.triggers[0]?.id as string;
    const [before] = await ctx.db.select({ nextDueAt: routineTriggers.nextDueAt }).from(routineTriggers).where(eq(routineTriggers.id, triggerId));
    const wasDue = before?.nextDueAt as Date;
    // Swept two minutes late.
    await ctx.services.routines.sweep(new Date(wasDue.getTime() + 120_000));
    const [after] = await ctx.db.select({ nextDueAt: routineTriggers.nextDueAt }).from(routineTriggers).where(eq(routineTriggers.id, triggerId));
    expect((after?.nextDueAt as Date).getTime()).toBe(wasDue.getTime() + 3_600_000);
  });

  /** A routine that was off for a week must not fire a week of catch-up runs when it comes back. */
  it("skips past every time it missed rather than firing them all", async () => {
    const routine = await make({ trigger: schedule(60) });
    const triggerId = routine.triggers[0]?.id as string;
    const [before] = await ctx.db.select({ nextDueAt: routineTriggers.nextDueAt }).from(routineTriggers).where(eq(routineTriggers.id, triggerId));
    const wasDue = before?.nextDueAt as Date;
    // Ten hours later: one firing, and the next due time is in the future.
    const at = new Date(wasDue.getTime() + 10 * 3_600_000);
    expect(await ctx.services.routines.sweep(at)).toEqual({ fired: 1 });
    expect((await json<{ items: RoutineRun[] }>("GET", "/routine-runs")).items).toHaveLength(1);
    const [after] = await ctx.db.select({ nextDueAt: routineTriggers.nextDueAt }).from(routineTriggers).where(eq(routineTriggers.id, triggerId));
    expect((after?.nextDueAt as Date).getTime()).toBeGreaterThan(at.getTime());
  });

  it("does not fire a trigger that is turned off", async () => {
    const routine = await make({ trigger: schedule(60) });
    const triggerId = routine.triggers[0]?.id as string;
    const [due] = await ctx.db.select({ nextDueAt: routineTriggers.nextDueAt }).from(routineTriggers).where(eq(routineTriggers.id, triggerId));
    await ctx.request("PATCH", `${base()}/routines/${routine.id}/triggers/${triggerId}`, { enabled: false });
    expect(await ctx.services.routines.sweep(new Date((due?.nextDueAt as Date).getTime() + 1000))).toEqual({ fired: 0 });
  });

  /**
   * Re-enabling must not fire once for every minute it was off.
   *
   * The due time is backdated first, which is what a week switched off actually leaves behind: without the
   * restart the next sweep would see a time long past and work through it.
   */
  it("restarts the clock when a trigger is turned back on", async () => {
    const routine = await make({ trigger: schedule(60) });
    const triggerId = routine.triggers[0]?.id as string;
    await ctx.request("PATCH", `${base()}/routines/${routine.id}/triggers/${triggerId}`, { enabled: false });
    const longPast = new Date(Date.now() - 7 * 24 * 3_600_000);
    await ctx.db.update(routineTriggers).set({ nextDueAt: longPast }).where(eq(routineTriggers.id, triggerId));

    const back = await json<RoutineTrigger>("PATCH", `/routines/${routine.id}/triggers/${triggerId}`, { enabled: true });
    expect(new Date(back.nextDueAt as string).getTime()).toBeGreaterThan(Date.now());
    // And the next sweep fires once at most, not once for every hour it was off.
    expect(await ctx.services.routines.sweep(new Date())).toEqual({ fired: 0 });
  });

  /**
   * Postgres stores a due time to the microsecond. A JavaScript Date keeps the millisecond only. The sweep
   * must fire a trigger whose stored time has digits that the Date does not keep.
   */
  describe("a due time read back with less precision than it was stored", () => {
    const daily = { kind: "schedule" as const, schedule: { kind: "cron" as const, expression: "15 8 * * *", timeZone: "America/Chicago" } };

    const fireDueAt = async (dueAt: ReturnType<typeof sql>) => {
      const routine = await make({ trigger: daily });
      const triggerId = routine.triggers[0]?.id as string;
      await ctx.db.update(routineTriggers).set({ nextDueAt: dueAt }).where(eq(routineTriggers.id, triggerId));
      const at = new Date();
      const result = await ctx.services.routines.sweep(at);
      const runs = await ctx.db.select().from(routineRuns).where(eq(routineRuns.routineId, routine.id));
      const [after] = await ctx.db.select({ nextDueAt: routineTriggers.nextDueAt }).from(routineTriggers).where(eq(routineTriggers.id, triggerId));
      return { result, runs, after, at };
    };

    const expectFiredOnce = async ({ result, runs, after, at }: Awaited<ReturnType<typeof fireDueAt>>) => {
      expect(result).toEqual({ fired: 1 });
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ outcome: "materialised", trigger: "schedule" });
      expect(runs[0]?.taskId).not.toBeNull();
      const [task] = await ctx.db.select({ id: tasksTable.id }).from(tasksTable).where(eq(tasksTable.id, runs[0]?.taskId as string));
      expect(task).toBeDefined();
      expect(after?.nextDueAt?.getTime()).toBe(nextDueAt(daily.schedule, at)?.getTime());
    };

    it("fires a trigger due with microseconds", async () => {
      await expectFiredOnce(await fireDueAt(sql`now() - interval '5 minutes' + interval '0.000437 seconds'`));
    });

    it("fires a trigger due with milliseconds only", async () => {
      await expectFiredOnce(await fireDueAt(sql`date_trunc('milliseconds', now() - interval '5 minutes')`));
    });
  });

  /** A trigger with a due time and no schedule has no next time. The sweep must take it off the due list. */
  it("takes a due trigger with no schedule off the due list", async () => {
    const routine = await make({ trigger: { kind: "public", schedule: null } });
    const triggerId = routine.triggers[0]?.id as string;
    await ctx.db.update(routineTriggers).set({ nextDueAt: new Date(Date.now() - 60_000) }).where(eq(routineTriggers.id, triggerId));
    expect(await ctx.services.routines.sweep(new Date())).toEqual({ fired: 0 });
    const [after] = await ctx.db.select({ nextDueAt: routineTriggers.nextDueAt }).from(routineTriggers).where(eq(routineTriggers.id, triggerId));
    expect(after?.nextDueAt).toBeNull();
  });

  /** The sweep reads 200 due triggers at a time. Triggers it cannot fire must not keep the others out for ever. */
  it("fires a schedule behind 200 due triggers that have no schedule", async () => {
    const routine = await make({ trigger: schedule(60) });
    const triggerId = routine.triggers[0]?.id as string;
    const stale = new Date(Date.now() - 3_600_000);
    await ctx.db.insert(routineTriggers).values(
      Array.from({ length: 200 }, (_, i) => ({ id: newId(), companyId, routineId: routine.id, kind: "public" as const, enabled: true, schedule: null, nextDueAt: stale, publicId: `stale-${i}-${newId()}`, secretHash: "x" })),
    );
    await ctx.db.update(routineTriggers).set({ nextDueAt: new Date(Date.now() - 60_000) }).where(eq(routineTriggers.id, triggerId));
    await ctx.services.routines.sweep(new Date());
    expect(await ctx.services.routines.sweep(new Date())).toEqual({ fired: 1 });
  });

  /**
   * A trigger whose routine `fire` cannot load throws outside the try block in `fire`. The trigger here names
   * another organization, so the routine is not found, as when the routine is deleted after the select.
   */
  it("fires the next due trigger when one trigger throws", async () => {
    const broken = await make({ trigger: schedule(60) });
    const working = await make({ name: "Evening review", trigger: schedule(60) });
    const brokenTrigger = broken.triggers[0]?.id as string;
    const workingTrigger = working.triggers[0]?.id as string;
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    await ctx.db.update(routineTriggers).set({ companyId: other, nextDueAt: new Date(Date.now() - 120_000) }).where(eq(routineTriggers.id, brokenTrigger));
    await ctx.db.update(routineTriggers).set({ nextDueAt: new Date(Date.now() - 60_000) }).where(eq(routineTriggers.id, workingTrigger));
    expect(await ctx.services.routines.sweep(new Date())).toEqual({ fired: 1 });
    const runs = await ctx.db.select().from(routineRuns).where(eq(routineRuns.routineId, working.id));
    expect(runs).toHaveLength(1);
  });

  it("says it is late when its earliest trigger is due more than 5 minutes ago", async () => {
    const routine = await make({ trigger: schedule(60) });
    const triggerId = routine.triggers[0]?.id as string;
    expect(routine).toMatchObject({ late: false, lateSince: null });
    const dueAt = new Date(Date.now() - 6 * 60_000);
    await ctx.db.update(routineTriggers).set({ nextDueAt: dueAt }).where(eq(routineTriggers.id, triggerId));
    expect(await json<Routine>("GET", `/routines/${routine.id}`)).toMatchObject({ late: true, lateSince: dueAt.toISOString() });
  });

  it("does not say it is late when its trigger is due less than 5 minutes ago", async () => {
    const routine = await make({ trigger: schedule(60) });
    await ctx.db.update(routineTriggers).set({ nextDueAt: new Date(Date.now() - 4 * 60_000) }).where(eq(routineTriggers.id, routine.triggers[0]?.id as string));
    expect(await json<Routine>("GET", `/routines/${routine.id}`)).toMatchObject({ late: false, lateSince: null });
  });

  it("records the schedule-only edit, keeps the old receipt across later edits and never replays it on restore", async () => {
    const routine = await make({ trigger: schedule(60) });
    const path = `/routines/${routine.id}`;
    const triggerId = routine.triggers[0]!.id;
    const five = schedule(5).schedule;
    const ten = schedule(10).schedule;
    const changed = await json<RoutineTrigger>("PATCH", `${path}/triggers/${triggerId}`, { schedule: five });
    expect(changed.schedule).toEqual(five);
    const noop = await json<RoutineTrigger>("PATCH", `${path}/triggers/${triggerId}`, { schedule: five });
    expect(noop.nextDueAt).toEqual(changed.nextDueAt);
    expect(await json("PATCH", path, { schedule: five })).toMatchObject({ revisionCount: 2, triggers: [{ nextDueAt: changed.nextDueAt }] });
    await json("PATCH", path, { schedule: ten });
    await json("POST", `${path}/revisions/2/restore`);
    expect(await json("GET", path)).toMatchObject({ revisionCount: 4, triggers: [{ schedule: ten }] });
    const rows = await ctx.db.select().from(routineRevisions).where(eq(routineRevisions.routineId, routine.id)).orderBy(routineRevisions.revisionNumber);
    expect(rows.map(r => r.definition.scheduleChange)).toEqual([
      undefined, { version: 1, triggerId, before: schedule(60).schedule, after: five },
      { version: 1, triggerId, before: five, after: ten }, undefined,
    ]);
    expect(rows[1]).toMatchObject({ authorKind: "user", authorId: ctx.operator.id, taskId: null });
  });

  it("leaves the clock, instructions and revisions intact when a combined edit fails", async () => {
    const routine = await make({ trigger: schedule(60) });
    const path = `/routines/${routine.id}`;
    const revisions = await json("GET", `${path}/revisions`);
    const invalid = await ctx.request("PATCH", base() + path, { instructions: "Different", schedule: { kind: "cron", expression: "99 * * * *", timeZone: "UTC" } });
    expect(invalid.status).toBe(400);
    expect(await json("GET", path)).toMatchObject({ instructions: routine.instructions, triggers: routine.triggers, revisionCount: 1 });
    await ctx.sql`ALTER TABLE flywheel.routine_revisions ADD CONSTRAINT test_reject_receipt CHECK (summary IS DISTINCT FROM 'reject receipt')`;
    try {
      const rejected = await ctx.request("PATCH", base() + path, { instructions: "Different", schedule: schedule(30).schedule, summary: "reject receipt" });
      expect(rejected.status).toBe(500);
      expect(await json("GET", path)).toMatchObject({ instructions: routine.instructions, triggers: routine.triggers, revisionCount: 1 });
      expect(await json("GET", `${path}/revisions`)).toEqual(revisions);
    } finally {
      await ctx.sql`ALTER TABLE flywheel.routine_revisions DROP CONSTRAINT test_reject_receipt`;
    }
  });

  it("serializes simultaneous edits into a contiguous clock history", async () => {
    const routine = await make({ trigger: schedule(60) });
    const triggerId = routine.triggers[0]!.id;
    const path = `/routines/${routine.id}`;
    const responses = await Promise.all([
      ctx.request("PATCH", base() + path, { schedule: schedule(30).schedule }),
      ctx.request("PATCH", base() + path + `/triggers/${triggerId}`, { schedule: schedule(15).schedule }),
    ]);
    expect(responses.map(r => r.status)).toEqual([200, 200]);
    const rows = await ctx.db.select().from(routineRevisions).where(eq(routineRevisions.routineId, routine.id)).orderBy(routineRevisions.revisionNumber);
    expect(rows).toHaveLength(3);
    const first = rows[1]!.definition.scheduleChange as { before: unknown; after: unknown };
    expect(first.before).toEqual(schedule(60).schedule);
    const current = await json<Routine>("GET", path);
    expect(rows[2]!.definition.scheduleChange).toEqual({ version: 1, triggerId, before: first.after, after: current.triggers[0]!.schedule });
  });

  it("takes effect from the edit when the schedule is changed", async () => {
    const routine = await make({ trigger: { ...schedule(1440), enabled: false } });
    const triggerId = routine.triggers[0]?.id as string;
    const changed = await json<RoutineTrigger>("PATCH", `/routines/${routine.id}/triggers/${triggerId}`, { schedule: { kind: "interval", everyMinutes: 5 }, enabled: true });
    expect(changed.enabled).toBe(true);
    expect(changed.describes).toBe("Every 5 minutes");
    expect(new Date(changed.nextDueAt as string).getTime()).toBeLessThan(Date.now() + 6 * 60_000);
  });
});

/**
 * The public door, which anybody on the internet can reach.
 *
 * Five properties, one test each, and each one verified by removing the line that implements it.
 */
describe("the next fires", () => {
  const chicago = { kind: "schedule" as const, schedule: { kind: "cron" as const, expression: "15 8 * * *", timeZone: "America/Chicago" } };
  type Preview = { items: { at: string; triggerId: string; outcome: string }[] };

  it("lists the next five, each with what the policy does", async () => {
    const routine = await make({ trigger: chicago });
    const preview = await json<Preview>("GET", `/routines/${routine.id}/next-fires`);
    expect(preview.items).toHaveLength(5);
    expect(preview.items.every((item) => item.triggerId === routine.triggers[0]?.id)).toBe(true);
    // Nothing is open, so the first one runs. Each one after it is skipped if the one before is still open.
    expect(preview.items.map((item) => item.outcome)).toEqual(["runs", "skipped_if_open", "skipped_if_open", "skipped_if_open", "skipped_if_open"]);
  });

  it("says the first is skipped while a task it made is open", async () => {
    const routine = await make({ trigger: chicago });
    await json<unknown>("POST", `/routines/${routine.id}/run`);
    const preview = await json<Preview>("GET", `/routines/${routine.id}/next-fires`);
    expect(preview.items[0]?.outcome).toBe("skipped_if_open");
  });

  it("says every one runs with queue_all", async () => {
    const routine = await make({ trigger: chicago, onOverlap: "queue_all" });
    const preview = await json<Preview>("GET", `/routines/${routine.id}/next-fires`);
    expect(preview.items.map((item) => item.outcome)).toEqual(["runs", "runs", "runs", "runs", "runs"]);
  });

  it("says every one is skipped while the routine is off", async () => {
    const routine = await make({ trigger: chicago, enabled: false });
    const preview = await json<Preview>("GET", `/routines/${routine.id}/next-fires`);
    expect(preview.items.map((item) => item.outcome)).toEqual(["off", "off", "off", "off", "off"]);
  });
});

describe("the public trigger", () => {
  const publicTrigger = () => ({ kind: "public" as const, schedule: null });
  const fire = (publicId: string, init: RequestInit = {}) => ctx.app.request(`/api/v1/routine-triggers/public/${publicId}/fire`, { method: "POST", ...init });

  const withPublic = async () => {
    const routine = await make({ trigger: publicTrigger() });
    const trigger = routine.triggers[0] as RoutineTrigger;
    return { routine, trigger, secret: routine.secret as string };
  };

  it("hands the secret over once, with the address to post to", async () => {
    const { routine, trigger, secret } = await withPublic();
    expect(secret).toMatch(/^flywheel_rt_[0-9a-f]{64}$/);
    expect(trigger.publicId).not.toBeNull();
    expect(trigger.publicUrl).toContain(`/api/v1/routine-triggers/public/${trigger.publicId}/fire`);
    // And never again: a read of the routine has the address and no secret anywhere in it.
    const read = await json<Routine>("GET", `/routines/${routine.id}`);
    expect(JSON.stringify(read)).not.toContain(secret);
    expect(JSON.stringify(read)).toContain(trigger.publicId as string);
  });

  it("fires the routine when the secret is right", async () => {
    const { routine, trigger, secret } = await withPublic();
    const res = await fire(trigger.publicId as string, { headers: { authorization: `Bearer ${secret}` } });
    // 202: the work is a task somebody will pick up, not something finished by the time this answers.
    expect(res.status).toBe(202);
    const runs = await json<{ items: RoutineRun[] }>("GET", `/routines/${routine.id}/runs`);
    expect(runs.items[0]).toMatchObject({ outcome: "materialised", trigger: "public" });
  });

  /**
   * A header, and never a URL.
   *
   * A secret in a query string is written to every access log it passes through, kept in browser history and
   * sent onward in a `Referer`. The leak outlives the request by years and nobody involved can see it
   * happen, so the convenient spelling is refused outright.
   */
  it("takes the secret in a header and refuses it in the URL", async () => {
    const { trigger, secret } = await withPublic();
    expect((await fire(trigger.publicId as string, { headers: { "x-flywheel-routine-secret": secret } })).status).toBe(202);
    expect((await ctx.app.request(`/api/v1/routine-triggers/public/${trigger.publicId}/fire?secret=${secret}`, { method: "POST" })).status).toBe(401);
  });

  /**
   * Property 3: the answer never says whether the routine exists.
   *
   * An unknown address, a wrong secret and a disabled trigger answer identically, because anything else is
   * an enumeration tool pointed at a company's internals.
   */
  it("answers a wrong secret, an unknown address and a disabled trigger exactly the same", async () => {
    const { routine, trigger, secret } = await withPublic();
    const wrong = await fire(trigger.publicId as string, { headers: { authorization: "Bearer flywheel_rt_0000" } });
    const unknown = await fire("nosuchaddress", { headers: { authorization: `Bearer ${secret}` } });
    await ctx.request("PATCH", `${base()}/routines/${routine.id}/triggers/${trigger.id}`, { enabled: false });
    const off = await fire(trigger.publicId as string, { headers: { authorization: `Bearer ${secret}` } });

    for (const res of [wrong, unknown, off]) expect(res.status).toBe(401);
    const bodies = await Promise.all([wrong, unknown, off].map((res) => res.text()));
    expect(new Set(bodies).size).toBe(1);
  });

  /** Property 5: a rotated secret is dead at once. There is no grace period, which is the point of rotating. */
  it("kills the previous secret the moment a new one is minted", async () => {
    const { routine, trigger, secret } = await withPublic();
    const rotated = await json<RoutineTrigger & { secret: string }>("POST", `/routines/${routine.id}/triggers/${trigger.id}/rotate-secret`);
    expect(rotated.secret).not.toBe(secret);
    expect((await fire(trigger.publicId as string, { headers: { authorization: `Bearer ${secret}` } })).status).toBe(401);
    expect((await fire(trigger.publicId as string, { headers: { authorization: `Bearer ${rotated.secret}` } })).status).toBe(202);
  });

  /** Property 2: the body is capped, and the cap is checked before the body is read. */
  it("refuses a body larger than the cap", async () => {
    const { trigger, secret } = await withPublic();
    const big = "x".repeat(17 * 1024);
    const res = await fire(trigger.publicId as string, { headers: { authorization: `Bearer ${secret}`, "content-type": "text/plain", "content-length": String(big.length) }, body: big });
    expect(res.status).toBe(413);
  });

  /** Property 4: every fire is counted, per address, and a flood cannot hold its own window open. */
  it("rate-limits one address without touching another", async () => {
    const { trigger, secret } = await withPublic();
    const second = await withPublic();
    const auth = { authorization: `Bearer ${secret}` };
    let refused = 0;
    for (let i = 0; i < 70; i += 1) {
      const res = await fire(trigger.publicId as string, { headers: auth });
      if (res.status === 429) refused += 1;
    }
    expect(refused).toBeGreaterThan(0);
    // The other address is unaffected: the limit is per address, not per door.
    expect((await fire(second.trigger.publicId as string, { headers: { authorization: `Bearer ${second.secret}` } })).status).not.toBe(429);
  });

  /** A test fire proves the address and the secret and creates nothing, which is what makes it safe to press. */
  it("tests the wiring without creating anything", async () => {
    const { routine, trigger } = await withPublic();
    const { run } = await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/triggers/${trigger.id}/test`);
    expect(run).toMatchObject({ outcome: "skipped", trigger: "test", taskId: null });
    expect(run.detail).toContain("nothing was created");
  });

  it("refuses to rotate the secret of a trigger that has none", async () => {
    const routine = await make({ trigger: { kind: "schedule", schedule: { kind: "interval", everyMinutes: 60 } } });
    const triggerId = routine.triggers[0]?.id as string;
    expect((await ctx.request("POST", `${base()}/routines/${routine.id}/triggers/${triggerId}/rotate-secret`)).status).toBe(400);
  });
});

/**
 * P11c D3: a plan's routine is created in the same transaction that hires the team, so a decision that fails
 * half-way leaves neither. The service's `create` opens its own transaction and reads the company and the created
 * row outside it, so the approval path needs this one instead.
 */
describe("routines.createWithin", () => {
  const definition = (over: Partial<RoutineCreate> = {}): RoutineCreate => ({
    name: "Check the cards",
    description: "From the plan the Boss approved.",
    documentIds: [],
    instructions: "Read each card and fix what has changed.",
    taskTitle: "Check the cards: {date}",
    agentId: null,
    projectId: null,
    businessFunctionId: null,
    priority: 0,
    enabled: true,
    skipWhenOpen: true,
    onMissed: "skip",
    skipWhenQuiet: false,
    skills: [],
    trigger: null,
    ...over,
  });

  it("writes the routine, its first revision and its trigger inside the caller's transaction", async () => {
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    const project = (await createProject(ctx, companyId, { key: "OPS", name: "Operations" })) as { id: string };

    const { id } = await ctx.db.transaction((tx) =>
      ctx.services.routines.createWithin(
        tx,
        companyId,
        definition({ agentId: agent.id, projectId: project.id, trigger: { kind: "schedule", schedule: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" }, enabled: true } }),
        { kind: "agent", id: agent.id },
      ),
    );

    const routine = await ctx.services.routines.get(companyId, id);
    expect(routine).toMatchObject({ name: "Check the cards", agentId: agent.id, projectId: project.id, enabled: true, revisionCount: 1 });
    expect(routine.triggers).toHaveLength(1);
    // Task 2 is why this is a sentence rather than the expression.
    expect(routine.triggers[0]?.describes).toBe("Every Monday at 09:00");
    expect(routine.triggers[0]?.nextDueAt).not.toBeNull();
  });

  it("writes nothing when the caller's transaction rolls back", async () => {
    await expect(
      ctx.db.transaction(async (tx) => {
        await ctx.services.routines.createWithin(tx, companyId, definition({ name: "Never born" }), null);
        throw new Error("the caller changed its mind");
      }),
    ).rejects.toThrow(/changed its mind/);
    expect((await ctx.services.routines.list(companyId)).some((routine) => routine.name === "Never born")).toBe(false);
  });

  it("refuses a cadence that can never fire, inside the transaction", async () => {
    await expect(
      ctx.db.transaction((tx) => ctx.services.routines.createWithin(tx, companyId, definition({ trigger: { kind: "schedule", schedule: { kind: "interval", everyMinutes: 0 }, enabled: true } }), null)),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

/**
 * Part 6, Task 6.2: a team from nothing, its lead's key, and an agent that is not the lead.
 *
 * The lead is the one agent the entry hires. The other agent is hired by hand and leads no team.
 */
async function aTeamFromNothing(ctx: TestContext, companyId: string) {
  const made = await ctx.services.solutions.instantiate(companyId, "start-from-nothing", { name: "From nothing", variables: {}, want: "Sort the mail each morning.", harness: { kind: "fake", model: null } }, { kind: "user", id: ctx.operator.id });
  const leadId = made.agentIds[0]!;
  const lead = asAgent((await ctx.services.keys.issueForAgent(companyId, leadId, "test", "standing")).token);
  const other = (await hireAgent(ctx, companyId, { role: "general", name: "Not the lead" })) as { id: string; apiKey: { token: string } };
  return { made, leadId, lead, otherId: other.id, other: asAgent(other.apiKey.token) };
}

describe("the lead of a team creates a routine", () => {
  const weekly = (businessFunctionId: string, agentId: string, over: Record<string, unknown> = {}) => ({
    name: "Weekly summary",
    taskTitle: "Weekly summary: {date}",
    instructions: "Write this week's summary.",
    agentId,
    businessFunctionId,
    trigger: { kind: "schedule", schedule: { kind: "cron", expression: "0 9 * * 1", timeZone: "America/Chicago" }, enabled: true },
    reason: "The person asked for it every Monday.",
    ...over,
  });

  it("answers 201 for the lead, keeps the reason, and fires on the schedule", async () => {
    const { made, leadId, lead } = await aTeamFromNothing(ctx, companyId);
    // The person answers first, so the function runs and nothing holds the routine back.
    await settleSetup(ctx, companyId, made.businessFunctionId, "Write a weekly summary.");
    // Task 9.4: and accepts the plan, which no routine of the function runs before.
    await ctx.db.update(businessFunctions).set({ planAcceptedAt: new Date() }).where(eq(businessFunctions.id, made.businessFunctionId));
    const res = await ctx.request("POST", `${base()}/routines`, weekly(made.businessFunctionId, leadId), lead);
    expect(res.status).toBe(201);
    const routine = (await res.json()) as Created;
    expect(routine).toMatchObject({ agentId: leadId, businessFunctionId: made.businessFunctionId, enabled: true });
    const [row] = await ctx.db.select().from(routinesTable).where(eq(routinesTable.id, routine.id));
    expect(row).toMatchObject({ reason: "The person asked for it every Monday.", createdByKind: "agent", createdById: leadId });

    // The next time is the schedule's own next Monday at 09:00 in Chicago.
    const [trigger] = await ctx.db.select().from(routineTriggers).where(eq(routineTriggers.routineId, routine.id));
    const due = trigger?.nextDueAt as Date;
    const expected = nextDueAt({ kind: "cron", expression: "0 9 * * 1", timeZone: "America/Chicago" }, new Date(due.getTime() - 60_000));
    expect(due.getTime()).toBe(expected?.getTime());

    // Plan 2026-11-24, Part C: the function also has Plan the schedule at 07:00. The test turns off its clock, so the sweep counts only this routine.
    const [kept] = await ctx.db.select({ id: routinesTable.id }).from(routinesTable).where(and(eq(routinesTable.businessFunctionId, made.businessFunctionId), eq(routinesTable.keptKey, "plan-the-schedule")));
    await ctx.db.update(routineTriggers).set({ enabled: false }).where(eq(routineTriggers.routineId, kept!.id));
    // The sweep fires it when it is due, and not before. The run makes a task for the agent it names.
    expect(await ctx.services.routines.sweep(new Date(due.getTime() - 60_000))).toEqual({ fired: 0 });
    expect(await ctx.services.routines.sweep(new Date(due.getTime() + 1_000))).toEqual({ fired: 1 });
    const assigned = await ctx.db.select().from(tasksTable).where(eq(tasksTable.assigneeId, leadId));
    expect(assigned.some((task) => task.title.startsWith("Weekly summary: "))).toBe(true);
  });

  it("answers 403 for an agent that does not lead the function's team", async () => {
    const { made, leadId, other } = await aTeamFromNothing(ctx, companyId);
    const res = await ctx.request("POST", `${base()}/routines`, weekly(made.businessFunctionId, leadId), other);
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("Only the team lead shapes the team's work.");
    // Plan 2026-11-24, Part C: the server's own Plan the schedule is the only routine of the function.
    expect(await ctx.db.select().from(routinesTable).where(and(eq(routinesTable.businessFunctionId, made.businessFunctionId), isNull(routinesTable.keptKey)))).toEqual([]);
  });

  it("answers 201 for a routine the lead gives to an agent it hired", async () => {
    const { made, lead } = await aTeamFromNothing(ctx, companyId);
    await settleSetup(ctx, companyId, made.businessFunctionId, "Write a weekly summary.");
    // Part 9, Task 9.3: nobody is hired before the person accepts the plan. The plan flow has its own tests.
    await ctx.db.update(businessFunctions).set({ planAcceptedAt: new Date() }).where(eq(businessFunctions.id, made.businessFunctionId));
    const hire = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "general", name: "Summary writer", rationale: "The summary repeats each week." }, lead);
    expect(hire.status).toBe(201);
    const hired = ((await hire.json()) as { agent: { id: string; teamId: string | null } }).agent;
    const res = await ctx.request("POST", `${base()}/routines`, weekly(made.businessFunctionId, hired.id), lead);
    expect(res.status).toBe(201);
    expect((await res.json()) as Created).toMatchObject({ agentId: hired.id, businessFunctionId: made.businessFunctionId });
  });

  it("answers 400 for the lead with no reason, no function, or an agent off the team", async () => {
    const { made, leadId, otherId, lead } = await aTeamFromNothing(ctx, companyId);
    const { reason: _reason, ...withoutReason } = weekly(made.businessFunctionId, leadId);
    expect((await ctx.request("POST", `${base()}/routines`, withoutReason, lead)).status).toBe(400);
    expect((await ctx.request("POST", `${base()}/routines`, weekly(made.businessFunctionId, leadId, { businessFunctionId: null }), lead)).status).toBe(400);
    expect((await ctx.request("POST", `${base()}/routines`, weekly(made.businessFunctionId, otherId), lead)).status).toBe(400);
  });

  /** The lead created routines that repeated the install's, because it could not change one or take one away. */
  it("lets the lead read, change, stop and delete its function's routines with a reason, and nobody else", async () => {
    const { made, leadId, other, lead } = await aTeamFromNothing(ctx, companyId);
    const created = (await (await ctx.request("POST", `${base()}/routines`, weekly(made.businessFunctionId, leadId), lead)).json()) as Created;
    const listed = (await (await ctx.request("GET", `${base()}/routines`, undefined, lead)).json()) as { items: Routine[] };
    expect(listed.items.map((routine) => routine.id)).toContain(created.id);

    // A new clock and new words, with the reason on the revision.
    const daily = { kind: "cron", expression: "0 9 * * *", timeZone: "America/Chicago" };
    const task = await createTask(ctx, companyId, { title: "Review frequency", assignee: { kind: "agent", id: leadId } });
    const run = await startRun(ctx, companyId, leadId, task.id);
    const changed = await ctx.request("PATCH", `${base()}/routines/${created.id}`, { instructions: "Write today's summary.", schedule: daily, summary: "The numbers move each day." }, { ...lead, [RUN_ID_HEADER]: run.id });
    expect(changed.status, await changed.clone().text()).toBe(200);
    expect(await changed.json()).toMatchObject({ instructions: "Write today's summary.", triggers: [expect.objectContaining({ schedule: daily })] });
    const [revision] = (await (await ctx.request("GET", `${base()}/routines/${created.id}/revisions`)).json()).items as Array<{ summary: string }>;
    expect(revision!.summary).toBe("The numbers move each day.");

    const rows = await ctx.db.select().from(routineRevisions).where(eq(routineRevisions.routineId, created.id)).orderBy(routineRevisions.revisionNumber);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ authorId: leadId, taskId: task.id, definition: {
      instructions: "Write today's summary.",
      scheduleChange: { version: 1, triggerId: created.triggers[0]!.id, before: created.triggers[0]!.schedule, after: daily },
    } });

    // Stopped, then refused with no reason, and refused for an agent that does not lead.
    expect(await (await ctx.request("PATCH", `${base()}/routines/${created.id}`, { enabled: false, summary: "It moves no number." }, lead)).json()).toMatchObject({ enabled: false });
    expect((await ctx.request("PATCH", `${base()}/routines/${created.id}`, { enabled: true }, lead)).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/routines/${created.id}`, { enabled: true, summary: "x" }, other)).status).toBe(403);
    expect((await ctx.request("DELETE", `${base()}/routines/${created.id}?reason=x`, undefined, other)).status).toBe(403);
    expect((await ctx.request("DELETE", `${base()}/routines/${created.id}`, undefined, lead)).status).toBe(400);

    const gone = await ctx.request("DELETE", `${base()}/routines/${created.id}?reason=${encodeURIComponent("It repeats the daily summary.")}`, undefined, lead);
    expect(gone.status).toBe(204);
    expect(await ctx.db.select().from(routinesTable).where(eq(routinesTable.id, created.id))).toEqual([]);
  });
});

describe("a routine that the server keeps (plan 2026-11-24, Part C)", () => {
  const daily = { kind: "cron", expression: "0 7 * * *", timeZone: "America/Chicago" };
  /** A routine of the lead's function, marked as kept. Task C3 creates these. The test marks one by hand. */
  async function aKeptRoutine() {
    const team = await aTeamFromNothing(ctx, companyId);
    const created = await make({ agentId: team.leadId, businessFunctionId: team.made.businessFunctionId, trigger: { kind: "schedule", schedule: daily, enabled: true } });
    await ctx.db.update(routinesTable).set({ keptKey: "plan-the-schedule" }).where(eq(routinesTable.id, created.id));
    return { ...team, routine: created };
  }

  it("refuses to delete a routine the server keeps, for the person and for the lead", async () => {
    const { lead, routine } = await aKeptRoutine();
    expect((await json<Routine>("GET", `/routines/${routine.id}`)).keptKey).toBe("plan-the-schedule");
    for (const actor of [undefined, lead]) {
      const res = await ctx.request("DELETE", `${base()}/routines/${routine.id}?reason=${encodeURIComponent("It repeats the work.")}`, undefined, actor);
      expect(res.status).toBe(409);
      expect((await res.json()).error.message).toBe("Every business function has this routine. Turn it off to stop it.");
    }
    expect(await ctx.db.select().from(routinesTable).where(eq(routinesTable.id, routine.id))).toHaveLength(1);
  });

  it("lets the person turn it off and change its schedule", async () => {
    const { routine } = await aKeptRoutine();
    expect((await json<Routine>("PATCH", `/routines/${routine.id}`, { enabled: false })).enabled).toBe(false);
    const later = { ...daily, expression: "0 9 * * *" };
    const changed = await json<Routine>("PATCH", `/routines/${routine.id}`, { schedule: later });
    expect(changed.triggers).toEqual([expect.objectContaining({ schedule: later })]);
  });

  it("refuses to remove the last schedule of a kept routine, and removes a schedule when another one stays", async () => {
    const { routine } = await aKeptRoutine();
    const [only] = routine.triggers;
    const refused = await ctx.request("DELETE", `${base()}/routines/${routine.id}/triggers/${only!.id}`);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.message).toBe("This routine needs a schedule. Change the schedule, or turn the routine off.");

    const second = await json<RoutineTrigger>("POST", `/routines/${routine.id}/triggers`, { kind: "schedule", schedule: { kind: "interval", everyMinutes: 60 } });
    expect((await ctx.request("DELETE", `${base()}/routines/${routine.id}/triggers/${only!.id}`)).status).toBe(204);
    expect((await json<Routine>("GET", `/routines/${routine.id}`)).triggers.map((trigger) => trigger.id)).toEqual([second.id]);
  });

  it("gives a routine that nobody keeps no key", async () => {
    expect((await make()).keptKey).toBeNull();
  });
});

describe("the documents of a routine", () => {
  const aDocument = (key: string, body: string) => ctx.services.documents.create(companyId, { ownerKind: "company", ownerId: companyId, key, title: `Title of ${key}`, body }, { kind: "user", id: ctx.operator.id });
  const attachedOf = async (taskId: string) => (await json<{ attachedDocuments: Array<{ id: string; addedBy: unknown }> }>("GET", `/tasks/${taskId}`)).attachedDocuments;

  it("opens a task with the 2 documents of the routine attached, in the order of the routine", async () => {
    const [guide, facts] = [await aDocument("style-guide", "a".repeat(300)), await aDocument("fact-sheet", "b".repeat(200))];
    const routine = await make({ documentIds: [facts.id, guide.id], skipWhenOpen: false });
    expect(routine.documentIds).toEqual([facts.id, guide.id]);
    const { run } = await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`);
    expect(run).toMatchObject({ outcome: "materialised", detail: "" });
    expect(await attachedOf(run.taskId!)).toMatchObject([
      { id: facts.id, addedBy: null },
      { id: guide.id, addedBy: null },
    ]);
  });

  it("opens a task with no attached document when the routine has none", async () => {
    const routine = await make();
    expect(routine.documentIds).toEqual([]);
    const { run } = await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`);
    expect(run.outcome).toBe("materialised");
    expect(await attachedOf(run.taskId!)).toEqual([]);
  });

  it("leaves out a document that someone deleted, and the run says so", async () => {
    const [guide, facts] = [await aDocument("style-guide", "a".repeat(300)), await aDocument("fact-sheet", "b".repeat(200))];
    const routine = await make({ documentIds: [guide.id, facts.id] });
    expect((await ctx.request("DELETE", `${base()}/documents/${guide.id}`)).status).toBe(204);
    const { run } = await json<{ run: RoutineRun }>("POST", `/routines/${routine.id}/run`);
    expect(run).toMatchObject({ outcome: "materialised", detail: "1 document of the routine is deleted. The task does not have it." });
    expect((await attachedOf(run.taskId!)).map((one) => one.id)).toEqual([facts.id]);
  });

  it("writes a revision with the new list when the list changes, and a restore brings the old list back", async () => {
    const [guide, facts] = [await aDocument("style-guide", "a".repeat(300)), await aDocument("fact-sheet", "b".repeat(200))];
    const routine = await make({ documentIds: [guide.id] });
    const changed = await json<Routine>("PATCH", `/routines/${routine.id}`, { documentIds: [facts.id, guide.id] });
    expect(changed).toMatchObject({ documentIds: [facts.id, guide.id], revisionCount: 2 });
    const revisions = (await ctx.db.select().from(routineRevisions).where(eq(routineRevisions.routineId, routine.id))).sort((a, b) => a.revisionNumber - b.revisionNumber);
    expect(revisions.map((revision) => (revision.definition as { documentIds: string[] }).documentIds)).toEqual([[guide.id], [facts.id, guide.id]]);
    const restored = await json<Routine>("POST", `/routines/${routine.id}/revisions/1/restore`);
    expect(restored.documentIds).toEqual([guide.id]);
  });

  it("refuses a document that is not in the organization with 422, and the routine stays as it was", async () => {
    const guide = await aDocument("style-guide", "a".repeat(300));
    const routine = await make({ documentIds: [guide.id] });
    const missing = newId();
    const res = await ctx.request("PATCH", `${base()}/routines/${routine.id}`, { documentIds: [guide.id, missing] });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { details: unknown } }).error.details).toEqual({ field: "documentIds", documentId: missing });
    expect((await json<Routine>("GET", `/routines/${routine.id}`)).documentIds).toEqual([guide.id]);
    expect((await ctx.request("POST", `${base()}/routines`, { name: "Evening", taskTitle: "Evening", documentIds: [missing] })).status).toBe(422);
  });
});
