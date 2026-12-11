import { videoObservations } from "../support/metric-observations";
import { costEvents, newId } from "@hindsight-os/db";
import type { Overview, WaitingQueue } from "@hindsight-os/shared";
import { writeTestDeliverable, aWorkProduct, aWrittenNextTask, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun, UNKNOWN_ID } from "../support/fixtures";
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
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const overview = async () => (await (await ctx.request("GET", `${base()}/overview`)).json()) as Overview;
const person = () => ({ kind: "user" as const, id: ctx.operator.id });
const DAY_MS = 86_400_000;
/** A time a number of days before now, at noon UTC, so two readings of one day stay on that day. */
const daysAgo = (days: number, hour = 12) => {
  const at = new Date(Date.now() - days * DAY_MS);
  at.setUTCHours(hour, 0, 0, 0);
  return at.toISOString();
};

/** A team with one business function and one agent in the team. */
async function aTeam(name: string, slug: string) {
  const agent = (await hireAgent(ctx, companyId, { name: `${name} agent`, title: "T" })) as { id: string };
  const team = await createTeam(ctx, companyId, { name, slug, agentIds: [agent.id] });
  const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: `${name} work`, slug: `${slug}-work` });
  return { team, fn, agentId: agent.id };
}

const aMeasure = (functionId: string, key: string, name: string) =>
  ctx.services.facts.define(companyId, functionId, { key, name, unit: "count", source: "agent", from: "the agent", origin: null, readAtClock: null, timezone: "UTC", settleDays: 0 });

const aReading = (measureId: string, value: number, readAt: string, taskId: string | null = null) =>
  ctx.services.facts.record(companyId, { measureId, taskId, value, dimensions: {}, sampleSize: null, readAt }, null, "agent");

/** One question an agent asks the person, on a task of the function, waiting since the given time. */
async function aQuestion(agentId: string, functionId: string | null, since: string) {
  const task = await ctx.services.tasks.create(
    companyId,
    { title: "Pick one", description: "", status: "in_progress", priority: 0, assignee: { kind: "agent", id: agentId }, parentTaskId: null, projectId: null, dueDate: null, businessFunctionId: functionId },
    person(),
  );
  // A task assigned to an agent takes the agent's function (issue #7). A request under no function needs a task with none.
  if (functionId === null) await ctx.db.execute(`update hindsight_os.tasks set business_function_id = null where id = '${task.id}'`);
  const asked = await ctx.services.interactions.ask(companyId, agentId, task.id, null, {
    kind: "questions",
    title: "Which one?",
    payload: { questions: [{ id: "which", prompt: "Which one?", selectionMode: "single", required: true, options: [], allowOther: true }] },
  });
  await ctx.db.execute(`update hindsight_os.task_interactions set pending_since = '${since}' where id = '${asked.id}'`);
  return task;
}

async function aCost(input: { cents: string; agentId?: string | null; taskId?: string | null; at?: Date; status?: "reported" | "included" | "unpriced" }) {
  await ctx.db.insert(costEvents).values({
    id: newId(),
    companyId,
    agentId: input.agentId ?? null,
    taskId: input.taskId ?? null,
    idempotencyKey: newId(),
    provider: "anthropic",
    model: "test",
    costCents: input.cents,
    status: input.status ?? "reported",
    occurredAt: input.at ?? new Date(),
  });
}

