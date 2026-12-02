import { and, asc, eq } from "drizzle-orm";
import { agentApiKeys, businessFunctions, functionPathSteps, newId, tasks, teams } from "@hindsight-os/db";
import { MeasureDefine, Solution, WATCH_COMPETITORS, type SolutionInstantiated } from "@hindsight-os/shared";
import { generateAgentKey } from "../../src/auth/agent-keys";
import { PILOT_COMES_LATER, STEP_TASK_CANCELLED, planTaskIdWithin } from "../../src/services/getting-started";
import { setNorthStarWithin } from "../../src/services/north-stars";
import { PLAN_TASK_TITLE } from "../../src/services/setup";
import { factOf } from "../../src/services/triggered-tasks";
import { boundAgent, createCompany, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { withEntry } from "../support/held-start";

/**
 * Part 3, Task 3.4: a new function works through the getting-started steps of its entry, and the plan is one of them.
 *
 * The entry here is watch-competitors with nothing to ask and a path of four steps: the discovery, the plan, one step
 * and the pilot. It keeps its key, because its skills are found by the key.
 */
let ctx: TestContext;
let companyId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "getting_started" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const boss = () => ({ kind: "user" as const, id: ctx.operator.id });

const NOTHING_TO_ASK = { ...WATCH_COMPETITORS.startingWork, asks: [], connections: [] };

const WITH_A_PATH = Solution.parse({
  ...WATCH_COMPETITORS,
  startingWork: NOTHING_TO_ASK,
  gettingStarted: [
    { key: "discovery", goal: "Find out with the boss which rivals matter", enough: "The boss confirmed the north star.", kind: "discovery", skill: "what-is-normal-in-watching-competitors" },
    { key: "plan", goal: "Write the plan", enough: "The boss accepted the plan and the team is hired.", after: ["discovery"], kind: "plan" },
    { key: "first-card", goal: "Make one card for the boss to see", enough: "The boss saw one card and said yes.", after: ["plan"], checkpoint: { shows: ["document"], asks: "Is this the card you want?" } },
    { key: "pilot", goal: "Run the first week of work", enough: "The boss approved the first week.", after: ["first-card"], kind: "pilot" },
  ],
});

const install = () => ctx.services.solutions.instantiate(companyId, WATCH_COMPETITORS.key, { name: "Battlecards", variables: {}, harness: { kind: "fake", model: null } }, boss());

const functionTasks = (made: SolutionInstantiated) => ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, made.businessFunctionId))).orderBy(asc(tasks.createdAt), asc(tasks.id));
const stepRows = async (made: SolutionInstantiated) => Object.fromEntries((await ctx.db.select().from(functionPathSteps).where(eq(functionPathSteps.businessFunctionId, made.businessFunctionId))).map((row) => [row.stepKey, row]));
const taskOf = async (id: string) => (await ctx.db.select().from(tasks).where(eq(tasks.id, id)))[0]!;

/** The boss confirms a north star on the function's first measure. */
async function confirm(made: SolutionInstantiated) {
  const declared = await ctx.services.facts.listMeasures(companyId, made.businessFunctionId);
  const measureKey = declared[0]?.key ?? (await ctx.services.facts.define(companyId, made.businessFunctionId, MeasureDefine.parse({ key: "cards-read", name: "Cards read", source: "agent", from: "An agent of the team" }))).key;
  await ctx.services.northStars.set(companyId, made.businessFunctionId, { statement: "Sellers win more deals against the rivals.", body: null, measureKeys: [measureKey] }, boss());
}

