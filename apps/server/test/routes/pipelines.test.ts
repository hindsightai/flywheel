import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, isNull, sql } from "drizzle-orm";
import { businessFunctions, newId, pipelines, skills, tasks, workProducts } from "@hindsight-os/db";
import type { Pipeline, PipelineHealth, Task } from "@hindsight-os/shared";
import { createBusinessFunction, createCompany, createTask, createTeam, hireAgent } from "../support/fixtures";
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

/** Spec §6.7: a stage names the skill its tasks use. Its team is the team of its pipeline's function. */
describe("the skill of a stage", () => {
  /** A skill row. A null team is a skill of the organization. */
  async function aSkill(slug: string, teamId: string | null, inCompany = companyId): Promise<string> {
    const id = newId();
    await ctx.db.insert(skills).values({ id, companyId: inCompany, teamId, slug, name: slug });
    return id;
  }
  const patchSkill = (pipelineId: string, stageId: string, skillId: string | null) => ctx.request("PATCH", `${base()}/pipelines/${pipelineId}/stages/${stageId}`, { skillId });
  const skillOf = (made: Pipeline, key: string) => made.stages.find((entry) => entry.key === key)?.skillId;

  /** A pipeline of a team's function, and a second team. */
  async function aTeamPipeline() {
    const team = await createTeam(ctx, companyId, { name: "Support", slug: "support" });
    const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Answer tickets", slug: "answer-tickets" });
    const made = await pipeline({ key: "skill-stages" });
    await ctx.db.update(pipelines).set({ businessFunctionId: fn.id }).where(eq(pipelines.id, made.pipeline.id));
    const other = await createTeam(ctx, companyId, { name: "Sales", slug: "sales" });
    return { ...made, teamId: team.id as string, otherTeamId: other.id as string };
  }

  it("saves a skill of its team and a skill of the organization, and null takes the skill off", async () => {
    const { pipeline: made, stage, teamId } = await aTeamPipeline();
    const teamSkill = await aSkill("answering", teamId);
    const orgSkill = await aSkill("writing", null);
    const first = await patchSkill(made.id, stage("triage").id, teamSkill);
    expect(first.status).toBe(200);
    expect(skillOf((await first.json()) as Pipeline, "triage")).toBe(teamSkill);
    expect(skillOf((await (await patchSkill(made.id, stage("triage").id, orgSkill)).json()) as Pipeline, "triage")).toBe(orgSkill);
    expect(skillOf((await (await patchSkill(made.id, stage("triage").id, null)).json()) as Pipeline, "triage")).toBeNull();
  });

  it("refuses a skill of another team with 400, and keeps the stage as it was", async () => {
    const { pipeline: made, stage, otherTeamId } = await aTeamPipeline();
    const foreign = await aSkill("selling", otherTeamId);
    expect((await patchSkill(made.id, stage("triage").id, foreign)).status).toBe(400);
    expect(skillOf(await json<Pipeline>("GET", `/pipelines/${made.id}`), "triage")).toBeNull();
  });

  it("on a pipeline with no function, accepts a skill of the organization and refuses a skill of a team", async () => {
    const { pipeline: made, stage } = await pipeline({ key: "skill-stages" });
    const team = await createTeam(ctx, companyId, { name: "Support", slug: "support" });
    expect((await patchSkill(made.id, stage("triage").id, await aSkill("answering", team.id))).status).toBe(400);
    expect((await patchSkill(made.id, stage("triage").id, await aSkill("writing", null))).status).toBe(200);
  });

  it("reads the team of a function that names the pipeline, as a function made by hand does", async () => {
    const made = await pipeline({ key: "skill-stages" });
    const team = await createTeam(ctx, companyId, { name: "Support", slug: "support" });
    await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Answer tickets", slug: "answer-tickets", pipelineId: made.pipeline.id });
    expect((await patchSkill(made.pipeline.id, made.stage("triage").id, await aSkill("answering", team.id))).status).toBe(200);
  });

  it("reads the oldest function when two functions name the pipeline, so the answer is the same each time", async () => {
    const made = await pipeline({ key: "skill-stages" });
    const first = await createTeam(ctx, companyId, { name: "Support", slug: "support" });
    const second = await createTeam(ctx, companyId, { name: "Sales", slug: "sales" });
    const support = await createBusinessFunction(ctx, companyId, { teamId: first.id, name: "Answer tickets", slug: "answer-tickets", pipelineId: made.pipeline.id });
    const sales = await createBusinessFunction(ctx, companyId, { teamId: second.id, name: "Sell", slug: "sell", pipelineId: made.pipeline.id });
    const stageId = made.stage("triage").id;
    const answering = await aSkill("answering", first.id);
    const selling = await aSkill("selling", second.id);
    const olderIs = async (fnId: string) => ctx.db.update(businessFunctions).set({ createdAt: new Date("2025-01-01T00:00:00Z") }).where(eq(businessFunctions.id, fnId));
    const newerIs = async (fnId: string) => ctx.db.update(businessFunctions).set({ createdAt: new Date("2026-01-01T00:00:00Z") }).where(eq(businessFunctions.id, fnId));
    // The oldest function gives the team. A read in the order of the rows on disk cannot follow both dates below.
    await olderIs(support.id);
    await newerIs(sales.id);
    expect((await patchSkill(made.pipeline.id, stageId, answering)).status).toBe(200);
    expect((await patchSkill(made.pipeline.id, stageId, selling)).status).toBe(400);
    await olderIs(sales.id);
    await newerIs(support.id);
    expect((await patchSkill(made.pipeline.id, stageId, selling)).status).toBe(200);
    expect((await patchSkill(made.pipeline.id, stageId, answering)).status).toBe(400);
  });

  it("saves the description of a stage, and changes no other value of the stage", async () => {
    const { pipeline: made, stage } = await aTeamPipeline();
    const description = "The page written against the outline and the style guide.";
    const res = await ctx.request("PATCH", `${base()}/pipelines/${made.id}/stages/${stage("working").id}`, { description });
    expect(res.status).toBe(200);
    const after = (await json<Pipeline>("GET", `/pipelines/${made.id}`)).stages.find((entry) => entry.key === "working");
    expect(after).toEqual({ ...stage("working"), description });
  });

  it("saves a description of 2,000 characters and refuses one of 2,001", async () => {
    const { pipeline: made, stage } = await aTeamPipeline();
    const patch = (description: string) => ctx.request("PATCH", `${base()}/pipelines/${made.id}/stages/${stage("working").id}`, { description });
    expect((await patch("a".repeat(2000))).status).toBe(200);
    const res = await patch("a".repeat(2001));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { details: { fields: Array<{ path: string }> } } }).error.details.fields.map((field) => field.path)).toEqual(["description"]);
    expect((await json<Pipeline>("GET", `/pipelines/${made.id}`)).stages.find((entry) => entry.key === "working")?.description).toHaveLength(2000);
  });

  it("refuses the organization's copy of a built-in skill with 409, and the stage keeps its skill", async () => {
    const { pipeline: made, stage, teamId } = await aTeamPipeline();
    const had = await aSkill("answering", teamId);
    expect((await patchSkill(made.id, stage("triage").id, had)).status).toBe(200);
    const [builtIn] = await ctx.db.select({ id: skills.id }).from(skills).where(and(eq(skills.companyId, companyId), isNull(skills.teamId), eq(skills.slug, "memory-protocol")));
    const res = await patchSkill(made.id, stage("triage").id, builtIn!.id);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string; details: { field: string } } }).error).toMatchObject({ code: "built_in_skill", details: { field: "skillId" } });
    expect(skillOf(await json<Pipeline>("GET", `/pipelines/${made.id}`), "triage")).toBe(had);
  });

  it("refuses a skill of the team that is off with 400, and the stage keeps its skill", async () => {
    const { pipeline: made, stage, teamId } = await aTeamPipeline();
    const had = await aSkill("answering", teamId);
    expect((await patchSkill(made.id, stage("triage").id, had)).status).toBe(200);
    const off = await aSkill("escalating", teamId);
    await ctx.db.update(skills).set({ enabled: false }).where(eq(skills.id, off));
    const res = await patchSkill(made.id, stage("triage").id, off);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { details: { field: string } } }).error.details).toMatchObject({ field: "skillId" });
    expect(skillOf(await json<Pipeline>("GET", `/pipelines/${made.id}`), "triage")).toBe(had);
  });

  it("saves the name, the description, the owner and the skill of a stage in 1 request", async () => {
    const { pipeline: made, stage, teamId } = await aTeamPipeline();
    const owner = (await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } })) as { id: string };
    const skillId = await aSkill("answering", teamId);
    const values = { name: "Draft", description: "The page written against the outline.", ownerAgentId: owner.id, skillId };
    const res = await ctx.request("PATCH", `${base()}/pipelines/${made.id}/stages/${stage("working").id}`, values);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Pipeline).stages.find((entry) => entry.key === "working")).toEqual({ ...stage("working"), ...values, ownerAgentName: "Writer" });
  });

  it("refuses a skill of another organization", async () => {
    const { pipeline: made, stage } = await pipeline({ key: "skill-stages" });
    const other = (await createCompany(ctx, { name: "Elsewhere", slug: "elsewhere" })).id;
    expect((await patchSkill(made.id, stage("triage").id, await aSkill("elsewhere", null, other))).status).toBe(400);
  });
});
