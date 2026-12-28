import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isNull,and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { agentApiKeys, agents, newId, pipelineStages, runEvents, runs as runRows, taskInteractions, tasks, workProductActivity, workProducts } from "@hindsightai/db";
import { findSolution, type ScheduleResult } from "@hindsightai/shared";
import { generateAgentKey } from "../../src/auth/agent-keys";
import type { PromptInput } from "../../src/runtime/prompt";
import { boundAgent, createCompany, finishRun, startRun } from "../support/fixtures";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";
import { openThePlan } from "../support/open-the-plan";
import { allowed } from "./prompt/allowed-text";
import { outsideFences } from "./prompt/base";
import { marked } from "./prompt/marked";

vi.setConfig({ testTimeout: 120_000 });

/** The input of each prompt that the executor builds. The check of the prompt needs the input, to mark each value. */
const inputs = vi.hoisted(() => [] as PromptInput[]);
vi.mock(import("../../src/runtime/prompt"), async (original) => {
  const real = await original();
  return { ...real, buildRunPrompt: (input: PromptInput) => (inputs.push(input), real.buildRunPrompt(input)) };
});

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  // Legacy fixture for catalog role and stage skills provisioned on install.
  ctx = await createLegacyWorkflowContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  inputs.length = 0;
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const SEO = "automate-seo-strategy";
const STAGES = findSolution(SEO)!.steps;
/** A folder for the prompt of 1 run of each stage. The test writes the files only when the variable gives a folder. */
const PROOF_DIR = process.env.FLYWHEEL_PROOF_DIR ?? null;

/**
 * 1 article of the SEO entry goes from an item on the schedule to out, on the fake harness. The entry gives the
 * stages and the skill of each stage. The Editor writes the first task through the schedule. The agent that finishes
 * a stage writes the task of the next stage. The person approves the article 1 time.
 */
