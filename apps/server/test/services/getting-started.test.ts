import { and, asc, eq } from "drizzle-orm";
import { agentApiKeys, businessFunctions, deliverableTypes, functionPathSteps, newId, rules, taskInteractions, tasks, teams, workProducts } from "@hindsightai/db";
import { MeasureDefine, Solution, WATCH_COMPETITORS, type SolutionInstantiated } from "@hindsightai/shared";
import { generateAgentKey } from "../../src/auth/agent-keys";
import { CHECKPOINT_NOT_THE_LEAD, PILOT_COMES_LATER, SCHEDULE_NOT_YET, STEP_TASK_CANCELLED, planTaskIdWithin, refuseScheduleBeforePilotWithin } from "../../src/services/getting-started";
import { setNorthStarWithin } from "../../src/services/north-stars";
import { insertInteraction } from "../../src/repos/interactions";
import { isTerminal } from "../../src/repos/work-products";
import { graphOf, typeOf } from "../../src/services/stage-graph";
import { PLAN_TASK_TITLE } from "../../src/services/setup";
import { ROUTINE_WAITS_FOR_PILOT } from "../../src/services/routines";
import { factOf } from "../../src/services/triggered-tasks";
import { writeTestDeliverable, shownRevision, asAgent, boundAgent, createCompany, hireAgent, startRun, createTask, startPrincipal } from "../support/fixtures";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";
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
  // Legacy fixture for kickoff steps and setup requests created on install.
  ctx = await createLegacyWorkflowContext({}, { databaseSuffix: "getting_started" });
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

/** The same path with a step after the pilot. */
const AFTER_THE_PILOT = Solution.parse({
  ...WITH_A_PATH,
  gettingStarted: [...WITH_A_PATH.gettingStarted, { key: "second-week", goal: "Run the second week of work", enough: "The boss saw the second week.", after: ["pilot"] }],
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
  return ctx.request("POST", "/api/v1/agents/me/north-star/changes", { businessFunctionId: made.businessFunctionId, statement, body: null, measureKeys: ["cards-read"], reason: "The boss named the rivals." }, await leadOn(made, taskId));
}

const leadOf = async (made: SolutionInstantiated) => (await ctx.db.select({ leadAgentId: businessFunctions.leadAgentId }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId)))[0]!.leadAgentId!;

/** The lead's key, with a run on the task. */
async function leadOn(made: SolutionInstantiated, taskId: string) {
  const lead = await leadOf(made);
  const generated = generateAgentKey();
  await ctx.db.insert(agentApiKeys).values({ id: newId(), companyId, agentId: lead, name: "run", purpose: "run", keyPrefix: generated.prefix, keyHash: generated.hash, claims: ["*"] });
  const run = await startRun(ctx, companyId, lead, taskId);
  return boundAgent(generated.token, run.id);
}

/** request_approval with a checkpoint, on the task. */
const approvalFor = (auth: Record<string, string>, taskId: string, checkpoint: string) => ctx.request("POST", "/api/v1/agents/me/approvals", { title: "The first card", rationale: "The boss sees one card.", taskIds: [taskId], checkpoint }, auth);
/** ask_user_questions with a checkpoint, on the task. It does not ask to stop the task. */
const questionsFor = (auth: Record<string, string>, taskId: string, checkpoint: string) =>
  ctx.request("POST", `/api/v1/agents/me/tasks/${taskId}/interactions`, { kind: "questions", title: "Is this the card?", payload: { questions: [{ id: "card", prompt: "Is this the card you want?", options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }], stopsTheTask: false, checkpoint } }, auth);

/** The plan is done, and the first card's task is open. Returns that task. */
async function atTheFirstCard(made: SolutionInstantiated): Promise<string> {
  await confirm(made);
  await finish((await stepRows(made)).plan!.taskId!);
  return (await stepRows(made))["first-card"]!.taskId!;
}

