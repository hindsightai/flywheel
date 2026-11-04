import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { newId, tasks, workProducts } from "@hindsight-os/db";
import type { Pipeline, PipelineHealth, Task } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTask, createTeam } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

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

const STAGES = [
  { key: "triage", name: "Triage", position: 0 },
  { key: "working", name: "Working", position: 1 },
  { key: "done", name: "Done", position: 2, isTerminal: true },
];

/**
 * A pipeline whose stages are joined in the order they were given, and only in that order.
 *
 * Built from whatever stage list the test passed, so a three-stage pipeline has Triage → Working → Done and
 * nothing else: Triage cannot reach Done, which is the edge the invariant tests push against.
 */
async function pipeline(overrides: Record<string, unknown> = {}) {
  const made = await json<Pipeline>("POST", "/pipelines", { key: "support", name: "Support", stages: STAGES, ...overrides });
  const ordered = [...made.stages].sort((a, b) => a.position - b.position);
  const transitions = ordered.slice(0, -1).map((from, index) => ({ fromStageId: from.id, toStageId: ordered[index + 1]!.id }));
  const linked = transitions.length > 0 ? await json<Pipeline>("PUT", `/pipelines/${made.id}/transitions`, { transitions }) : made;
  return { pipeline: linked, stage: (key: string) => linked.stages.find((entry) => entry.key === key)! };
}

/** A function with one type, for the work products in the stages. One per test. */
let ticketType: { functionId: string; typeId: string } | null = null;
beforeEach(() => {
  ticketType = null;
});
async function aType(): Promise<{ functionId: string; typeId: string }> {
  if (ticketType) return ticketType;
  const team = await createTeam(ctx, companyId, { name: "Support", slug: "support" });
  const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Answer tickets", slug: "answer-tickets", deliverableTypes: [{ key: "ticket", label: "Ticket" }] });
  ticketType = { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id };
  return ticketType;
}

/**
 * A work product in a stage, and one task of it. Spec 2026-11-03: the work product holds the stage, and the work
 * products service moves it (see `work-products.test.ts`). The stage is written here, so this file tests the counts
 * and the stage editing only.
 */
async function aWorkProductIn(stageId: string, title = "The printer is on fire"): Promise<{ id: string; task: Task }> {
  const { functionId, typeId } = await aType();
  const id = newId();
  await ctx.db.insert(workProducts).values({ id, companyId, businessFunctionId: functionId, typeId, title, stageId, enteredStageAt: new Date(), source: "person" });
  const task = (await createTask(ctx, companyId, { title, workProductId: id })) as Task;
  return { id, task };
}