describe("GET .../overview", () => {
  it("characterizes a legacy partial sum when only one video was read on the second day", async () => {
    const yt = await aTeam("Video", "video");
    const views = await aMeasure(yt.fn.id, "views", "Views");
    const first = (await createTask(ctx, companyId, { title: "Vending", businessFunctionId: yt.fn.id })) as { id: string };
    const second = (await createTask(ctx, companyId, { title: "Toll", businessFunctionId: yt.fn.id })) as { id: string };
    for (const row of videoObservations.vending) await aReading(views.id, row.value, row.readAt, first.id);
    await aReading(views.id, videoObservations.toll.value, videoObservations.toll.readAt, second.id);
    expect((await overview()).teams[0]!.mainMeasure).toMatchObject({ latest: { value: 3098 }, previous: { value: 3414 } });
  });

  it("is empty for an organization with no team, and 404 for an unknown one", async () => {
    expect(await overview()).toEqual({ waitingCount: 0, oldestWaitingSince: null, teams: [] });
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN_ID}/overview`)).status).toBe(404);
  });

  it("puts the team with the oldest waiting item first, then the teams with nothing waiting by name", async () => {
    const zeta = await aTeam("Zeta", "zeta");
    const beta = await aTeam("Beta", "beta");
    const alpha = await aTeam("Alpha", "alpha");
    const gamma = await aTeam("Gamma", "gamma");
    await aQuestion(zeta.agentId, zeta.fn.id, daysAgo(1));
    await aQuestion(gamma.agentId, gamma.fn.id, daysAgo(3));
    await aQuestion(gamma.agentId, gamma.fn.id, daysAgo(2));
    const body = await overview();
    expect(body.teams.map((team) => team.slug)).toEqual(["gamma", "zeta", "alpha", "beta"]);
    expect(body.teams.map((team) => team.waitingCount)).toEqual([2, 1, 0, 0]);
    expect(body.teams[0]!.oldestWaitingSince).toBe(daysAgo(3));
    expect(body.teams[2]!.oldestWaitingSince).toBeNull();
    expect(body.teams[2]).toMatchObject({ id: alpha.team.id, name: "Alpha", status: "setting_up" });
    void beta;
  });

  it("counts every waiting item for the organization, a request under no function too", async () => {
    const seo = await aTeam("SEO", "seo");
    await aQuestion(seo.agentId, seo.fn.id, daysAgo(2));
    await aQuestion(seo.agentId, null, daysAgo(4));
    const body = await overview();
    expect(body.waitingCount).toBe(2);
    expect(body.oldestWaitingSince).toBe(daysAgo(4));
    expect(body.teams[0]!.waitingCount).toBe(1);
    // The rail sums the same queue, so the two agree.
    const queue = (await (await ctx.request("GET", `${base()}/waiting`)).json()) as WaitingQueue;
    expect(queue.groups.reduce((total, group) => total + group.questions.length + group.rules.length, 0)).toBe(body.waitingCount);
  });

  it("names no main measure for a team with no measure, and no reading for a measure with no reading", async () => {
    const plain = await aTeam("Plain", "plain");
    const fresh = await aTeam("Fresh", "fresh");
    const clicks = await aMeasure(fresh.fn.id, "clicks", "Clicks");
    const body = await overview();
    expect(body.teams.find((team) => team.id === plain.team.id)!.mainMeasure).toBeNull();
    expect(body.teams.find((team) => team.id === fresh.team.id)!.mainMeasure).toEqual({
      id: clicks.id,
      businessFunctionId: fresh.fn.id,
      businessFunctionName: "Fresh work",
      name: "Clicks",
      unit: "count",
      latest: null,
      previous: null,
      trend: [],
    });
  });

  it("reads the first declared measure of the first function, by day, with the last eight days that have a reading", async () => {
    const seo = await aTeam("SEO", "seo");
    // A function made later is not the team's first, even when its name sorts first.
    const later = await createBusinessFunction(ctx, companyId, { teamId: seo.team.id, name: "A later function", slug: "a-later-function" });
    await aMeasure(later.id, "aaa", "Not the main one");
    const clicks = await aMeasure(seo.fn.id, "zzz-clicks", "Clicks from search");
    await aMeasure(seo.fn.id, "aaa-position", "Average position");
    for (let day = 10; day >= 1; day--) await aReading(clicks.id, 100 + (10 - day) * 10, daysAgo(day));
    // Two readings about the whole function on one day: the newest one counts.
    await aReading(clicks.id, 999, daysAgo(1, 8));
    const measure = (await overview()).teams[0]!.mainMeasure!;
    expect(measure).toMatchObject({ id: clicks.id, name: "Clicks from search", businessFunctionId: seo.fn.id });
    expect(measure.trend).toHaveLength(8);
    expect(measure.trend[0]).toEqual({ value: 120, readAt: daysAgo(8) });
    expect(measure.latest).toEqual({ value: 190, readAt: daysAgo(1) });
    expect(measure.previous).toEqual({ value: 180, readAt: daysAgo(2) });
    expect(measure.trend[7]).toEqual(measure.latest);
  });

  it("sums the readings of each deliverable on one day, as the progress screen does", async () => {
    const yt = await aTeam("Video", "video");
    const views = await aMeasure(yt.fn.id, "views", "Views");
    const one = (await createTask(ctx, companyId, { title: "Video one", businessFunctionId: yt.fn.id })) as { id: string };
    const two = (await createTask(ctx, companyId, { title: "Video two", businessFunctionId: yt.fn.id })) as { id: string };
    await aReading(views.id, 300, daysAgo(1, 9), one.id);
    await aReading(views.id, 500, daysAgo(1, 15), one.id);
    await aReading(views.id, 200, daysAgo(1, 10), two.id);
    const measure = (await overview()).teams[0]!.mainMeasure!;
    expect(measure.latest).toEqual({ value: 700, readAt: daysAgo(1, 15) });
    expect(measure.previous).toBeNull();
  });

  it("counts this month's spend for the team of the task's function, else the team of the agent", async () => {
    const seo = await aTeam("SEO", "seo");
    const video = await aTeam("Video", "video");
    const seoTask = await ctx.services.tasks.create(
      companyId,
      { title: "Article", description: "", status: "todo", priority: 0, assignee: null, parentTaskId: null, projectId: null, dueDate: null, businessFunctionId: seo.fn.id },
      person(),
    );
    const looseTask = (await createTask(ctx, companyId, { title: "Loose" })) as { id: string };
    // The video agent worked on an SEO task. The task's function decides.
    await aCost({ cents: "120.4", agentId: video.agentId, taskId: seoTask.id });
    // No task: the agent's team.
    await aCost({ cents: "30", agentId: video.agentId });
    // A task under no function: the agent's team.
    await aCost({ cents: "5", agentId: seo.agentId, taskId: looseTask.id });
    await aCost({ cents: "0", agentId: seo.agentId, status: "included" });
    await aCost({ cents: "0", agentId: seo.agentId, status: "unpriced" });
    // No agent and no task: no team.
    await aCost({ cents: "1000" });
    // Last month: not this month.
    const lastMonth = new Date();
    lastMonth.setUTCDate(1);
    lastMonth.setUTCDate(0);
    await aCost({ cents: "777", agentId: seo.agentId, at: lastMonth });
    const body = await overview();
    const seoRow = body.teams.find((team) => team.id === seo.team.id)!;
    const videoRow = body.teams.find((team) => team.id === video.team.id)!;
    expect(seoRow).toMatchObject({ spendMonthCents: 125, includedRunsMonth: 1, unpricedRunsMonth: 1 });
    expect(videoRow).toMatchObject({ spendMonthCents: 30, includedRunsMonth: 0, unpricedRunsMonth: 0 });
  });

  it("says a team works while one of its agents has a run in progress, and is paused when every function is paused", async () => {
    const seo = await aTeam("SEO", "seo");
    const video = await aTeam("Video", "video");
    await ctx.request("PATCH", `${base()}/business-functions/${video.fn.id}`, { status: "paused" });
    await startRun(ctx, companyId, seo.agentId, null);
    const body = await overview();
    expect(body.teams.find((team) => team.id === seo.team.id)!.status).toBe("working");
    expect(body.teams.find((team) => team.id === video.team.id)!.status).toBe("paused");
  });

  /**
   * The count is the waiting queue: work items and questions. The rail counts the same queue.
   * A deliverable sent back for a change waits on the agent, so neither counts it.
   */
  it("counts a held deliverable and a question, and no sent-back deliverable", async () => {
    const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;
    const actor = person();
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, actor);
    const fn = await json<{ deliverableTypes: Array<{ id: string; key: string }> }>("GET", `/business-functions/${made.businessFunctionId}`);
    const battlecard = fn.deliverableTypes.find((t) => t.key === "battlecard")!;
    const writer = (await hireAgent(ctx, companyId, { role: "general", name: "Card writer" })) as { id: string; apiKey: { token: string } };
    const run = await startRun(ctx, companyId, writer.id, null);
    const counted = async () => (await json<WaitingQueue>("GET", "/waiting")).groups.reduce((total, group) => total + group.questions.length + group.rules.length, 0);
    const before = await counted();
    await ctx.services.rules.create(companyId, { businessFunctionId: made.businessFunctionId, text: "Hold every card for my approval.", act: "send_out_deliverable" }, actor);
    const stopAt = async (competitor: string) => {
      const { workProduct } = await aWorkProduct(ctx, companyId, { functionId: made.businessFunctionId, typeId: battlecard.id, title: `${competitor} battlecard`, fields: { competitor, "what-changed": "The first card." } });
      await writeTestDeliverable(ctx, companyId, workProduct.id);
      let card = { id: "" };
      for (const toStageKey of ["drafted", "review"]) {
        await aWrittenNextTask(ctx, companyId, workProduct.id);
        card = (await ctx.db.transaction((tx) => ctx.services.stageMoves.moveWithin(tx, { companyId, workProductId: workProduct.id, toStageKey, by: actor }))).openedTask!;
      }
      const refused = await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, boundAgent(writer.apiKey.token, run.id));
      return ((await refused.json()) as { error: { details: { requestId: string } } }).error.details.requestId;
    };
    await stopAt("Mem0");
    const sentBack = await stopAt("Zep");
    await ctx.request("POST", `${base()}/interactions/${sentBack}/request-change`, { note: "Name the price." });
    const queued = await counted();
    expect(queued).toBe(before + 1);
    const body = await overview();
    expect(body.waitingCount).toBe(queued);
    expect(body.teams.reduce((total, team) => total + team.waitingCount, 0)).toBe(queued);
  });
});
