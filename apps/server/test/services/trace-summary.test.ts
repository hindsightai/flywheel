import { and, eq } from "drizzle-orm";
import { agentWakeupRequests, companies, newId, runEvents, taskComments, tasks, toolInvocations, workProductActivity } from "@hindsight-os/db";
import { TaskCreate, type Task } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTeam, hireAgent, stagesForType, startRun, firstTaskOf } from "../support/fixtures";
import { expectFactLines } from "../support/fact-lines";
import { createTestContext, type TestContext } from "../support/harness";
import { factsDescription } from "../../src/services/triggered-tasks";
import { traceFacts, traceSummaryOf } from "../../src/services/trace-summary";

vi.setConfig({ testTimeout: 15_000 });

/**
 * Plan Task C3: the server builds the trace of an agent's runs on a work product, with no model. A reflection task
 * opens for each agent that worked on it, when the person approves it and when it fails review the second time.
 * The tool names, the commands and the notes are placeholders.
 */
let ctx: TestContext;
let companyId: string;
let functionId: string;
let typeId: string;
let stages: Map<string, string>;
let writer: { id: string };
let reviewer: { id: string };

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual", databaseSuffix: "tracesummary" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = ((await createCompany(ctx)) as { id: string }).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { name, title: name, harness: { kind: "fake", config: {} } })) as { id: string };
  writer = await hire("Writer");
  reviewer = await hire("Reviewer");
  const teamId = (await createTeam(ctx, companyId, { name: "Team One", slug: "team-one", agentIds: [writer.id, reviewer.id] })).id;
  const made = await createBusinessFunction(ctx, companyId, { teamId, name: "Work", slug: "work", deliverableTypes: [{ key: "piece", label: "Piece", isDeliverable: true }] });
  functionId = made.id;
  typeId = made.deliverableTypes[0]!.id;
  stages = await stagesForType(ctx, companyId, typeId, [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "review", name: "Review", ownerAgentId: reviewer.id }, { key: "done", name: "Done" }]);
});
afterAll(() => ctx.close());

async function aPiece() {
  const { workProduct } = await firstTaskOf(ctx, typeId).then((task) => ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId, title: "Piece one", fields: {}, source: "person", by: { kind: "user", id: ctx.operator.id }, task, scheduled: null })));
  const make = (stageKey: string, assignee: string) =>
    ctx.db.transaction(async (tx) => (await ctx.services.tasks.createWithin(tx, companyId, TaskCreate.parse({ title: stageKey, assignee: { kind: "agent", id: assignee }, status: "in_progress", businessFunctionId: functionId }), null, { silentAssign: true, workProduct: { id: workProduct.id, stageId: stages.get(stageKey)! } })) as Task);
  return { workProduct, draft: await make("draft", writer.id), review: await make("review", reviewer.id) };
}

const call = (taskId: string, runId: string, over: Partial<typeof toolInvocations.$inferInsert>) =>
  ctx.db.insert(toolInvocations).values({ id: newId(), companyId, toolName: "tool_one", agentId: writer.id, runId, taskId, status: "succeeded", argumentsHash: "h1", argumentsSummary: { keys: ["a", "b"], bytes: 10 }, ...over });
const sendBack = (workProductId: string, taskId: string, note: string) =>
  ctx.db.insert(workProductActivity).values({ id: newId(), companyId, workProductId, kind: "sent_back", fromStageId: stages.get("review")!, toStageId: stages.get("draft")!, actorKind: "agent", actorId: reviewer.id, taskId, note });