/** The lead proposes a north star through its tool, on a run of the task. */
async function propose(made: SolutionInstantiated, taskId: string, statement: string) {
  const [fn] = await ctx.db.select({ leadAgentId: businessFunctions.leadAgentId }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
  const generated = generateAgentKey();
  await ctx.db.insert(agentApiKeys).values({ id: newId(), companyId, agentId: fn!.leadAgentId!, name: "run", purpose: "run", keyPrefix: generated.prefix, keyHash: generated.hash, claims: ["*"] });
  const run = await startRun(ctx, companyId, fn!.leadAgentId!, taskId);
  return ctx.request("POST", "/api/v1/agents/me/north-star/changes", { businessFunctionId: made.businessFunctionId, statement, body: null, measureKeys: ["cards-read"], reason: "The boss named the rivals." }, boundAgent(generated.token, run.id));
}

const cardsRead = (made: SolutionInstantiated) => ctx.services.facts.define(companyId, made.businessFunctionId, MeasureDefine.parse({ key: "cards-read", name: "Cards read", source: "agent", from: "An agent of the team" }));

const finish = (taskId: string) => ctx.services.tasks.patch(companyId, taskId, { status: "done", resolution: "Done." }, boss());
const cancel = (taskId: string) => ctx.services.tasks.patch(companyId, taskId, { status: "cancelled", resolution: "Not needed." }, boss());

describe("the getting-started steps of a function", () => {
  it("opens only the discovery at install", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      const open = await functionTasks(made);
      expect(open.map((task) => task.title)).toEqual(["Find out with the boss which rivals matter"]);
      const rows = await stepRows(made);
      expect(Object.keys(rows)).toEqual(["discovery"]);
      expect(rows.discovery).toMatchObject({ status: "open", taskId: open[0]!.id });
      expect(made.taskIds).toEqual([open[0]!.id]);
      const description = open[0]!.description ?? "";
      expect(factOf(description, "Goal")).toBe("Find out with the boss which rivals matter");
      expect(factOf(description, "Enough when")).toBe("The boss confirmed the north star.");
      expect(factOf(description, "Skill")).toBe("what-is-normal-in-watching-competitors");
    }));

  it("leaves the discovery open when its task is done, and opens the plan when the boss confirms the north star", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      const discovery = (await stepRows(made)).discovery!;
      await finish(discovery.taskId!);
      expect((await stepRows(made)).discovery!.status).toBe("open");
      expect((await functionTasks(made)).map((task) => task.title)).not.toContain(PLAN_TASK_TITLE);

      await confirm(made);
      const rows = await stepRows(made);
      expect(rows.discovery!.status).toBe("done");
      expect(rows.plan).toMatchObject({ status: "open" });
      expect((await taskOf(rows.plan!.taskId!)).title).toBe(PLAN_TASK_TITLE);
    }));

  it("closes the discovery task when the boss confirms the north star while it is open", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      const discovery = (await stepRows(made)).discovery!;
      await confirm(made);
      expect((await taskOf(discovery.taskId!)).status).toBe("done");
      expect((await stepRows(made)).plan).toBeDefined();
    }));

  it("opens the plan when the boss approves the north star the lead proposed", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      await cardsRead(made);
      const discovery = (await stepRows(made)).discovery!;
      const proposed = await propose(made, discovery.taskId!, "Sellers win more deals.");
      expect(proposed.status, await proposed.clone().text()).toBe(202);
      expect((await stepRows(made)).plan).toBeUndefined();
      const { request } = (await proposed.json()) as { request: { id: string } };
      await ctx.services.interactions.accept(companyId, request.id, {}, boss());
      expect((await stepRows(made)).discovery!.status).toBe("done");
      expect((await stepRows(made)).plan).toMatchObject({ status: "open" });
    }));

  it("gives the plan task today's facts, what the discovery found, and the pilot fact", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      // The lead writes a document of the function during the discovery.
      await ctx.db.transaction((tx) => ctx.services.documents.upsertWithin(tx, companyId, { ownerKind: "pipeline", ownerId: made.pipelineId, key: "competitor-list", title: "Competitor list", body: "# Competitor list\n\nMem0, Zep and Letta.\n", summary: "The rivals the boss named." }, boss()));
      // And one it creates for the first time.
      await ctx.services.documents.create(companyId, { ownerKind: "pipeline", ownerId: made.pipelineId, key: "rival-notes", title: "Rival notes", body: "# Rival notes\n\nWhat the boss said about each rival.\n", summary: "Notes from the discovery." }, boss());
      await confirm(made);
      const plan = await taskOf((await stepRows(made)).plan!.taskId!);
      const description = plan.description ?? "";
      expect(plan.title).toBe(PLAN_TASK_TITLE);
      expect(description).toContain('- Answers document: "What the boss told the team"');
      expect(description).toContain("- Roles you can hire with roleKey:");
      expect(description).toContain("- Skill: researching-before-the-plan");
      expect(description).toContain("- Skill: writing-the-north-star");
      expect(description.trimEnd().endsWith("- Skill: writing-the-first-plan")).toBe(true);
      expect(factOf(description, "Pilot")).toBe(PILOT_COMES_LATER);
      expect(factOf(description, "The north star the boss confirmed in the discovery")).toBe("Sellers win more deals against the rivals.");
      // The documents the install wrote and nobody revised are not listed.
      expect(description).toContain("- Documents you wrote in the discovery. Read them before you write the plan:\n  - Competitor list (competitor-list)\n  - Rival notes (rival-notes)\n- ");
    }));

  it("opens the steps after a done step once, however many times its task is done", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      await confirm(made);
      const planTaskId = (await stepRows(made)).plan!.taskId!;
      await finish(planTaskId);
      // A second done on the same task, by the patch and by the setup path, opens nothing more.
      await ctx.services.tasks.patch(companyId, planTaskId, { status: "todo" }, boss());
      await finish(planTaskId);
      await ctx.db.transaction((tx) => ctx.services.tasks.doneWithin(tx, companyId, planTaskId, "Done again.", boss()));
      const rows = await stepRows(made);
      expect(rows.plan!.status).toBe("done");
      expect(rows["first-card"]).toMatchObject({ status: "open" });
      expect((await functionTasks(made)).filter((task) => task.title === "Make one card for the boss to see")).toHaveLength(1);
      const step = await taskOf(rows["first-card"]!.taskId!);
      expect(factOf(step.description ?? "", "Checkpoint")).toBe("show document, ask Is this the card you want?");
      expect(factOf(step.description ?? "", "Skill")).toBe("starting-and-ending-a-task");
      expect(rows.pilot).toBeUndefined();
    }));

  it("leaves the pilot open when its task is done", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      await confirm(made);
      await finish((await stepRows(made)).plan!.taskId!);
      await finish((await stepRows(made))["first-card"]!.taskId!);
      const pilot = (await stepRows(made)).pilot!;
      expect(pilot.status).toBe("open");
      await finish(pilot.taskId!);
      expect((await stepRows(made)).pilot!.status).toBe("open");
    }));

  it("opens a new task for a step whose task was cancelled, and says so", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      const first = (await stepRows(made)).discovery!.taskId!;
      await cancel(first);
      const row = (await stepRows(made)).discovery!;
      expect(row.status).toBe("open");
      expect(row.taskId).not.toBe(first);
      const again = await taskOf(row.taskId!);
      expect(again).toMatchObject({ title: "Find out with the boss which rivals matter", status: "todo" });
      expect(factOf(again.description ?? "", "Earlier task")).toBe(STEP_TASK_CANCELLED);
    }));

  it("sends the same north star to the boss while the discovery is open, and the boss's yes ends the discovery", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      await cardsRead(made);
      // A north star is active already. That alone does not end the discovery.
      await ctx.db.transaction((tx) => setNorthStarWithin(tx, companyId, made.businessFunctionId, { statement: "Sellers win more deals.", body: null, measureKeys: ["cards-read"] }, boss()));
      const discovery = (await stepRows(made)).discovery!;
      expect(discovery.status).toBe("open");
      const proposed = await propose(made, discovery.taskId!, "Sellers win more deals.");
      expect(proposed.status, await proposed.clone().text()).toBe(202);
      const { request } = (await proposed.json()) as { request: { id: string } };
      expect((await stepRows(made)).discovery!.status).toBe("open");
      await ctx.services.interactions.accept(companyId, request.id, {}, boss());
      expect((await stepRows(made)).discovery!.status).toBe("done");
      expect((await stepRows(made)).plan).toMatchObject({ status: "open" });
    }));

  it("opens a new task for a plain step whose task was cancelled", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      await confirm(made);
      await finish((await stepRows(made)).plan!.taskId!);
      const first = (await stepRows(made))["first-card"]!.taskId!;
      await cancel(first);
      const row = (await stepRows(made))["first-card"]!;
      expect(row.status).toBe("open");
      expect(row.taskId).not.toBe(first);
      const again = await taskOf(row.taskId!);
      expect(again).toMatchObject({ title: "Make one card for the boss to see", status: "todo" });
      expect(factOf(again.description ?? "", "Earlier task")).toBe(STEP_TASK_CANCELLED);
    }));

  it("opens no second task when a done discovery or pilot task is cancelled", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      const discovery = (await stepRows(made)).discovery!.taskId!;
      await finish(discovery);
      await cancel(discovery);
      expect((await stepRows(made)).discovery).toMatchObject({ status: "open", taskId: discovery });
      expect((await functionTasks(made)).filter((task) => task.title === "Find out with the boss which rivals matter")).toHaveLength(1);

      await confirm(made);
      await finish((await stepRows(made)).plan!.taskId!);
      await finish((await stepRows(made))["first-card"]!.taskId!);
      const pilot = (await stepRows(made)).pilot!.taskId!;
      await finish(pilot);
      await cancel(pilot);
      expect((await stepRows(made)).pilot).toMatchObject({ status: "open", taskId: pilot });
      expect((await functionTasks(made)).filter((task) => task.title === "Run the first week of work")).toHaveLength(1);
    }));

  it("keeps a cancelled step task while the function has no lead, and opens the step when the team gets one", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      const [team] = await ctx.db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.id, made.teamId));
      const lead = team!.leadAgentId!;
      await ctx.db.update(businessFunctions).set({ leadAgentId: null }).where(eq(businessFunctions.id, made.businessFunctionId));
      await ctx.db.update(teams).set({ leadAgentId: null }).where(eq(teams.id, made.teamId));
      const first = (await stepRows(made)).discovery!.taskId!;
      await cancel(first);
      expect((await stepRows(made)).discovery!.taskId).toBe(first);
      expect(await functionTasks(made)).toHaveLength(1);

      await ctx.services.teams.patch(companyId, made.teamId, { leadAgentId: lead });
      const row = (await stepRows(made)).discovery!;
      expect(row.taskId).not.toBe(first);
      const again = await taskOf(row.taskId!);
      expect(again).toMatchObject({ assigneeId: lead, status: "todo" });
      expect(factOf(again.description ?? "", "Earlier task")).toBe(STEP_TASK_CANCELLED);
    }));

  it("passes the plan step of a function with no pipeline, and opens the steps after it", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      await ctx.db.update(businessFunctions).set({ pipelineId: null }).where(eq(businessFunctions.id, made.businessFunctionId));
      await confirm(made);
      const rows = await stepRows(made);
      expect(rows.plan).toMatchObject({ status: "done", taskId: null });
      expect(rows["first-card"]).toMatchObject({ status: "open" });
      expect((await functionTasks(made)).map((task) => task.title)).not.toContain(PLAN_TASK_TITLE);
    }));

  it("finds the plan task through its step after the plan task was cancelled and opened again", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      await confirm(made);
      const first = (await stepRows(made)).plan!.taskId!;
      await cancel(first);
      const again = (await stepRows(made)).plan!.taskId!;
      expect(again).not.toBe(first);
      const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
      expect(await planTaskIdWithin(ctx.db, companyId, fn!)).toBe(again);
      // A function from before the steps has no row, so its plan task is found by its title.
      await ctx.db.delete(functionPathSteps).where(eq(functionPathSteps.businessFunctionId, made.businessFunctionId));
      expect(await planTaskIdWithin(ctx.db, companyId, fn!)).toBe(again);
    }));

  it("opens the plan task as before for an entry with no path", () =>
    withEntry(Solution.parse({ ...WATCH_COMPETITORS, startingWork: NOTHING_TO_ASK }), async () => {
      const made = await install();
      const open = await functionTasks(made);
      expect(open.map((task) => task.title)).toEqual([PLAN_TASK_TITLE]);
      const rows = await stepRows(made);
      expect(Object.keys(rows)).toEqual(["plan"]);
      expect(rows.plan).toMatchObject({ status: "open", taskId: open[0]!.id });
      const description = open[0]!.description ?? "";
      expect(factOf(description, "Pilot")).toBeNull();
      expect(factOf(description, "Goal")).toBeNull();
      expect(description.split("\n")[0]).toBe('- Answers document: "What the boss told the team"');
      await finish(open[0]!.id);
      expect((await stepRows(made)).plan!.status).toBe("done");
      expect(await functionTasks(made)).toHaveLength(1);
    }));
});
