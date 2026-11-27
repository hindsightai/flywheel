import { businessFunctions, experiments, tasks, teams } from "@hindsight-os/db";
import { MeasureDefine, ReadingRecord } from "@hindsight-os/shared";
import { eq } from "drizzle-orm";
import { expectFactLines } from "../support/fact-lines";
import { aWorkProduct, createBusinessFunction, createCompany, createTask, createTeam, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "experimentsservice" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const DAY_MS = 86_400_000;
const today = () => new Date().toISOString().slice(0, 10);
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

/**
 * A team of one agent with a function that tracks one type. The type has a choice field and a field that is no choice.
 * `tests` is the trait that turns testing on. `choice` names the choice field, or null for a type with none.
 */
async function aFunction(options: { tests: boolean; choice: string | null }) {
  const agent = (await hireAgent(ctx, companyId, { role: "general", name: "Analyst" })) as { id: string };
  const team = await createTeam(ctx, companyId, { name: "Search", slug: "search", agentIds: [agent.id] });
  const fn = await createBusinessFunction(ctx, companyId, {
    teamId: team.id,
    name: "Search",
    slug: "search",
    deliverableTypes: [
      {
        key: "page",
        label: "Page",
        fields: [{ name: "title", kind: "text", required: true }, ...(options.choice ? [{ name: options.choice, kind: "text", choice: true }] : []), { name: "topic", kind: "text" }],
      },
    ],
  });
  await ctx.services.facts.define(companyId, fn.id, MeasureDefine.parse({ key: "clicks-a-page", name: "Clicks a page", source: "agent", from: "An agent of the team" }));
  await ctx.db.update(businessFunctions).set({ hasArms: options.tests }).where(eq(businessFunctions.id, fn.id));
  return { agentId: agent.id, fn, typeId: fn.deliverableTypes[0]!.id };
}
const aTestingFunction = (over: { choice?: string } = {}) => aFunction({ tests: true, choice: over.choice ?? "page-kind" });
const aFunctionThatDoesNotTest = () => aFunction({ tests: false, choice: "page-kind" });

const aTest = (over: Record<string, unknown> = {}) => ({
  question: "Which kind of page wins clicks",
  choiceField: "page-kind",
  values: ["comparison", "topic"] as [string, string],
  measureKey: "clicks-a-page",
  expected: "Comparison pages get more clicks a page",
  reviewOn: inDays(28),
  ...over,
});
const start = (setup: { agentId: string; fn: { id: string } }, input = aTest()) => ctx.services.experiments.start(companyId, setup.agentId, setup.fn.id, input);

/**
 * A page of the given kind, and one reading of its clicks. `secondsAgo` places the reading. The default keeps it
 * a few seconds back, so it falls on the start day even just after midnight.
 */
async function aPageRead(setup: { agentId: string; fn: { id: string }; typeId: string }, kind: string, clicks: number, n: number, secondsAgo = n + 1) {
  const { task } = await aWorkProduct(ctx, companyId, { functionId: setup.fn.id, typeId: setup.typeId, title: `${kind} ${n}`, fields: { title: `${kind} ${n}`, "page-kind": kind }, task: {} });
  await aReading(setup, task!.id, clicks, secondsAgo);
  return task!.id;
}
const aReading = (setup: { agentId: string }, taskId: string, clicks: number, secondsAgo: number) =>
  ctx.services.facts.recordReading(companyId, ReadingRecord.parse({ measureKey: "clicks-a-page", value: clicks, taskId, readAt: new Date(Date.now() - 1000 * secondsAgo).toISOString() }), { kind: "agent", id: setup.agentId });

describe("a test the team runs", () => {
  it("starts a test on a choice field, with two values and a day to read it", async () => {
    const setup = await aTestingFunction();
    const e = await start(setup);
    expect(e).toMatchObject({ status: "running", startedAt: today(), choiceField: "page-kind", values: ["comparison", "topic"], reviewOn: inDays(28), result: null, keptValue: null, createdByAgentId: setup.agentId });
  });

  it("refuses a test when the function does not test", async () => {
    const setup = await aFunctionThatDoesNotTest();
    await expect(start(setup)).rejects.toThrow("This function does not test. The person turns testing on in the function's settings.");
  });

  it("refuses a decision when the person turned testing off", async () => {
    const setup = await aTestingFunction();
    const e = await start(setup);
    await ctx.db.update(businessFunctions).set({ hasArms: false }).where(eq(businessFunctions.id, setup.fn.id));
    await expect(ctx.services.experiments.decide(companyId, setup.agentId, e.id, { decision: "dropped", result: "No difference." })).rejects.toThrow("This function does not test. The person turns testing on in the function's settings.");
  });

  it("refuses a field that is not a choice of the deliverable type", async () => {
    const setup = await aTestingFunction();
    await expect(start(setup, aTest({ choiceField: "topic" }))).rejects.toThrow("Name a choice field of the deliverable type.");
    await expect(start(setup, aTest({ choiceField: "nothing-here" }))).rejects.toThrow("Name a choice field of the deliverable type.");
  });

  it("refuses a measure the function does not report, and a review day that is not after today", async () => {
    const setup = await aTestingFunction();
    await expect(start(setup, aTest({ measureKey: "subscribers" }))).rejects.toThrow("This function reports no number called subscribers.");
    await expect(start(setup, aTest({ reviewOn: today() }))).rejects.toThrow("Choose a review day after today.");
  });

  it("refuses an agent that works for another team", async () => {
    const setup = await aTestingFunction();
    const other = (await hireAgent(ctx, companyId, { role: "general", name: "Outsider" })) as { id: string };
    await createTeam(ctx, companyId, { name: "Other", slug: "other", agentIds: [other.id] });
    await expect(ctx.services.experiments.start(companyId, other.id, setup.fn.id, aTest())).rejects.toThrow("This function is not the work of your team.");
  });

  it("refuses a second running test on the same choice", async () => {
    const setup = await aTestingFunction();
    await start(setup);
    await expect(start(setup, aTest({ values: ["guide", "topic"] }))).rejects.toThrow("A test on page-kind is already running.");
  });

  it("decides a test with its result, and an extension needs a new day", async () => {
    const setup = await aTestingFunction();
    const e = await start(setup);
    const review = await createTask(ctx, companyId, { title: "Read the page test" });
    await ctx.db.update(experiments).set({ reviewTaskId: (review as { id: string }).id }).where(eq(experiments.id, e.id));
    await expect(ctx.services.experiments.decide(companyId, setup.agentId, e.id, { decision: "extended", result: "Too few pages." })).rejects.toThrow("An extension needs a new review day.");

    const extended = await ctx.services.experiments.decide(companyId, setup.agentId, e.id, { decision: "extended", result: "Too few pages.", reviewOn: inDays(42) });
    expect(extended).toMatchObject({ status: "running", reviewOn: inDays(42), reviewTaskId: null, result: "Too few pages." });
    const [closed] = await ctx.db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, (review as { id: string }).id));
    expect(closed?.status).toBe("done");

    const result = "Comparison: median 40 on 5 pages. Topic: median 22 on 5 pages.";
    await expect(ctx.services.experiments.decide(companyId, setup.agentId, e.id, { decision: "kept", result })).rejects.toThrow("Give the winning value with kept: comparison or topic.");
    await expect(ctx.services.experiments.decide(companyId, setup.agentId, e.id, { decision: "kept", value: "guide", result })).rejects.toThrow("Give the winning value with kept: comparison or topic.");
    const kept = await ctx.services.experiments.decide(companyId, setup.agentId, e.id, { decision: "kept", value: "comparison", result });
    expect(kept).toMatchObject({ status: "kept", keptValue: "comparison", result });
    expect((await ctx.services.experiments.list(companyId, setup.fn.id))[0]).toMatchObject({ status: "kept", keptValue: "comparison" });
    await expect(ctx.services.experiments.decide(companyId, setup.agentId, e.id, { decision: "dropped", result: "Changed my mind." })).rejects.toThrow("This test is decided already.");
    // A decided test frees the choice for the next one.
    await expect(start(setup)).resolves.toMatchObject({ status: "running" });
  });

  it("reads the medians of each value from the start day to today", async () => {
    const setup = await aTestingFunction();
    const e = await start(setup);
    await aPageRead(setup, "comparison", 30, 1);
    await aPageRead(setup, "comparison", 50, 2);
    await aPageRead(setup, "topic", 10, 3);
    await aPageRead(setup, "topic", 14, 4);
    await aPageRead(setup, "topic", 90, 5);
    const [listed] = await ctx.services.experiments.list(companyId, setup.fn.id);
    expect(listed).toMatchObject({ id: e.id, measureKey: "clicks-a-page" });
    expect(listed!.readout).toEqual([
      { value: "comparison", median: 40, sampleSize: 2 },
      { value: "topic", median: 14, sampleSize: 3 },
    ]);
  });

  /** Part E2: a decided test goes to the team's memory, so the team does not run the same test again. */
  it("retains a decided test with both values, the median of each, the weeks, the winner and the reason", async () => {
    const setup = await aTestingFunction();
    const e = await start(setup);
    await aPageRead(setup, "comparison", 30, 1);
    await aPageRead(setup, "comparison", 50, 2);
    await aPageRead(setup, "topic", 10, 3);
    await aPageRead(setup, "topic", 14, 4);
    await aPageRead(setup, "topic", 90, 5);
    await ctx.db.update(experiments).set({ startedAt: new Date(Date.now() - 14 * DAY_MS).toISOString().slice(0, 10) }).where(eq(experiments.id, e.id));
    const result = "Comparison pages got more clicks at the same sample sizes.";
    await ctx.services.experiments.decide(companyId, setup.agentId, e.id, { decision: "kept", value: "comparison", result });
    const deadline = Date.now() + 2000;
    let item = ctx.hindsight.retained("hos-acme-search").find((i) => i.documentId === `experiment:${e.id}`);
    while (!item && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10));
      item = ctx.hindsight.retained("hos-acme-search").find((i) => i.documentId === `experiment:${e.id}`);
    }
    expect(item?.tags).toEqual(expect.arrayContaining(["fn:search", "kind:experiment", "agent:analyst"]));
    for (const words of ["Which kind of page wins clicks", "page-kind", "comparison: median 40 over 2 pieces", "topic: median 14 over 3 pieces", "2 weeks", "Winner: comparison", `Reason: ${result}`]) expect(item?.content, words).toContain(words);
  });

  it("retains a dropped test with no winner, and an extension retains nothing", async () => {
    const setup = await aTestingFunction();
    const e = await start(setup);
    await ctx.services.experiments.decide(companyId, setup.agentId, e.id, { decision: "extended", result: "Too few pages.", reviewOn: inDays(42) });
    await new Promise((r) => setTimeout(r, 100));
    expect(ctx.hindsight.retained("hos-acme-search").filter((i) => i.documentId === `experiment:${e.id}`)).toHaveLength(0);
    await ctx.services.experiments.decide(companyId, setup.agentId, e.id, { decision: "dropped", result: "Neither value won." });
    await new Promise((r) => setTimeout(r, 200));
    const item = ctx.hindsight.retained("hos-acme-search").find((i) => i.documentId === `experiment:${e.id}`);
    expect(item?.content).toContain("Winner: none");
    expect(item?.content).toContain("comparison: no median, 0 pieces");
  });

  it("reads a value that has no piece yet as no median", async () => {
    const setup = await aTestingFunction();
    await start(setup);
    await aPageRead(setup, "topic", 10, 1);
    const [listed] = await ctx.services.experiments.list(companyId, setup.fn.id);
    expect(listed!.readout).toEqual([
      { value: "comparison", median: null, sampleSize: 0 },
      { value: "topic", median: 10, sampleSize: 1 },
    ]);
  });

  it("leaves out a reading dated before the start day", async () => {
    const setup = await aTestingFunction();
    await start(setup);
    await aPageRead(setup, "comparison", 30, 1);
    // Three days back, so it falls before the start day.
    await aPageRead(setup, "comparison", 1000, 2, 3 * 86_400);
    const [listed] = await ctx.services.experiments.list(companyId, setup.fn.id);
    expect(listed!.readout[0]).toEqual({ value: "comparison", median: 30, sampleSize: 1 });
  });

  it("counts only the newest reading of one work product", async () => {
    const setup = await aTestingFunction();
    await start(setup);
    const taskId = await aPageRead(setup, "topic", 10, 1, 60);
    await aReading(setup, taskId, 25, 5);
    const [listed] = await ctx.services.experiments.list(companyId, setup.fn.id);
    expect(listed!.readout[1]).toEqual({ value: "topic", median: 25, sampleSize: 1 });
  });

  it("stops reading at the decision of a test decided before its review day", async () => {
    const setup = await aTestingFunction();
    const e = await start(setup);
    const day = 86_400_000;
    // The test started five days ago, one page was read three days ago, and the team decided two days ago.
    await aPageRead(setup, "comparison", 30, 1, 3 * 86_400);
    await ctx.services.experiments.decide(companyId, setup.agentId, e.id, { decision: "kept", value: "comparison", result: "Comparison: median 30 on 1 page." });
    await ctx.db.update(experiments).set({ startedAt: new Date(Date.now() - 5 * day).toISOString().slice(0, 10), updatedAt: new Date(Date.now() - 2 * day) }).where(eq(experiments.id, e.id));
    const before = (await ctx.services.experiments.list(companyId, setup.fn.id))[0]!.readout;
    await aPageRead(setup, "comparison", 90, 2);
    const after = (await ctx.services.experiments.list(companyId, setup.fn.id))[0]!.readout;
    expect(before[0]).toEqual({ value: "comparison", median: 30, sampleSize: 1 });
    expect(after).toEqual(before);
  });
});

