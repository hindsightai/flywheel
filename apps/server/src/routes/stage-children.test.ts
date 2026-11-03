import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Pipeline, Task } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * A child task for work a stage owns goes to that stage's owner. A task has no type: the work product carries it.
 *
 * Spec 2026-11-03 moved the stage from the task to the work product. What stays on the task is the stage child
 * (`forStage`) and the refusal of `in_review` by hand.
 */
type Agent = { id: string; apiKey: { token: string } };
let ctx: TestContext;
let companyId: string;
let watcher: Agent;
let writer: Agent;
let analyst: Agent;
let functionId: string;
let cardTypeId: string;

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const hire = async (name: string) => (await hireAgent(ctx, companyId, { role: "engineer", name, claims: { extra: ["delegation:tasks:create"] } })) as Agent;
  watcher = await hire("Watcher");
  writer = await hire("Writer");
  analyst = await hire("Analyst");
  const made = await json<Pipeline>("POST", "/pipelines", {
    key: "cards",
    name: "Cards",
    stages: [
      { key: "watched", name: "Watched", position: 0, ownerAgentId: watcher.id },
      { key: "drafted", name: "Drafted", position: 1, ownerAgentId: writer.id },
      { key: "review", name: "Review", position: 2, ownerAgentId: analyst.id },
      { key: "published", name: "Published", position: 3, isTerminal: true },
    ],
  });
  const ordered = [...made.stages].sort((a, b) => a.position - b.position);
  const transitions = ordered.slice(0, -1).map((from, index) => ({ fromStageId: from.id, toStageId: ordered[index + 1]!.id }));
  await json<Pipeline>("PUT", `/pipelines/${made.id}/transitions`, { transitions });
  const teamId = (await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards-team", leadAgentId: analyst.id, agentIds: [watcher.id, writer.id, analyst.id] })).id;
  const fn = await createBusinessFunction(ctx, companyId, {
    teamId,
    name: "Battlecards",
    slug: "battlecards",
    pipelineId: made.id,
    deliverableTypes: [{ key: "battlecard", label: "Battlecard", isDeliverable: true, fields: [{ name: "competitor", kind: "text", required: true, identity: true }, { name: "where-we-win", kind: "text", required: false }] }],
  });
  functionId = fn.id;
  cardTypeId = fn.deliverableTypes[0]!.id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;
const messageOf = async (res: Response) => ((await res.json()) as { error: { message: string } }).error.message;

/** The setup work task on the Writer, and a run of the Writer on it. */
async function writerOnSetup(): Promise<{ setup: Task; key: Record<string, string> }> {
  const setup = (await createTask(ctx, companyId, { title: "Write the first card for each competitor", businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id } })) as Task;
  const run = await startRun(ctx, companyId, writer.id, setup.id);
  return { setup, key: boundAgent(writer.apiKey.token, run.id) };
}

/** The Writer's step on the Mem0 card, as a stage opens it. */
async function aCardTask(): Promise<Task> {
  return (await createTask(ctx, companyId, { title: "Drafted: Mem0", businessFunctionId: functionId, assignee: { kind: "agent", id: writer.id } })) as Task;
}

describe("a task has no type", () => {
  it("refuses an agent's create_task with a deliverable type, and names create_work_product", async () => {
    const { key } = await writerOnSetup();
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Battlecard: Letta", deliverableTypeId: cardTypeId, fields: { competitor: "Letta" } }, key);
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toContain("create_work_product");
  });
});