describe("a pipeline", () => {
  it("is created with its stages, in order, each counting the open work products in it", async () => {
    const { pipeline: made } = await pipeline();
    expect(made.stages.map((stage) => stage.key)).toEqual(["triage", "working", "done"]);
    expect(made.stages.map((stage) => stage.openCount)).toEqual([0, 0, 0]);
    expect(made.stages.find((stage) => stage.key === "done")?.isTerminal).toBe(true);
  });

  it("refuses a second pipeline with the same key", async () => {
    await pipeline();
    expect((await ctx.request("POST", `${base()}/pipelines`, { key: "support", name: "Again" })).status).toBe(409);
  });

  it("replaces the whole transition graph at once", async () => {
    const { pipeline: made, stage } = await pipeline();
    expect(made.transitions).toHaveLength(2);
    const rewired = await json<Pipeline>("PUT", `/pipelines/${made.id}/transitions`, { transitions: [{ fromStageId: stage("triage").id, toStageId: stage("done").id }] });
    expect(rewired.transitions).toEqual([{ fromStageId: stage("triage").id, toStageId: stage("done").id }]);
  });

  /** A graph half-written is a pipeline that routes work into a dead end, so nothing is written at all. */
  it("writes no edge when one of them does not belong to this pipeline", async () => {
    const { pipeline: made, stage } = await pipeline();
    const other = await json<Pipeline>("POST", "/pipelines", { key: "other", name: "Other", stages: [{ key: "alpha", name: "Alpha" }] });
    const res = await ctx.request("PUT", `${base()}/pipelines/${made.id}/transitions`, {
      transitions: [
        { fromStageId: stage("triage").id, toStageId: stage("working").id },
        { fromStageId: stage("working").id, toStageId: other.stages[0]?.id },
      ],
    });
    expect(res.status).toBe(400);
    // Still the original two: the refusal left the graph exactly as it was.
    expect((await json<Pipeline>("GET", `/pipelines/${made.id}`)).transitions).toHaveLength(2);
  });

  it("refuses a stage that follows itself", async () => {
    const { pipeline: made, stage } = await pipeline();
    const res = await ctx.request("PUT", `${base()}/pipelines/${made.id}/transitions`, { transitions: [{ fromStageId: stage("triage").id, toStageId: stage("triage").id }] });
    expect(res.status).toBe(400);
  });

  /**
   * Removing a stage with an open task in it is refused.
   *
   * Moving that work somewhere is a decision about somebody's work. The person who removes a stage did not make it.
   */
  it("refuses to remove a stage while an open work product is in it, and allows it once the work product is out", async () => {
    const { pipeline: made, stage } = await pipeline();
    const ticket = await aWorkProductIn(stage("triage").id);
    expect((await ctx.request("DELETE", `${base()}/pipelines/${made.id}/stages/${stage("triage").id}`)).status).toBe(409);
    await ctx.db.update(workProducts).set({ closedAt: new Date() }).where(eq(workProducts.id, ticket.id));
    expect((await ctx.request("DELETE", `${base()}/pipelines/${made.id}/stages/${stage("triage").id}`)).status).toBe(200);
  });

  it("is not found in another company", async () => {
    const { pipeline: made } = await pipeline();
    const other = (await createCompany(ctx, { name: "Elsewhere", slug: "elsewhere" })).id;
    expect((await ctx.request("GET", `/api/v1/companies/${other}/pipelines/${made.id}`)).status).toBe(404);
  });
});

/** Spec 2026-11-03: the counts read work products. The function's settings page reads the health. */
describe("how a function's stages are doing", () => {
  it("counts the open work products in each stage, and in the pipeline, and leaves one that went out", async () => {
    const { pipeline: made, stage } = await pipeline();
    await aWorkProductIn(stage("triage").id, "One");
    await aWorkProductIn(stage("triage").id, "Two");
    const finished = await aWorkProductIn(stage("working").id, "Three");
    await ctx.db.update(workProducts).set({ sentOutAt: new Date() }).where(eq(workProducts.id, finished.id));
    const read = await json<Pipeline>("GET", `/pipelines/${made.id}`);
    expect(read.stages.map((entry) => [entry.key, entry.openCount])).toEqual([["triage", 2], ["working", 0], ["done", 0]]);
    expect(read.openTaskCount).toBe(2);
  });

  it("counts per stage, with when the oldest entered, how many are late and how many are blocked", async () => {
    const { pipeline: made } = await pipeline({
      stages: [
        { key: "triage", name: "Triage", position: 0, slaMinutes: 60 },
        { key: "done", name: "Done", position: 1, isTerminal: true },
      ],
    });
    const triageId = made.stages.find((entry) => entry.key === "triage")!.id;
    const old = await aWorkProductIn(triageId, "Old");
    const stuck = await aWorkProductIn(triageId, "Stuck");
    await ctx.db.update(workProducts).set({ enteredStageAt: sql`now() - interval '2 hours'` }).where(eq(workProducts.id, old.id));
    // A work product is blocked when one of its tasks is.
    await ctx.db.update(tasks).set({ status: "blocked" }).where(eq(tasks.id, stuck.task.id));
    const health = await json<PipelineHealth>("GET", `/pipelines/${made.id}/health`);
    const triage = health.stages.find((entry) => entry.stageName === "Triage");
    expect(triage).toMatchObject({ openCount: 2, overdueCount: 1, blockedCount: 1 });
    expect(triage?.oldestEnteredAt).not.toBeNull();
    expect(health.stages.find((entry) => entry.stageName === "Done")).toMatchObject({ openCount: 0, overdueCount: 0, blockedCount: 0, oldestEnteredAt: null });
  });
});