describe("1 article of the SEO entry, from the schedule to out", () => {
  it("each stage has its skill and a task that an agent wrote, and each prompt holds state only", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, SEO, { name: "", variables: {} }, { kind: "user", id: ctx.operator.id });
    const lead = await openThePlan(ctx, companyId, made, SEO);
    const team = await ctx.db.select({ id: agents.id, role: agents.solutionRoleKey }).from(agents).where(eq(agents.companyId, companyId));
    const agentOf = (role: string) => team.find((agent) => agent.role === role)!.id;
    const [editor, researcher, writer, reviewer] = [agentOf("editor"), agentOf("researcher"), agentOf("writer"), agentOf("reviewer")];
    expect(editor).toBe(lead.lead);
    ctx.fakeAdapter.behave({ markDone: true });

    // The Editor puts 1 article on the schedule. The item creates the work product, and the item is its first task.
    const generated = generateAgentKey();
    await ctx.db.insert(agentApiKeys).values({ id: newId(), companyId, agentId: editor, name: "schedule", purpose: "run", keyPrefix: generated.prefix, keyHash: generated.hash, claims: ["*"] });
    const planning = await startRun(ctx, companyId, editor, null);
    const startsAt = new Date(Date.now() + 60_000).toISOString();
    const item = { title: "Vector database pricing", description: "The ranked list gives 1,900 searches a month for the term. No result on page one compares the prices of 2026.", assignee: { kind: "agent", id: researcher }, deliverableType: "article", fields: { title: "Vector database pricing", "search-term": "vector database pricing" }, startsAt };
    const scheduled = await ctx.request("POST", "/api/v1/agents/me/schedule", { businessFunctionId: made.businessFunctionId, items: [item] }, boundAgent(generated.token, planning.id));
    expect(scheduled.status, await scheduled.clone().text()).toBe(201);
    const [first] = ((await scheduled.json()) as ScheduleResult).items;
    await finishRun(ctx, planning.id, { status: "completed" });

    const stages = await ctx.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, made.pipelineId)).orderBy(pipelineStages.position);
    const stageId = (key: string) => stages.find((stage) => stage.key === key)!.id;
    const articles = () => ctx.db.select().from(workProducts).where(eq(workProducts.companyId, companyId));
    const article = async () => (await articles())[0]!;
    const tasksOfArticle = async () => ctx.db.select().from(tasks).where(eq(tasks.workProductId, (await article()).id)).orderBy(asc(tasks.createdAt), asc(tasks.identifier));
    expect(await articles()).toHaveLength(1);
    const draft = await ctx.services.documents.create(companyId, {
      ownerKind: "work_product", ownerId: (await article()).id, key: "deliverable", title: item.title,
      body: "Vector database pricing depends on storage, queries, and indexing.",
    }, { kind: "user", id: ctx.operator.id });
    expect(await article()).toMatchObject({ title: "Vector database pricing", stageId: stageId("brief"), fields: { "search-term": "vector database pricing" } });
    expect((await tasksOfArticle()).map((task) => [task.id, task.status, task.assigneeId, task.createdByKind, task.createdById])).toEqual([[first!.id, "scheduled", researcher, "agent", editor]]);

    // The item starts at its time. The agents work the article until it waits for the person.
    expect(await ctx.services.schedule.startDue(new Date(Date.parse(startsAt) + 1000))).toBe(1);
    const sendOuts = async () => (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((request) => (request.payload as { effect?: { kind?: string } }).effect?.kind === "send_out");
    for (let turn = 0; turn < 12 && !(await sendOuts()).some((request) => request.status === "pending"); turn++) {
      await ctx.runtime.tick();
      await ctx.runtime.drain();
    }
    expect((await sendOuts()).map((request) => request.status)).toEqual(["pending"]);
    expect((await article()).stageId).toBe(stageId("review"));
    expect((await article()).sentOutAt).toBeNull();
    const waiting = (await tasksOfArticle()).filter((task) => task.workProductStageId === stageId("published"));
    expect(waiting.map((task) => [task.status, task.waitsForStage, task.assigneeId])).toEqual([["backlog", true, editor]]);

    // The person approves. The article moves to Published, and the done of the Editor's task sends it out.
    await ctx.services.interactions.accept(companyId, (await sendOuts())[0]!.id, { shownRevision: draft.currentRevision.id }, { kind: "user", id: ctx.operator.id });
    for (let turn = 0; turn < 12 && (await article()).sentOutAt === null; turn++) {
      await ctx.runtime.tick();
      await ctx.runtime.drain();
    }
    // Marking a task done is insufficient. Only the publisher's observation closes it.
    const pending = await article();
    expect(pending.sentOutAt).toBeNull();
    expect(pending.stageId).toBe(stageId("published"));
    const reporting = await startRun(ctx, companyId, editor, waiting[0]!.id);
    const externalReference = "https://example.org/pricing";
    const evidence = { evidenceType: "publication-confirmation", revisionId: draft.currentRevision.id,
      values: { revisionId: draft.currentRevision.id, status: "published", externalReference },
      observedAt: new Date().toISOString(), observedUrl: externalReference, idempotencyKey: newId() };
    const report = (input: unknown) => ctx.request("POST", `/api/v1/agents/me/work-products/${pending.id}/evidence`, input, boundAgent(generated.token, reporting.id));
    expect((await report(evidence)).status).toBe(409);
    await ctx.services.workProducts.patch(companyId,pending.id,{fields:{url:externalReference}},
      {kind:"agent",id:editor,runId:reporting.id});
    expect((await report({ ...evidence, revisionId: newId() })).status).toBe(409);
    expect((await report({ ...evidence, observedUrl: externalReference + "/wrong" })).status).toBe(409);
    const response = await report(evidence);
    expect(response.status, await response.clone().text()).toBe(200);
    await finishRun(ctx, reporting.id, { status: "completed" });
    const transferred = await article();
    expect(transferred.sentOutAt).not.toBeNull();
    expect((await ctx.services.workProducts.get(companyId, transferred.id)).outcome)
      .toMatchObject({ status: "published", canConfirmPublication: false });
    expect((await ctx.services.workProducts.list(companyId, { library: true, limit: 500 })).items.map(i => i.id)).toContain(transferred.id);

    // The stage moves, in order.
    const activity = await ctx.db.select().from(workProductActivity).where(eq(workProductActivity.workProductId, (await article()).id)).orderBy(asc(workProductActivity.createdAt), asc(workProductActivity.id));
    const keyOf = (id: string | null) => stages.find((stage) => stage.id === id)?.key ?? null;
    expect(activity.map((event) => [event.kind, keyOf(event.toStageId)])).toEqual([["created", "brief"], ["moved", "outline"], ["moved", "draft"], ["moved", "review"], ["moved", "published"], ["fields_changed", "published"], ["sent_out", "published"]]);

    const checks = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.resultOfWorkProductId, (await article()).id)));
    expect(checks.map((task) => [task.status, task.resultOffsetHours]).sort((a, b) => Number(a[1]) - Number(b[1]))).toEqual([["scheduled", 168], ["scheduled", 336], ["scheduled", 672]]);

    // The owner of the stage before wrote each stage task. The Editor wrote the first one through the schedule.
    const all = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId),isNull(tasks.conversationAgentId)));
    const stageTasks = STAGES.map((step) => all.filter((task) => task.workProductStageId === stageId(step.key)));
    expect(stageTasks.map((list) => list.length)).toEqual([1, 1, 1, 1, 1]);
    expect(stageTasks.map(([task]) => [task!.status, task!.assigneeId, task!.createdByKind, task!.createdById])).toEqual([
      ["done", researcher, "agent", editor],
      ["done", editor, "agent", researcher],
      ["done", writer, "agent", editor],
      ["done", reviewer, "agent", writer],
      ["done", editor, "agent", reviewer],
    ]);
    for (const [task] of stageTasks) expect(task!.title).not.toMatch(/\((Brief|Outline|Draft|Review|Published)\)$/);
    expect(stageTasks[0]![0]).toMatchObject({ title: item.title, description: item.description });

    // The server refused the done of each stage with a next stage 1 time. The fake writes the next task after a refusal only.
    const runIds = (await ctx.db.select({ id: runRows.id }).from(runRows).where(eq(runRows.companyId, companyId))).map((run) => run.id);
    const events = await ctx.db.select().from(runEvents).where(inArray(runEvents.runId, runIds));
    expect(events.filter((event) => event.kind === "tool_use" && event.data.tool === "create_task")).toHaveLength(4);

    // The prompt of the run of each stage task gives the skill of the stage.
    const runsOfTasks = await ctx.db.select({ id: runRows.id, taskId: runRows.taskId }).from(runRows).where(and(eq(runRows.companyId, companyId), isNotNull(runRows.taskId))).orderBy(asc(runRows.createdAt));
    const promptsOf = (taskId: string) => ctx.fakeAdapter.calls.filter((call) => runsOfTasks.some((run) => run.id === call.runId && run.taskId === taskId)).map((call) => call.prompt);
    for (const [index, step] of STAGES.entries()) {
      const prompts = promptsOf(stageTasks[index]![0]!.id);
      expect(prompts.length, step.key).toBeGreaterThanOrEqual(1);
      for (const prompt of prompts) expect(prompt, step.key).toContain(`- Skill of this stage: ${step.skill}.`);
      if (PROOF_DIR) {
        mkdirSync(PROOF_DIR, { recursive: true });
        writeFileSync(join(PROOF_DIR, `${index + 1}-${step.key}.txt`), prompts[0]!);
      }
    }

    // Each prompt of the walk holds labels, facts and kept texts, and nothing else.
    const built = [...inputs];
    expect(built.length).toBeGreaterThanOrEqual(5);
    for (const input of built) expect(outsideFences(marked(input).prompt).filter((text) => text.trim() !== "" && !allowed(text))).toEqual([]);

    // Each task that the server wrote for an agent is a list of facts. The task to connect a tool is for the person.
    const ofServer = all.filter((task) => task.createdByKind === "system");
    expect(ofServer.filter((task) => task.assigneeKind !== "agent").map((task) => task.title)).toEqual(["Connect search performance"]);
    const forAgents = ofServer.filter((task) => task.assigneeKind === "agent");
    expect(forAgents.map((task) => task.title).sort()).toEqual(["Read the result of Vector database pricing at day 14", "Read the result of Vector database pricing at day 28", "Read the result of Vector database pricing at day 7", "Write the plan"]);
    for (const task of forAgents) for (const text of outsideFences(task.description).filter((text) => text.trim() !== "")) expect(text, task.title).toMatch(/^(- | {2})/);
  });
});