describe("a child task for work a stage owns", () => {
  it("goes to that stage's owner when the agent names the stage", async () => {
    const card = await aCardTask();
    const onCard = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, card.id)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Correct the pricing copy", description: "Read the card's description.", forStage: "Drafted" }, onCard);
    expect(res.status, await res.clone().text()).toBe(201);
    const child = (await res.json()) as Task;
    expect(child.parentTaskId).toBe(card.id);
    expect(child.assignee).toEqual({ kind: "agent", id: writer.id });
  });

  it("refuses an assignee that is not the owner of the stage it names", async () => {
    const card = await aCardTask();
    const onCard = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, card.id)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Correct the pricing copy", forStage: "drafted", assigneeAgentId: watcher.id }, onCard);
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toBe("Drafted belongs to Writer. Leave the assignee out, or name Writer.");
  });

  /** Run five: Codex sends null for each optional field it does not set. Null means the field is not set. */
  it("takes null for each optional field as not set", async () => {
    const card = await aCardTask();
    const onCard = boundAgent(analyst.apiKey.token, (await startRun(ctx, companyId, analyst.id, card.id)).id);
    const res = await ctx.request(
      "POST",
      "/api/v1/agents/me/tasks",
      { title: "Check the pricing page", description: null, priority: null, blockedByTaskIds: null, fields: null, forStage: null, assigneeAgentId: null, projectId: null, businessFunctionId: null, deliverableTypeId: null, moves: null, parentTaskId: card.id },
      onCard,
    );
    expect(res.status, await res.clone().text()).toBe(201);
    const child = (await res.json()) as Task;
    expect(child.parentTaskId).toBe(card.id);
  });

  /**
   * Run six: a catalog worker role may not use the "Agent" tool, so its install revokes `delegation:tasks:create`.
   * The prompt still tells every stage owner to file a child for another stage's work. The Writer's `create_task`
   * with `forStage: "Review"` was refused twice. The stage names the assignee, so the child is no delegation.
   */
  it("files a child for a stage of its team's function without the delegation claim", async () => {
    await ctx.services.trust.patch(companyId, writer.id, { canAssignTasks: false });
    const card = await aCardTask();
    const onCard = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, card.id)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Review the Mem0 card", description: "Read the card.", forStage: "Review", assigneeAgentId: null, businessFunctionId: functionId }, onCard);
    expect(res.status, await res.clone().text()).toBe(201);
    expect(((await res.json()) as Task).assignee).toEqual({ kind: "agent", id: analyst.id });
    // Work no stage names is still delegation.
    const plain = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Check the pricing page", parentTaskId: card.id }, onCard);
    expect(plain.status).toBe(403);
  });

  it("refuses a stage child without the claim to an agent outside the function's team", async () => {
    const outsider = (await hireAgent(ctx, companyId, { role: "engineer", name: "Outsider" })) as Agent;
    await ctx.services.trust.patch(companyId, outsider.id, { canAssignTasks: false });
    const task = (await createTask(ctx, companyId, { title: "Goal", businessFunctionId: functionId })) as Task;
    const onTask = boundAgent(outsider.apiKey.token, (await startRun(ctx, companyId, outsider.id, task.id)).id);
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Review it", forStage: "Review" }, onTask);
    expect(res.status).toBe(403);
  });

  it("refuses a stage the function does not have, and names the stages it has", async () => {
    const { key } = await writerOnSetup();
    const res = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Check the facts", forStage: "fact-check" }, key);
    expect(res.status).toBe(400);
    expect(await messageOf(res)).toBe("This function has no stage fact-check. Its stages are Watched, Drafted, Review, Published.");
  });
});

describe("in_review set by hand", () => {
  it("is refused for an agent, with the sentence that names the right way", async () => {
    const task = (await createTask(ctx, companyId, { title: "Check the pages", businessFunctionId: functionId, assignee: { kind: "agent", id: watcher.id } })) as Task;
    const key = boundAgent(watcher.apiKey.token, (await startRun(ctx, companyId, watcher.id, task.id)).id);
    const res = await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { status: "in_review" }, key);
    expect(res.status).toBe(409);
    expect(await messageOf(res)).toBe("Setting in_review by hand wakes no reviewer. To ask the person to review this task, use request_review.");
  });

  it("says the same for a task outside a function", async () => {
    const task = (await createTask(ctx, companyId, { title: "Loose work", assignee: { kind: "agent", id: watcher.id } })) as Task;
    const key = boundAgent(watcher.apiKey.token, (await startRun(ctx, companyId, watcher.id, task.id)).id);
    const res = await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { status: "in_review" }, key);
    expect(res.status).toBe(409);
    expect(await messageOf(res)).toBe("Setting in_review by hand wakes no reviewer. To ask the person to review this task, use request_review.");
  });
});