describe("the trace summary", () => {
  it("lists each failed tool call, each repeated call, each failed shell command, each rework round and each comment of the person", async () => {
    const { workProduct, draft, review } = await aPiece();
    const run = await startRun(ctx, companyId, writer.id, draft.id);
    await call(draft.id, run.id, { toolName: "tool_one", status: "failed", argumentsHash: "h2", errorCode: "upstream_error", errorText: "The first error." });
    await call(draft.id, run.id, { toolName: "tool_two", status: "failed", argumentsHash: "h3", argumentsSummary: { keys: ["c"], bytes: 3 }, errorCode: "timeout", errorText: "The tool did not answer in time." });
    await call(draft.id, run.id, { argumentsHash: "h1" });
    await call(draft.id, run.id, { argumentsHash: "h1" });
    // Another agent's call is not in the writer's trace.
    await call(review.id, run.id, { agentId: reviewer.id, status: "failed", errorCode: "upstream_error", errorText: "Not the writer's." });
    await ctx.db.insert(runEvents).values([
      { id: newId(), companyId, runId: run.id, seq: 1001, kind: "tool_use", data: { tool: "Bash", id: "u1", input: { command: "do-a-thing --flag" } } },
      { id: newId(), companyId, runId: run.id, seq: 1002, kind: "tool_result", data: { id: "u1", isError: true, content: "\nthe command failed: no such file\nsecond line" } },
      { id: newId(), companyId, runId: run.id, seq: 1003, kind: "tool_use", data: { tool: "Bash", id: "u2", input: { command: "do-another-thing" } } },
      { id: newId(), companyId, runId: run.id, seq: 1004, kind: "tool_result", data: { id: "u2", isError: false, content: "ok" } },
    ]);
    await sendBack(workProduct.id, review.id, "Fix the first line.");
    await ctx.db.insert(taskComments).values({ id: newId(), companyId, taskId: draft.id, authorKind: "user", authorId: ctx.operator.id, body: "A note of the person." });
    await ctx.db.insert(taskComments).values({ id: newId(), companyId, taskId: draft.id, authorKind: "agent", authorId: writer.id, body: "An agent's own comment." });

    const summary = await traceSummaryOf(ctx.db, companyId, workProduct.id, writer.id);
    expect(summary.toolErrors).toEqual([
      { tool: "tool_one", argumentKeys: ["a", "b"], errorCode: "upstream_error", errorText: "The first error." },
      { tool: "tool_two", argumentKeys: ["c"], errorCode: "timeout", errorText: "The tool did not answer in time." },
    ]);
    expect(summary.repeatedCalls).toEqual([{ tool: "tool_one", argumentKeys: ["a", "b"], times: 2 }]);
    expect(summary.shellFailures).toEqual([{ command: "do-a-thing --flag", errorLine: "the command failed: no such file" }]);
    expect(summary.reworkRounds.map((round) => round.note)).toEqual(["Fix the first line."]);
    expect(summary.personComments.map((comment) => comment.text)).toEqual(["A note of the person."]);

    const facts = traceFacts("Piece one", summary);
    expect(facts).toEqual([
      ["Work product", '"Piece one"'],
      ["Trace", "the server read it from its records of your runs on this work product"],
      ["Tool calls that failed", ["tool_one (arguments: a, b): upstream_error. The first error.", "tool_two (arguments: c): timeout. The tool did not answer in time."]],
      ["Tool calls made again with the same arguments", ["tool_one (arguments: a, b): 2 times."]],
      ["Shell commands that failed", ["do-a-thing --flag: the command failed: no such file"]],
      ["Rework rounds", [`${summary.reworkRounds[0]!.at.slice(0, 10)}: Fix the first line.`]],
      ["Comments of the person", [`${summary.personComments[0]!.at.slice(0, 10)}: A note of the person.`]],
    ]);
    expectFactLines(factsDescription(facts, "learning-from-results"), "learning-from-results");
  });

  it("gives the value none for each part with nothing in it", async () => {
    const { workProduct } = await aPiece();
    const facts = traceFacts("Piece one", await traceSummaryOf(ctx.db, companyId, workProduct.id, writer.id));
    expect(facts.map(([label]) => label)).toEqual(["Work product", "Trace", "Tool calls that failed", "Tool calls made again with the same arguments", "Shell commands that failed", "Rework rounds", "Comments of the person"]);
    expect(facts.slice(2).map(([, value]) => value)).toEqual(["none", "none", "none", "none", "none"]);
  });
});