describe("the review of a test", () => {
  const TITLE = "Decide the test: Which kind of page wins clicks";
  /** A running test with a lead. `reviewOn` is moved by hand, because `start` needs a day after today. */
  async function aRunningTest(reviewOn: string) {
    const setup = await aTestingFunction();
    await ctx.db.update(businessFunctions).set({ leadAgentId: setup.agentId }).where(eq(businessFunctions.id, setup.fn.id));
    const e = await start(setup);
    await ctx.db.update(experiments).set({ reviewOn }).where(eq(experiments.id, e.id));
    return { ...setup, e };
  }
  const reviewTasks = async (functionId: string) => ctx.db.select().from(tasks).where(eq(tasks.businessFunctionId, functionId)).then((rows) => rows.filter((row) => row.title === TITLE));
  const sweep = () => ctx.services.experiments.openDueReviews(new Date());

  it("opens one review task for the lead on the review day", async () => {
    const { fn, agentId, e } = await aRunningTest(today());
    await sweep();
    await sweep();
    const found = await reviewTasks(fn.id);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ assigneeKind: "agent", assigneeId: agentId, status: "todo" });
    expectFactLines(found[0]!.description, "testing-two-values-of-a-choice");
    expect(found[0]!.description).toContain(`- Test id: ${e.id}`);
    expect(found[0]!.description).not.toContain("decide_experiment");
    expect(found[0]!.description).toContain(e.id);
    expect(found[0]!.description).toContain("comparison: no median yet");
    const [row] = await ctx.db.select().from(experiments).where(eq(experiments.id, e.id));
    expect(row?.reviewTaskId).toBe(found[0]!.id);
  });

  it("opens nothing before the review day", async () => {
    const { fn } = await aRunningTest(inDays(1));
    await sweep();
    expect(await reviewTasks(fn.id)).toHaveLength(0);
  });

  it("opens nothing for a test that is decided", async () => {
    const { fn, agentId, e } = await aRunningTest(today());
    await ctx.services.experiments.decide(companyId, agentId, e.id, { decision: "dropped", result: "No difference." });
    await sweep();
    expect(await reviewTasks(fn.id)).toHaveLength(0);
  });

  it("opens a new review after an extension, on the new day", async () => {
    const { fn, agentId, e } = await aRunningTest(today());
    await sweep();
    await ctx.services.experiments.decide(companyId, agentId, e.id, { decision: "extended", result: "Too few pages.", reviewOn: inDays(7) });
    await sweep();
    expect(await reviewTasks(fn.id)).toHaveLength(1);
    await ctx.db.update(experiments).set({ reviewOn: today() }).where(eq(experiments.id, e.id));
    await sweep();
    const found = await reviewTasks(fn.id);
    expect(found).toHaveLength(2);
    expect(found.filter((row) => row.status === "todo")).toHaveLength(1);
  });

  it("opens a new review when the person cancelled the old one", async () => {
    const { fn } = await aRunningTest(today());
    await sweep();
    const [first] = await reviewTasks(fn.id);
    await ctx.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, first!.id));
    await sweep();
    expect(await reviewTasks(fn.id)).toHaveLength(2);
  });

  it("opens nothing while testing is off", async () => {
    const { fn } = await aRunningTest(today());
    await ctx.db.update(businessFunctions).set({ hasArms: false }).where(eq(businessFunctions.id, fn.id));
    await expect(sweep()).resolves.toBe(0);
    expect(await reviewTasks(fn.id)).toHaveLength(0);
  });

  it("opens nothing for a function with no lead and does not fail", async () => {
    const { fn } = await aRunningTest(today());
    await ctx.db.update(businessFunctions).set({ leadAgentId: null }).where(eq(businessFunctions.id, fn.id));
    const [row] = await ctx.db.select({ teamId: businessFunctions.teamId }).from(businessFunctions).where(eq(businessFunctions.id, fn.id));
    await ctx.db.update(teams).set({ leadAgentId: null }).where(eq(teams.id, row!.teamId!));
    await expect(sweep()).resolves.toBe(0);
    expect(await reviewTasks(fn.id)).toHaveLength(0);
  });
});