/** The lead asks for the first card's checkpoint, the boss approves, and the step's task is done. */
async function passTheFirstCard(made: SolutionInstantiated) {
  const taskId = (await stepRows(made))["first-card"]!.taskId!;
  const asked = await approvalFor(await leadOn(made, taskId), taskId, "first-card");
  expect(asked.status, await asked.clone().text()).toBe(201);
  await ctx.services.interactions.accept(companyId, ((await asked.json()) as { id: string }).id, {}, boss());
  await finish(taskId);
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
      await passTheFirstCard(made);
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

  // 2 Dec 2026, MYORGA-439: the boss cancelled the first-topics step and the server opened the same step again.
  it("skips a plain step whose task was cancelled, and opens the steps after it", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      await confirm(made);
      await finish((await stepRows(made)).plan!.taskId!);
      const first = (await stepRows(made))["first-card"]!.taskId!;
      await cancel(first);
      const rows = await stepRows(made);
      expect(rows["first-card"]).toMatchObject({ status: "done", taskId: first });
      expect(rows.pilot).toMatchObject({ status: "open" });
      expect((await functionTasks(made)).filter((task) => task.title === "Make one card for the boss to see")).toHaveLength(1);
    }));

  it("lets the lead cancel the task of an open step with no request to the boss, and skips the step", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      await confirm(made);
      await finish((await stepRows(made)).plan!.taskId!);
      const first = (await stepRows(made))["first-card"]!.taskId!;
      const lead = await leadOf(made);
      const result = await ctx.services.heldActs.cancelTask(await startPrincipal(ctx, companyId, lead, first), first, { reason: "The boss wants one pilot." });
      expect(result).toMatchObject({ held: false, request: null });
      expect((await taskOf(first)).status).toBe("cancelled");
      expect((await stepRows(made))["first-card"]!.status).toBe("done");
      expect((await stepRows(made)).pilot).toMatchObject({ status: "open" });
    }));

  it("closes the row of a step the entry no longer has when its task closes, and opens the steps after it", () =>
    withEntry(WITH_A_PATH, async () => {
      const made = await install();
      await confirm(made);
      await finish((await stepRows(made)).plan!.taskId!);
      // A function installed when the entry had one more step: its row and task stay after the entry drops the step.
      const old = (await stepRows(made))["first-card"]!;
      await ctx.db.update(functionPathSteps).set({ stepKey: "first-topics" }).where(eq(functionPathSteps.id, old.id));
      await finish(old.taskId!);
      const rows = await stepRows(made);
      expect(rows["first-topics"]).toMatchObject({ status: "done" });
      expect(rows["first-card"]).toMatchObject({ status: "open" });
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
      await passTheFirstCard(made);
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

  describe("a step with a checkpoint", () => {
    const refusal = `This step ends with the boss. Ask with checkpoint set to first-card, show the boss document, and wait for the answer.`;
    const forTheBoss = "This step ends when you answer the lead's checkpoint request for first-card.";
    const refused = async (taskId: string) => {
      await expect(finish(taskId)).rejects.toThrow(forTheBoss);
      await expect(ctx.db.transaction((tx) => ctx.services.tasks.doneWithin(tx, companyId, taskId, "Done.", boss()))).rejects.toThrow(forTheBoss);
      expect((await taskOf(taskId)).status).not.toBe("done");
    };
    const approveRequestsOn = async (taskId: string) => (await ctx.db.select().from(taskInteractions).where(and(eq(taskInteractions.taskId, taskId), eq(taskInteractions.kind, "approve"))));

    it("refuses done with no checkpoint request, from the boss, the lead and the done path of the server", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        const taskId = await atTheFirstCard(made);
        await refused(taskId);
        await expect(ctx.services.tasks.patch(companyId, taskId, { status: "done", resolution: "Done." }, { kind: "agent", id: await leadOf(made) })).rejects.toThrow(refusal);
        // A step with no checkpoint is done as before.
        expect((await stepRows(made)).plan!.status).toBe("done");
      }));

    it("refuses done while the checkpoint waits, after it is sent back, and after it is rejected", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        const taskId = await atTheFirstCard(made);
        const auth = await leadOn(made, taskId);
        const first = (await (await approvalFor(auth, taskId, "first-card")).json()) as { id: string };
        expect((await stepRows(made))["first-card"]!.checkpointInteractionId).toBe(first.id);
        await refused(taskId);
        await ctx.services.interactions.requestChange(companyId, first.id, { note: "Name the rival in the title." }, boss());
        await refused(taskId);
        // A new checkpoint request on the step takes the place of the old one.
        const second = (await (await questionsFor(auth, taskId, "first-card")).json()) as { id: string };
        expect((await stepRows(made))["first-card"]!.checkpointInteractionId).toBe(second.id);
        const third = (await (await approvalFor(await leadOn(made, taskId), taskId, "first-card")).json()) as { id: string };
        await ctx.services.interactions.reject(companyId, third.id, { reason: "Not this card." }, boss());
        expect((await stepRows(made))["first-card"]!.checkpointInteractionId).toBe(third.id);
        await refused(taskId);
      }));

    it("ends the step after the boss approves the checkpoint", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        await atTheFirstCard(made);
        await passTheFirstCard(made);
        expect((await stepRows(made))["first-card"]!.status).toBe("done");
        expect((await stepRows(made)).pilot).toMatchObject({ status: "open" });
      }));

    it("stops the task on a checkpoint question, and ends the step after the boss answers it", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        const taskId = await atTheFirstCard(made);
        const asked = await questionsFor(await leadOn(made, taskId), taskId, "first-card");
        expect(asked.status, await asked.clone().text()).toBe(201);
        const question = (await asked.json()) as { id: string; payload: { blocksTask: boolean } };
        // The ask said the task goes on. A checkpoint always stops it.
        expect(question.payload.blocksTask).toBe(true);
        await refused(taskId);
        await ctx.services.interactions.respond(companyId, question.id, { answers: [{ questionId: "card", optionIds: ["yes"] }] }, boss());
        await finish(taskId);
        expect((await stepRows(made))["first-card"]!.status).toBe("done");
      }));

    it("refuses the lead's done before a rule's hold asks the boss anything", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        const taskId = await atTheFirstCard(made);
        // The step's task is the review task of a work product, and a rule holds every one that goes out.
        const type = (await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, made.businessFunctionId)))[0]!;
        const wp = await ctx.services.workProducts.create(companyId, { functionId: made.businessFunctionId, typeId: type.id, title: "Card: Zep", fields: { competitor: "Zep" } }, boss());
        await writeTestDeliverable(ctx, companyId, wp.id);
        const graph = (await graphOf(ctx.db, await typeOf(ctx.db, companyId, type.id)))!;
        // The stage before the last: its done sends the card out.
        const review = graph.stages.find((stage) => stage.key === "review")!;
        await ctx.db.update(workProducts).set({ stageId: review.id }).where(eq(workProducts.id, wp.id));
        await ctx.db.update(tasks).set({ workProductId: wp.id, workProductStageId: review.id }).where(eq(tasks.id, taskId));
        await ctx.services.rules.create(companyId, { businessFunctionId: made.businessFunctionId, text: "Hold every card for me.", act: "send_out_deliverable" }, boss());
        await expect(ctx.services.tasks.patch(companyId, taskId, { status: "done", resolution: "Done." }, { kind: "agent", id: await leadOf(made) })).rejects.toThrow(refusal);
        expect(await approveRequestsOn(taskId)).toEqual([]);
        expect((await taskOf(taskId)).status).not.toBe("in_review");
        // Once the boss approves the checkpoint, the same done reaches the rule, which holds it for the boss.
        const asked = (await (await approvalFor(await leadOn(made, taskId), taskId, "first-card")).json()) as { id: string };
        await ctx.services.interactions.accept(companyId, asked.id, {}, boss());
        const held = await ctx.services.tasks.patch(companyId, taskId, { status: "done", resolution: "Done." }, { kind: "agent", id: await leadOf(made) }).catch((err: unknown) => err);
        expect((held as { details?: { code?: string } }).details?.code).toBe("held");
        expect((await approveRequestsOn(taskId)).filter((row) => (row.payload as { effect?: { kind: string } }).effect?.kind === "send_out")).toHaveLength(1);
      }));

    it("refuses request_review before the checkpoint, and says to ask with request_approval", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        const taskId = await atTheFirstCard(made);
        const res = await ctx.request("POST", `/api/v1/agents/me/tasks/${taskId}/request-review`, { summary: "The first card is ready." }, await leadOn(made, taskId));
        expect(res.status).toBe(409);
        expect(await res.text()).toContain("This step ends with the boss. Ask with request_approval and checkpoint set to first-card, show the boss document, and wait for the answer.");
        expect(await approveRequestsOn(taskId)).toEqual([]);
      }));

    it("lets a send-back finish a step's task", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        const taskId = await atTheFirstCard(made);
        expect(await ctx.db.transaction((tx) => ctx.services.tasks.doneWithin(tx, companyId, taskId, "Sent the work back.", boss(), { sentBack: true }))).toBe(true);
        expect((await taskOf(taskId)).status).toBe("done");
      }));

    it("does not count a withdrawn checkpoint request", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        const taskId = await atTheFirstCard(made);
        const auth = await leadOn(made, taskId);
        const asked = (await (await questionsFor(auth, taskId, "first-card")).json()) as { id: string };
        const withdrawn = await ctx.request("POST", `/api/v1/agents/me/interactions/${asked.id}/withdraw`, undefined, auth);
        expect(withdrawn.status, await withdrawn.clone().text()).toBe(200);
        await refused(taskId);
      }));

    it("counts an answer the boss wrote in their own words", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        const taskId = await atTheFirstCard(made);
        const asked = (await (await questionsFor(await leadOn(made, taskId), taskId, "first-card")).json()) as { id: string };
        await ctx.services.interactions.respond(companyId, asked.id, { answers: [{ questionId: "card", optionIds: [], otherText: "Close, but name the rival in the title." }] }, boss());
        await finish(taskId);
        expect((await stepRows(made))["first-card"]!.status).toBe("done");
      }));

    it("refuses a checkpoint from an agent that is not the lead", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        const taskId = await atTheFirstCard(made);
        const other = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { apiKey: { token: string } };
        const asked = await approvalFor(asAgent(other.apiKey.token), taskId, "first-card");
        expect(asked.status).toBe(403);
        expect(await asked.text()).toContain(CHECKPOINT_NOT_THE_LEAD);
        expect((await stepRows(made))["first-card"]!.checkpointInteractionId).toBeNull();
      }));

    it("refuses a checkpoint from the lead on another task, and for a step that is not open", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        const discovery = (await stepRows(made)).discovery!.taskId!;
        const early = await approvalFor(await leadOn(made, discovery), discovery, "first-card");
        expect(early.status).toBe(400);
        expect(await early.text()).toContain("The function has no open getting-started step called first-card.");
        await atTheFirstCard(made);
        const other = await createTask(ctx, companyId, {title:"Check prerequisites", businessFunctionId:made.businessFunctionId,
          assignee:{kind:"agent", id:await leadOf(made)}});
        const asked = await questionsFor(await leadOn(made, other.id), other.id, "first-card");
        expect(asked.status).toBe(400);
        expect(await asked.text()).toContain("Ask for the checkpoint of first-card on the open task of that step.");
        expect((await stepRows(made))["first-card"]!.checkpointInteractionId).toBeNull();
      }));
  });

  describe("the pilot", () => {
    const typeOfFunction = async (made: SolutionInstantiated) => (await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, made.businessFunctionId)))[0]!;
    const card = async (made: SolutionInstantiated, by: { kind: "agent" | "user"; id: string }, competitor = "Zep") =>
      ctx.services.workProducts.create(companyId, { functionId: made.businessFunctionId, typeId: (await typeOfFunction(made)).id, title: `Card: ${competitor}`, fields: { competitor } }, by);
    const codeOf = async (made: Promise<unknown>) => {
      try {
        await made;
        return "made";
      } catch (err) {
        return ((err as { details?: { code?: string } }).details?.code ?? String(err));
      }
    };
    /** The pilot step is open. */
    async function atThePilot(made: SolutionInstantiated) {
      await atTheFirstCard(made);
      await passTheFirstCard(made);
      expect((await stepRows(made)).pilot!.status).toBe("open");
    }
    /**
     * The pilot's work product and its task stand in the stage whose done sends it out. The test puts them there, so
     * the done that follows is the real send-out.
     */
    async function atTheSendOut(made: SolutionInstantiated, workProductId: string) {
      const type = await typeOf(ctx.db, companyId, (await typeOfFunction(made)).id);
      const graph = (await graphOf(ctx.db, type))!;
      const review = graph.stages.find((stage) => stage.key === "review")!;
      const lead = await leadOf(made);
      const task = await ctx.db.transaction((tx) => ctx.services.tasks.createWithin(tx, companyId, { title: "Publish the card", description: "Send it to the sellers.", status: "in_progress", priority: 0, assignee: { kind: "agent", id: lead }, parentTaskId: null, dueDate: null, businessFunctionId: made.businessFunctionId }, null, { silentAssign: true, workProduct: { id: workProductId, stageId: review.id } }));
      await ctx.db.update(workProducts).set({ stageId: review.id }).where(eq(workProducts.id, workProductId));
      return task.id;
    }
    /** The lead marks the task done through its route, on a run of the task. */
    const leadDone = async (made: SolutionInstantiated, taskId: string) => ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${taskId}`, { status: "done", resolution: "The card is ready." }, await leadOn(made, taskId));

    it("refuses work before the pilot step from an agent, from schedule_work and from a scheduled create, and takes the boss's", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        const lead = await leadOf(made);
        expect(await codeOf(card(made, { kind: "agent", id: lead }))).toBe("pilot_not_yet");
        await expect(card(made, { kind: "agent", id: lead })).rejects.toThrow("The team makes no battlecard before the pilot step.");
        const type = await typeOfFunction(made);
        const scheduled = ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId: made.businessFunctionId, typeId: type.id, title: "Card: Zep", fields: { competitor: "Zep" }, source: "agent", by: { kind: "agent", id: lead }, task: { title: "Card: Zep", description: "Watch Zep." }, scheduled: { assignee: { kind: "agent", id: lead }, startsAt: new Date(Date.now() + 86_400_000), goalId: null } }));
        expect(await codeOf(scheduled)).toBe("pilot_not_yet");
        const items = [{ title: "Watch Zep", description: "Read the pages of Zep.", assignee: { kind: "agent", id: lead }, startsAt: new Date(Date.now() + 86_400_000).toISOString() }];
        expect(await codeOf(ctx.services.heldActs.scheduleWork({ companyId, agentId: lead, runId: null } as never, { businessFunctionId: made.businessFunctionId, items } as never))).toBe("pilot_not_yet");
        // The boss's own work product is made.
        expect(await codeOf(card(made, boss()))).toBe("made");
        expect((await ctx.db.select().from(workProducts).where(eq(workProducts.businessFunctionId, made.businessFunctionId)))).toHaveLength(1);
      }));

    it("refuses schedule_work before the pilot even when a rule holds it, so no request reaches the boss", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        const lead = await leadOf(made);
        await ctx.services.rules.create(companyId, { businessFunctionId: made.businessFunctionId, text: "Ask me before an agent changes the schedule.", act: "schedule_work" }, boss());
        const items = [{ title: "Watch Zep", description: "Read the pages of Zep.", assignee: { kind: "agent", id: lead }, startsAt: new Date(Date.now() + 86_400_000).toISOString() }];
        expect(await codeOf(ctx.services.heldActs.scheduleWork({ companyId, agentId: lead, runId: null } as never, { businessFunctionId: made.businessFunctionId, items } as never))).toBe("pilot_not_yet");
        const requests = await ctx.db.select().from(taskInteractions).where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.kind, "approve")));
        expect(requests.filter((row) => (row.payload as { effect?: { kind: string } }).effect?.kind === "schedule_work")).toEqual([]);
      }));

    it("takes one work product during the pilot and refuses a second, also when two come at once", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        await atThePilot(made);
        const lead = await leadOf(made);
        const outcomes = await Promise.all([codeOf(card(made, { kind: "agent", id: lead }, "Zep")), codeOf(card(made, { kind: "agent", id: lead }, "Letta"))]);
        expect(outcomes.sort()).toEqual(["made", "pilot_open"]);
        const [pilot] = await ctx.db.select().from(workProducts).where(eq(workProducts.businessFunctionId, made.businessFunctionId));
        expect((await stepRows(made)).pilot!.workProductId).toBe(pilot!.id);
        await expect(card(made, { kind: "agent", id: lead }, "Mem0")).rejects.toThrow("The team makes one battlecard until the boss approves the pilot.");
        // schedule_work waits until the boss approves the pilot.
        const items = [{ title: "Watch Zep", description: "Read the pages of Zep.", assignee: { kind: "agent", id: lead }, startsAt: new Date(Date.now() + 86_400_000).toISOString() }];
        expect(await codeOf(ctx.services.heldActs.scheduleWork({ companyId, agentId: lead, runId: null } as never, { businessFunctionId: made.businessFunctionId, items } as never))).toBe("pilot_open");
      }));

    it("frees the pilot when its work product is stopped", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        await atThePilot(made);
        const lead = await leadOf(made);
        const first = await card(made, { kind: "agent", id: lead });
        await ctx.services.workProducts.stop(companyId, first.id, { reason: "The rival closed." }, boss());
        expect((await stepRows(made)).pilot!.workProductId).toBeNull();
        const second = await card(made, { kind: "agent", id: lead }, "Letta");
        expect((await stepRows(made)).pilot!.workProductId).toBe(second.id);
      }));

    it("ends the pilot when the boss approves the send-out a rule held, and opens the step after it", () =>
      withEntry(AFTER_THE_PILOT, async () => {
        const made = await install();
        await atThePilot(made);
        const pilot = await card(made, { kind: "agent", id: await leadOf(made) });
        const pilotTask = (await stepRows(made)).pilot!.taskId!;
        // The entry comes with a rule that holds every card.
        await writeTestDeliverable(ctx, companyId, pilot.id);
        const taskId = await atTheSendOut(made, pilot.id);
        const held = await leadDone(made, taskId);
        expect(held.status).toBe(409);
        const requestId = String(((await held.json()) as { error: { details: { requestId: string } } }).error.details.requestId);
        expect((await stepRows(made)).pilot!.status).toBe("open");
        await ctx.services.interactions.accept(companyId, requestId, await shownRevision(ctx, requestId), boss());
        const rows = await stepRows(made);
        expect(rows.pilot!.status).toBe("done");
        expect((await taskOf(pilotTask)).status).toBe("done");
        expect(rows["second-week"]).toMatchObject({ status: "open" });
        const opened = rows["second-week"]!.taskId!;
        // A second accept of the same request changes nothing.
        await ctx.services.interactions.accept(companyId, requestId, await shownRevision(ctx, requestId), boss()).catch(() => undefined);
        const again = await stepRows(made);
        expect(again.pilot!.doneAt).toEqual(rows.pilot!.doneAt);
        expect(again["second-week"]!.taskId).toBe(opened);
        // After the pilot, the work is no longer held to one.
        expect(await codeOf(card(made, { kind: "agent", id: await leadOf(made) }, "Letta"))).toBe("made");
      }));

    it("ends the pilot when its work goes out with no rule to hold it", () =>
      withEntry(AFTER_THE_PILOT, async () => {
        const made = await install();
        await atThePilot(made);
        const pilot = await card(made, { kind: "agent", id: await leadOf(made) });
        // The entry comes with a rule that holds every card. The boss took it away.
        await ctx.db.delete(rules).where(eq(rules.businessFunctionId, made.businessFunctionId));
        const sent = await leadDone(made, await atTheSendOut(made, pilot.id));
        expect(sent.status).toBe(200);
        const rows = await stepRows(made);
        expect(rows.pilot!.status).toBe("done");
        expect(rows["second-week"]).toMatchObject({ status: "open" });
      }));

    it("leaves the pilot open when the boss approves the review of a stage that sends nothing out", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        await atThePilot(made);
        const pilot = await card(made, { kind: "agent", id: await leadOf(made) });
        const type = await typeOf(ctx.db, companyId, (await typeOfFunction(made)).id);
        const graph = (await graphOf(ctx.db, type))!;
        const first = graph.stages.find((stage) => !isTerminal(graph, stage) && stage.key !== "review")!;
        const lead = await leadOf(made);
        const task = await ctx.db.transaction((tx) => ctx.services.tasks.createWithin(tx, companyId, { title: "Draft the card", description: "Write it.", status: "in_review", priority: 0, assignee: { kind: "agent", id: lead }, parentTaskId: null, dueDate: null, businessFunctionId: made.businessFunctionId }, null, { silentAssign: true, workProduct: { id: pilot.id, stageId: first.id } }));
        const request = await insertInteraction(ctx.db, { id: newId(), companyId, taskId: task.id, kind: "approve", status: "pending", title: "Draft the card", payload: { effect: { kind: "complete_task", taskId: task.id } }, requestedByAgentId: lead, sourceRunId: null, idempotencyKey: null, delivery: "not_applicable" });
        await ctx.services.interactions.accept(companyId, request.id, {}, boss());
        expect((await stepRows(made)).pilot!.status).toBe("open");
      }));

    it("refuses a create from a routine during the pilot once the pilot has its work product", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        await atThePilot(made);
        await card(made, { kind: "agent", id: await leadOf(made) });
        const type = await typeOfFunction(made);
        const routine = ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId: made.businessFunctionId, typeId: type.id, title: "Card: Letta", fields: { competitor: "Letta" }, source: "routine", by: { kind: "system", id: "routine" } as never, task: null, scheduled: null }));
        expect(await codeOf(routine)).toBe("pilot_open");
      }));

    it("records the boss's work product as the pilot when the pilot has none, and takes a later one without recording it", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        await atThePilot(made);
        const first = await card(made, boss(), "Zep");
        expect((await stepRows(made)).pilot!.workProductId).toBe(first.id);
        const second = await card(made, boss(), "Letta");
        expect(second.id).not.toBe(first.id);
        expect((await stepRows(made)).pilot!.workProductId).toBe(first.id);
        expect(await codeOf(card(made, { kind: "agent", id: await leadOf(made) }, "Mem0"))).toBe("pilot_open");
      }));

    it("holds only the types the function sends out", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        const type = await typeOfFunction(made);
        await ctx.db.update(deliverableTypes).set({ isDeliverable: false }).where(eq(deliverableTypes.id, type.id));
        expect(await codeOf(card(made, { kind: "agent", id: await leadOf(made) }))).toBe("made");
      }));

    it("refuses on the yes a held schedule that waited while the pilot was open", () =>
      withEntry(WITH_A_PATH, async () => {
        const made = await install();
        await atThePilot(made);
        const lead = await leadOf(made);
        const items = [{ title: "Watch Zep", description: "Read the pages of Zep.", assignee: { kind: "agent", id: lead }, startsAt: new Date(Date.now() + 86_400_000).toISOString() }];
        const task = await ctx.db.transaction((tx) => ctx.services.tasks.createWithin(tx, companyId, { title: "Schedule the cards", description: "Every week.", status: "in_progress", priority: 0, assignee: { kind: "agent", id: lead }, parentTaskId: null, dueDate: null, businessFunctionId: made.businessFunctionId }, null, { silentAssign: true }));
        const request = await insertInteraction(ctx.db, { id: newId(), companyId, taskId: task.id, kind: "approve", status: "pending", title: "Schedule the cards", payload: { effect: { kind: "schedule_work", businessFunctionId: made.businessFunctionId, asks: [{ items }] } }, requestedByAgentId: lead, sourceRunId: null, idempotencyKey: null, delivery: "not_applicable" });
        const answered = await ctx.services.interactions.accept(companyId, request.id, {}, boss());
        expect(answered.result).toMatchObject({ effectState: "failed", effectError: SCHEDULE_NOT_YET });
        expect(await ctx.db.select().from(workProducts).where(eq(workProducts.businessFunctionId, made.businessFunctionId))).toHaveLength(0);
      }));

    it("leaves an entry with no pilot as it was", () =>
      withEntry(Solution.parse({ ...WATCH_COMPETITORS, startingWork: NOTHING_TO_ASK }), async () => {
        const made = await install();
        const lead = await leadOf(made);
        expect(await codeOf(card(made, { kind: "agent", id: lead }, "Zep"))).toBe("made");
        expect(await codeOf(card(made, { kind: "agent", id: lead }, "Letta"))).toBe("made");
      }));
  });

  /**
   * Plan 2026-12-01, task 3.7: the real YouTube entry. The install owes the boss nothing, so the Producer starts on the
   * discovery at once. Each step opens only when the one before it is done.
   */
  describe("the YouTube entry", () => {
    const installYouTube = () => ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Example channel", variables: { team_name: "Media Network" }, harness: { kind: "fake", model: null } }, boss());
    const openSteps = async (made: SolutionInstantiated) => Object.values(await stepRows(made)).filter((row) => row.status === "open").map((row) => row.stepKey);
    const videoType = async (made: SolutionInstantiated) => (await ctx.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, made.businessFunctionId)))[0]!;
    const video = async (made: SolutionInstantiated, topic = "Bees") =>
      ctx.services.workProducts.create(companyId, { functionId: made.businessFunctionId, typeId: (await videoType(made)).id, title: `Why ${topic} matter`, fields: { title: `Why ${topic} matter`, "duration-seconds": 60, resolution: "1080x1920", topic } }, { kind: "agent", id: await leadOf(made) });

    /** The lead asks for the step's checkpoint on its task, the boss says yes, and the task is done. */
    async function pass(made: SolutionInstantiated, key: string) {
      const taskId = (await stepRows(made))[key]!.taskId!;
      await expect(finish(taskId)).rejects.toThrow(`This step ends when you answer the lead's checkpoint request for ${key}.`);
      const asked = await approvalFor(await leadOn(made, taskId), taskId, key);
      expect(asked.status, await asked.clone().text()).toBe(201);
      await ctx.services.interactions.accept(companyId, ((await asked.json()) as { id: string }).id, {}, boss());
      await finish(taskId);
    }

    it("opens the discovery alone at install, then each step after the one before it, up to the pilot", async () => {
      const made = await installYouTube();
      expect(await openSteps(made)).toEqual(["discovery"]);
      const titles = (await functionTasks(made)).map((task) => task.title);
      expect(titles).not.toContain(PLAN_TASK_TITLE);
      const discovery = await taskOf((await stepRows(made)).discovery!.taskId!);
      expect(discovery.title).toBe("Find out with the boss who the channel is for, what the boss wants from it, the kind of video it makes and the channels it should feel like.");
      expect(factOf(discovery.description ?? "", "Skill")).toBe("finding-the-channel-with-the-boss");

      await confirm(made);
      expect(await openSteps(made)).toEqual(["plan"]);
      expect((await taskOf((await stepRows(made)).plan!.taskId!)).title).toBe(PLAN_TASK_TITLE);

      await finish((await stepRows(made)).plan!.taskId!);
      expect(await openSteps(made)).toEqual(["voice-and-look"]);
      expect(factOf((await taskOf((await stepRows(made))["voice-and-look"]!.taskId!)).description ?? "", "Checkpoint")).toBe("show audio, image, ask Which voice and which look do you like?");

      await pass(made, "voice-and-look");
      expect(await openSteps(made)).toEqual(["how-each-stage-is-done"]);
      expect(factOf((await taskOf((await stepRows(made))["how-each-stage-is-done"]!.taskId!)).description ?? "", "Skill")).toBe("changing-how-the-team-works");

      // Issue #13: the sections are the team's own work. The step has no checkpoint, and it ends when the lead marks its task done.
      const stagesTask = (await stepRows(made))["how-each-stage-is-done"]!.taskId!;
      expect(factOf((await taskOf(stagesTask)).description ?? "", "Checkpoint")).toBeNull();
      const marked = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${stagesTask}`, { status: "done", resolution: "Each stage skill has its section." }, await leadOn(made, stagesTask));
      expect(marked.status, await marked.clone().text()).toBe(200);
      // The team picks the pilot's topic itself, so no step asks the boss for topics.
      expect(await openSteps(made)).toEqual(["pilot"]);
      // The pilot is the first video the team may make.
      const pilot = await video(made);
      expect((await stepRows(made)).pilot!.workProductId).toBe(pilot.id);
      // One video until the boss approves the pilot.
      await expect(video(made, "Ants")).rejects.toThrow("The team makes one video until the boss approves the pilot.");
    });

    it("runs no routine of the install before the boss approves the pilot, and runs them after", async () => {
      const made = await installYouTube();
      // The plan is accepted, so only the pilot holds the routines.
      await ctx.db.update(businessFunctions).set({ planAcceptedAt: new Date() }).where(eq(businessFunctions.id, made.businessFunctionId));
      const review = (await ctx.services.routines.list(companyId)).find((routine) => routine.name === "Results review")!;
      expect(await ctx.services.routines.runNow(companyId, review.id, boss())).toMatchObject({ outcome: "skipped", detail: ROUTINE_WAITS_FOR_PILOT("Example channel") });
      await ctx.db.insert(functionPathSteps).values({ id: newId(), companyId, businessFunctionId: made.businessFunctionId, stepKey: "pilot", status: "done", doneAt: new Date() });
      expect(await ctx.services.routines.runNow(companyId, review.id, boss())).toMatchObject({ outcome: "materialised" });
    });

    it("leaves a channel installed before the path alone: its videos, its schedule and its routines run", async () => {
      const made = await installYouTube();
      await ctx.db.update(businessFunctions).set({ planAcceptedAt: new Date() }).where(eq(businessFunctions.id, made.businessFunctionId));
      // Installed before the getting-started path existed: the function has no row of any step.
      await ctx.db.delete(functionPathSteps).where(eq(functionPathSteps.businessFunctionId, made.businessFunctionId));
      await expect(video(made)).resolves.toBeTruthy();
      await expect(video(made, "Ants")).resolves.toBeTruthy();
      // schedule_work passes the pilot check.
      await expect(refuseScheduleBeforePilotWithin(ctx.db, companyId, made.businessFunctionId)).resolves.toBeUndefined();
      const review = (await ctx.services.routines.list(companyId)).find((routine) => routine.name === "Results review")!;
      expect(await ctx.services.routines.runNow(companyId, review.id, boss())).toMatchObject({ outcome: "materialised" });
      expect(await stepRows(made)).toEqual({});
    });

    it("refuses a video from an agent before the pilot step", async () => {
      const made = await installYouTube();
      await expect(video(made)).rejects.toThrow("The team makes no video before the pilot step.");
      await confirm(made);
      await finish((await stepRows(made)).plan!.taskId!);
      await expect(video(made)).rejects.toThrow("The team makes no video before the pilot step.");
      expect(await ctx.db.select().from(workProducts).where(eq(workProducts.businessFunctionId, made.businessFunctionId))).toHaveLength(0);
    });
  });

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