describe("the reflection tasks", () => {
  const reflections = () => ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.openedWith, "reflection")));
  const wakesOf = () => ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.reason, "reflection")));
  /** A look-back starts a paid run. The setting is off by default. */
  const lookBacksOn = async () => {
    const [row] = await ctx.db.select({ settings: companies.settings }).from(companies).where(eq(companies.id, companyId));
    await ctx.db.update(companies).set({ settings: { ...row!.settings, lookBacks: true } }).where(eq(companies.id, companyId));
  };

  it("opens no look-back task and no wake while the organization setting is off, which is the default", async () => {
    expect(((await (await ctx.request("GET", `/api/v1/companies/${companyId}`)).json()) as { settings: { lookBacks?: boolean } }).settings.lookBacks ?? false).toBe(false);
    const { workProduct, review } = await aPiece();
    const request = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, review.id, { title: "Look at it", detail: "It is ready." }, { kind: "agent", id: reviewer.id }));
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/accept`, {})).status).toBe(200);
    for (const round of [1, 2]) {
      await sendBack(workProduct.id, review.id, `Round ${round}.`);
      await ctx.services.tasks.rememberFailedReview(companyId, review.id, { kind: "agent", id: reviewer.id }, { workProductId: workProduct.id, round, note: `Round ${round}.`, reworkerId: writer.id });
    }
    expect(await reflections()).toEqual([]);
    expect(await wakesOf()).toEqual([]);
  });

  it("an approval by the person opens one reflection task for each agent that worked on the work product", async () => {
    await lookBacksOn();
    const { workProduct, review } = await aPiece();
    const request = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, review.id, { title: "Look at it", detail: "It is ready." }, { kind: "agent", id: reviewer.id }));
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${request.id}/accept`, {})).status).toBe(200);
    const rows = await reflections();
    expect(rows.map((row) => row.assigneeId).sort()).toEqual([writer.id, reviewer.id].sort());
    for (const row of rows) {
      expect(row).toMatchObject({ reflectsOnWorkProductId: workProduct.id, workProductId: null, businessFunctionId: functionId, status: "todo" });
      expectFactLines(row.description, "learning-from-results");
      expect(row.description).toContain("- Tool calls that failed: none");
      expect(row.description).not.toMatch(/What to write|record_reflection|at most three items/);
    }
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(and(eq(agentWakeupRequests.companyId, companyId), eq(agentWakeupRequests.reason, "reflection")));
    expect(wakes).toHaveLength(2);
    // A second approval opens no second reflection while the first is open.
    const again = await ctx.db.transaction((tx) => ctx.services.interactions.requestApprovalWithin(tx, companyId, review.id, { title: "Look at it again", detail: "It is ready." }, { kind: "agent", id: reviewer.id }));
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${again.id}/accept`, {})).status).toBe(200);
    expect(await reflections()).toHaveLength(2);
  });

  it("a second failed review opens them too, and a third opens no more", async () => {
    await lookBacksOn();
    const { workProduct, review } = await aPiece();
    const failed = async (round: number) => {
      await sendBack(workProduct.id, review.id, `Round ${round}.`);
      await ctx.services.tasks.rememberFailedReview(companyId, review.id, { kind: "agent", id: reviewer.id }, { workProductId: workProduct.id, round, note: `Round ${round}.`, reworkerId: writer.id });
    };
    await failed(1);
    expect(await reflections()).toHaveLength(0);
    await failed(2);
    expect((await reflections()).map((row) => row.assigneeId).sort()).toEqual([writer.id, reviewer.id].sort());
    await ctx.db.update(tasks).set({ status: "done" }).where(eq(tasks.openedWith, "reflection"));
    await failed(3);
    expect(await reflections()).toHaveLength(2);
  });
});
