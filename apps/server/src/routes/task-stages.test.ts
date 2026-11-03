import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import { agents, businessFunctions, taskActivity } from "@hindsight-os/db";
import type { Pipeline, Task } from "@hindsight-os/shared";
import { boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * Part 3, Task 3.2: a task moves through its function's stages.
 *
 * These are the case transition tests of `pipelines.test.ts`, with case renamed to task. A task moves along an edge
 * somebody drew, or it does not move. The refusal names the stages.
 */
let ctx: TestContext;
let companyId: string;
let functionId: string;
let editor: { id: string; apiKey: { token: string } };
let stage: (key: string) => { id: string; key: string; name: string };
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  editor = (await hireAgent(ctx, companyId, { role: "engineer", name: "Editor" })) as typeof editor;
  const made = await json<Pipeline>("POST", "/pipelines", {
    key: "cards",
    name: "Cards",
    stages: [
      { key: "draft", name: "Draft", position: 0 },
      { key: "review", name: "Review", position: 1, ownerAgentId: editor.id },
      { key: "published", name: "Published", position: 2, isTerminal: true },
    ],
  });
  const ordered = [...made.stages].sort((a, b) => a.position - b.position);
  const transitions = ordered.slice(0, -1).map((from, index) => ({ fromStageId: from.id, toStageId: ordered[index + 1]!.id }));
  const linked = await json<Pipeline>("PUT", `/pipelines/${made.id}/transitions`, { transitions });
  stage = (key: string) => linked.stages.find((entry) => entry.key === key)!;
  const teamId = (await createTeam(ctx, companyId)).id;
  functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Battlecards", slug: "battlecards", pipelineId: made.id })).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;
const card = async (body: Record<string, unknown> = {}) => (await createTask(ctx, companyId, { title: "Mem0 battlecard", businessFunctionId: functionId, ...body })) as Task;
const move = (taskId: string, body: Record<string, unknown>, headers?: Record<string, string>) => ctx.request("POST", `${base()}/tasks/${taskId}/move`, body, headers);
const activityOf = async (taskId: string, kind: "transitioned" | "assigned") =>
  ctx.db.select().from(taskActivity).where(and(eq(taskActivity.taskId, taskId), eq(taskActivity.kind, kind))).orderBy(asc(taskActivity.createdAt), asc(taskActivity.id));

describe("moving a task", () => {
  it("a task in no stage enters the first stage", async () => {
    const task = await card();
    const res = await move(task.id, { stageKey: "draft" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Task).stageId).toBe(stage("draft").id);
  });

  it("a task in no stage cannot skip the first stage", async () => {
    const task = await card();
    const res = await move(task.id, { stageKey: "review" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe("A task enters Draft first");
  });

  it("moves along an edge that exists, sets entered_stage_at and writes a transitioned activity", async () => {
    const task = await card();
    await move(task.id, { stageKey: "draft" });
    const before = Date.now();
    const res = await move(task.id, { stageId: stage("review").id, note: "The draft is sourced." });
    expect(res.status).toBe(200);
    const moved = (await res.json()) as Task;
    expect(moved.stageId).toBe(stage("review").id);
    expect(Date.parse(moved.enteredStageAt!)).toBeGreaterThanOrEqual(before - 1000);
    const rows = await activityOf(task.id, "transitioned");
    expect(rows.at(-1)?.data).toMatchObject({ fromStage: "Draft", toStage: "Review", note: "The draft is sourced.", fromStageId: stage("draft").id, toStageId: stage("review").id });
  });

  /** Walk of 2026-11-03: a Reviewer sent a draft back, and no entry drew Review to Draft, so the task sat blocked. */
  it("sends a task back to any earlier stage, with no edge drawn for it", async () => {
    const task = await card();
    await move(task.id, { stageKey: "draft" });
    await move(task.id, { stageKey: "review" });
    const res = await move(task.id, { stageKey: "draft", note: "Two changes, in my comment." });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Task).stageId).toBe(stage("draft").id);
    const rows = await activityOf(task.id, "transitioned");
    expect(rows.at(-1)?.data).toMatchObject({ fromStage: "Review", toStage: "Draft", note: "Two changes, in my comment." });
  });

  it("refuses a move nobody drew, and says which stages it was asked about", async () => {
    const task = await card();
    await move(task.id, { stageKey: "draft" });
    const res = await move(task.id, { stageKey: "published" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe("Draft does not lead to Published");
    // A refused move moves nothing.
    expect((await json<Task>("GET", `/tasks/${task.id}`)).stageId).toBe(stage("draft").id);
  });

  it("refuses a stage from another pipeline", async () => {
    const other = await json<Pipeline>("POST", "/pipelines", { key: "other", name: "Other", stages: [{ key: "alpha", name: "Alpha" }] });
    const task = await card();
    expect((await move(task.id, { stageId: other.stages[0]!.id })).status).toBe(404);
  });

  it("refuses to move a task under no function, or one that is already finished", async () => {
    const alone = (await createTask(ctx, companyId, { title: "Alone" })) as Task;
    expect((await move(alone.id, { stageKey: "draft" })).status).toBe(409);
    const task = await card();
    await ctx.request("PATCH", `${base()}/tasks/${task.id}`, { status: "done" });
    expect((await move(task.id, { stageKey: "draft" })).status).toBe(409);
  });

  it("refuses a body that names neither a stage key nor a stage id", async () => {
    const task = await card();
    expect((await move(task.id, { note: "Somewhere" })).status).toBe(400);
  });

  it("assigns the task to the owner of the stage it enters, and wakes the owner", async () => {
    const task = await card();
    await move(task.id, { stageKey: "draft" });
    const moved = (await (await move(task.id, { stageKey: "review" })).json()) as Task;
    expect(moved.assignee).toEqual({ kind: "agent", id: editor.id });
    expect((await activityOf(task.id, "assigned")).at(-1)?.data).toMatchObject({ after: { kind: "agent", id: editor.id } });
    expect((await wakesFor(ctx, companyId, editor.id)).filter((w) => w.taskId === task.id && w.reason === "assigned")).toHaveLength(1);
  });

  /** Walk of 2026-11-03: the second review round reused the first round's wake key, so the reviewer never woke. */
  it("wakes the review owner on every round, not only the first", async () => {
    const writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    const task = await card({ assignee: { kind: "agent", id: writer.id } });
    await move(task.id, { stageKey: "draft" });
    await move(task.id, { stageKey: "review" });
    await move(task.id, { stageKey: "draft", note: "Two changes." });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { assignee: { kind: "agent", id: writer.id } });
    await move(task.id, { stageKey: "review" });
    const woken = (await wakesFor(ctx, companyId, editor.id)).filter((w) => w.taskId === task.id && w.reason === "reassigned");
    expect(woken).toHaveLength(2);
  });

  it("a stage with no owner leaves the assignee as it was", async () => {
    const writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string };
    const task = await card({ assignee: { kind: "agent", id: writer.id } });
    const moved = (await (await move(task.id, { stageKey: "draft" })).json()) as Task;
    expect(moved.assignee).toEqual({ kind: "agent", id: writer.id });
  });

  it("moving to a terminal stage does not by itself mark the task done", async () => {
    const task = await card();
    await move(task.id, { stageKey: "draft" });
    await move(task.id, { stageKey: "review" });
    const moved = (await (await move(task.id, { stageKey: "published" })).json()) as Task;
    expect(moved.stageId).toBe(stage("published").id);
    expect(moved.status).not.toBe("done");
    expect(moved.completedAt).toBeNull();
  });

  it("a move names who outside holds the work, and a later move with null takes it back", async () => {
    const task = await card();
    const held = (await (await move(task.id, { stageKey: "draft", waitingOn: "Trellis Foods accounts payable" })).json()) as Task;
    expect(held.waitingOn).toBe("Trellis Foods accounts payable");
    expect(held.waitingSince).not.toBeNull();
    const back = (await (await move(task.id, { stageKey: "review", waitingOn: null })).json()) as Task;
    expect(back).toMatchObject({ waitingOn: null, waitingSince: null });
  });

  it("an agent moves its task through the same route", async () => {
    const writer = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
    const task = await card({ assignee: { kind: "agent", id: writer.id } });
    const key = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task.id)).id);
    expect((await move(task.id, { stageKey: "draft" }, key)).status).toBe(200);
    const refused = await move(task.id, { stageKey: "published" }, key);
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toBe("Draft does not lead to Published");
  });

  it("an agent moves only a task it holds or a task of its team's functions", async () => {
    const outsider = (await hireAgent(ctx, companyId, { role: "engineer", name: "Outsider" })) as { id: string; apiKey: { token: string } };
    const own = await card({ title: "Outsider's own work", assignee: { kind: "agent", id: outsider.id } });
    const key = boundAgent(outsider.apiKey.token, (await startRun(ctx, companyId, outsider.id, own.id)).id);
    const other = await card();
    const refused = await move(other.id, { stageKey: "draft" }, key);
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toBe("You can move only your team's tasks.");
    expect((await move(own.id, { stageKey: "draft" }, key)).status).toBe(200);
    // In the team that runs the function, the agent moves the function's tasks too.
    const [fn] = await ctx.db.select({ teamId: businessFunctions.teamId }).from(businessFunctions).where(eq(businessFunctions.id, functionId));
    await ctx.db.update(agents).set({ teamId: fn!.teamId }).where(eq(agents.id, outsider.id));
    expect((await move(other.id, { stageKey: "draft" }, key)).status).toBe(200);
  });
});
