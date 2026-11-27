import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { lessonInputs, pipelineStages } from "@hindsight-os/db";
import type { RetainItem } from "@hindsight-os/hindsight-client";
import type { Pipeline, Task, WorkProductDetail } from "@hindsight-os/shared";
import { aWrittenNextTask, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, stagesForType, startRun } from "../support/fixtures";
import { createTestContext, silentLog, type TestContext } from "../support/harness";

/**
 * Plan Part B, Task B2: an agent sends a work product back with a note. That is a failed review, and memory keeps it.
 * A move to an earlier stage and a move to the stage it is in both count. A forward move retains no review.
 */
type Agent = { id: string; apiKey: { token: string } };
let ctx: TestContext;
let companyId: string;
let watcher: Agent;
let writer: Agent;
let analyst: Agent;
let functionId: string;
let teamId: string;
let stageIds: Map<string, string>;
const bankId = "hos-acme-battlecards-team";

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
  await json<Pipeline>("PUT", `/pipelines/${made.id}/transitions`, { transitions: ordered.slice(0, -1).map((from, index) => ({ fromStageId: from.id, toStageId: ordered[index + 1]!.id })) });
  teamId = (await createTeam(ctx, companyId, { name: "Battlecards", slug: "battlecards-team", leadAgentId: analyst.id, agentIds: [watcher.id, writer.id, analyst.id] })).id;
  const fn = await createBusinessFunction(ctx, companyId, {
    teamId,
    name: "Battlecards",
    slug: "battlecards",
    pipelineId: made.id,
    deliverableTypes: [{ key: "battlecard", label: "Battlecard", isDeliverable: true, fields: [{ name: "competitor", kind: "text", required: true, identity: true }] }],
  });
  functionId = fn.id;
  stageIds = await stagesForType(ctx, companyId, fn.deliverableTypes[0]!.id, [
    { key: "watched", name: "Watched", ownerAgentId: watcher.id },
    { key: "drafted", name: "Drafted", ownerAgentId: writer.id },
    { key: "review", name: "Review", ownerAgentId: analyst.id },
    { key: "published", name: "Published" },
  ]);
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;
const detailOf = (id: string) => json<WorkProductDetail>("GET", `/work-products/${id}`);
const keyOn = async (agent: Agent, taskId: string) => boundAgent(agent.apiKey.token, (await startRun(ctx, companyId, agent.id, taskId)).id);
/** The task that a reviewer writes for the stage it sends the work back to. */
const REWORK = { title: "Draft the card again", description: "Read the note of the send-back." };
const move = (id: string, body: Record<string, unknown>, key: Record<string, string>) => ctx.request("POST", `/api/v1/agents/me/work-products/${id}/move`, body, key);
const reviews = () => ctx.hindsight.retained(bankId).filter((item) => item.documentId?.startsWith("review:"));
const settle = () => new Promise((r) => setTimeout(r, 50));

/** The retain runs after the commit. Wait for an item whose document id ends with `suffix`, bounded. */
async function reviewEndingWith(suffix: string): Promise<RetainItem | undefined> {
  const deadline = Date.now() + 2000;
  for (;;) {
    const item = reviews().find((i) => i.documentId?.endsWith(suffix));
    if (item || Date.now() > deadline) return item;
    await new Promise((r) => setTimeout(r, 10));
  }
}

/**
 * The finding inputs of a company, with `sourceRef` when given. The server writes a finding input after the retain
 * of the failed review, and nothing waits for it. Wait for at least one row, bounded.
 */
async function findingInputs(companyId: string, sourceRef?: string): Promise<(typeof lessonInputs.$inferSelect)[]> {
  const deadline = Date.now() + 2000;
  for (;;) {
    const rows = await ctx.db.select().from(lessonInputs).where(sourceRef ? and(eq(lessonInputs.companyId, companyId), eq(lessonInputs.sourceRef, sourceRef)) : eq(lessonInputs.companyId, companyId));
    if (rows.length > 0 || Date.now() > deadline) return rows;
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** A new Mem0 card from the Watcher's routine task. The card is in Watched. */
async function aCard(): Promise<{ card: WorkProductDetail; key: Record<string, string> }> {
  await ctx.services.trust.patch(companyId, watcher.id, { canAssignTasks: false });
  const routine = (await createTask(ctx, companyId, { title: "Watch the competitors", businessFunctionId: functionId, assignee: { kind: "agent", id: watcher.id } })) as Task;
  const key = await keyOn(watcher, routine.id);
  const res = await ctx.request("POST", "/api/v1/agents/me/work-products", { typeKey: "battlecard", title: "Mem0 battlecard", fields: { competitor: "Mem0" } }, key);
  expect(res.status, await res.clone().text()).toBe(201);
  return { card: (await res.json()) as WorkProductDetail, key };
}

/** Done on the open task of the stage moves the card on to the next stage. */
async function finishTheStage(cardId: string): Promise<void> {
  const open = (await detailOf(cardId)).tasks.items.find((task) => task.status === "todo")!;
  await aWrittenNextTask(ctx, companyId, cardId);
  expect((await ctx.request("PATCH", `${base()}/tasks/${open.id}`, { status: "done", resolution: "Done." })).status).toBe(200);
}

describe("a failed review", () => {
  it("a send-back to an earlier stage is retained as review:<task>:r1:fail, with the version and the note", async () => {
    const { card } = await aCard();
    await finishTheStage(card.id);
    await finishTheStage(card.id);
    expect((await detailOf(card.id)).stage?.key).toBe("review");
    const review = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === analyst.id)!;
    const key = await keyOn(analyst, review.id);
    for (const body of ["Version one.", "Version two."]) expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body, note: "A version." }, key)).status).toBe(200);

    const res = await move(card.id, { stageKey: "drafted", note: "Cite the pricing page.", task: REWORK }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    const failed = await reviewEndingWith(":fail");
    expect(failed?.documentId).toBe(`review:${review.id}:r1:fail`);
    expect(failed?.content).toBe("Analyst (agent) wrote:\nSent back Mem0 battlecard, version 2: Cite the pricing page.");
    // The Writer reworks it, so the fail is in the Writer's scope.
    expect(failed?.tags).toEqual(expect.arrayContaining(["agent:writer", "kind:review", "review:fail", "fn:battlecards", "competitor:mem0"]));
    expect(failed?.scopes).toEqual([["fn:battlecards"]]);
    expect(failed?.metadata).toMatchObject({ authority: "agent", speaker: "Analyst" });
  });

  it("a send-back with no note is retained, and ends with the version", async () => {
    const { card } = await aCard();
    await finishTheStage(card.id);
    await finishTheStage(card.id);
    const review = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === analyst.id)!;
    const key = await keyOn(analyst, review.id);
    expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body: "Version one.", note: "A version." }, key)).status).toBe(200);
    expect((await move(card.id, { stageKey: "drafted", task: REWORK }, key)).status).toBe(200);
    const failed = await reviewEndingWith(":r1:fail");
    expect(failed?.content).toBe("Analyst (agent) wrote:\nSent back Mem0 battlecard, version 1.");
  });

  it("a send-back to the stage the card is in is retained, and a second one from the same task is round 2", async () => {
    const { card } = await aCard();
    await finishTheStage(card.id);
    const drafting = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === writer.id)!;
    const writerKey = await keyOn(writer, drafting.id);
    const filed = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Review the draft", assigneeAgentId: analyst.id, workProductId: card.id }, writerKey);
    expect(filed.status, await filed.clone().text()).toBe(201);
    const review = (await filed.json()) as Task;
    expect((await ctx.request("PATCH", `${base()}/tasks/${drafting.id}`, { status: "done", resolution: "Drafted." })).status).toBe(200);

    const analystKey = await keyOn(analyst, review.id);
    const res = await move(card.id, { stageKey: "drafted", note: "Fix the 4 defects in my comment.", task: REWORK }, analystKey);
    expect(res.status, await res.clone().text()).toBe(200);
    const first = await reviewEndingWith(":r1:fail");
    expect(first?.documentId).toBe(`review:${review.id}:r1:fail`);
    expect(first?.content).toBe("Analyst (agent) wrote:\nSent back Mem0 battlecard: Fix the 4 defects in my comment.");
    expect(first?.tags).toEqual(expect.arrayContaining(["agent:writer", "kind:review", "review:fail", "fn:battlecards", "competitor:mem0"]));
    expect(first?.scopes).toEqual([["fn:battlecards"]]);

    expect((await move(card.id, { stageKey: "drafted", note: "One defect is still there." }, analystKey)).status).toBe(200);
    const second = await reviewEndingWith(":r2:fail");
    expect(second?.content).toContain("One defect is still there.");
    // The Writer's rework task is still open, so this send-back opens no task. The filer, the Writer, gets the fail.
    const writerTasks = (await detailOf(card.id)).tasks.items.filter((task) => task.status === "todo" && task.assignee?.id === writer.id);
    expect(writerTasks).toHaveLength(1);
    expect(second?.tags).toEqual(expect.arrayContaining(["agent:writer", "review:fail"]));
  });

  it("plan Task C2: a failed review names the skill, the reviewer and the reworker, and writes a finding input", async () => {
    const res = await ctx.request("POST", `${base()}/skills`, { files: [{ path: "SKILL.md", body: "---\nname: doing-a\ndescription: x\n---\n\n# Body\n" }] });
    const skillId = ((await res.json()) as { id: string }).id;
    await ctx.db.update(pipelineStages).set({ skillId }).where(eq(pipelineStages.id, stageIds.get("drafted")!));
    const { card } = await aCard();
    await finishTheStage(card.id);
    await finishTheStage(card.id);
    const review = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === analyst.id)!;
    const key = await keyOn(analyst, review.id);
    expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body: "Version one.", note: "A version." }, key)).status).toBe(200);
    expect((await move(card.id, { stageKey: "drafted", note: "Fix the first line.", task: REWORK }, key)).status).toBe(200);
    const failed = await reviewEndingWith(":r1:fail");
    expect(failed?.tags).toEqual(expect.arrayContaining([`team:${teamId}`, `skill:${skillId}`, "authority:agent", `from-agent:${analyst.id}`, `to-agent:${writer.id}`, `work-product:${card.id}`, "kind:review"]));
    // The scopes stay as they were. A new tag starts no consolidation scope.
    expect(failed?.scopes).toEqual([["fn:battlecards"]]);
    const rows = await findingInputs(companyId, `review:${review.id}:r1:fail`);
    expect(rows.map((row) => ({ kind: row.kind, authority: row.authority, skillId: row.skillId, agentId: row.agentId, teamId: row.teamId, memoryDocumentId: row.memoryDocumentId }))).toEqual([
      { kind: "finding", authority: "agent", skillId, agentId: null, teamId, memoryDocumentId: `review:${review.id}:r1:fail` },
    ]);
    expect(rows[0]!.text).toContain("Fix the first line.");
  });

  it("plan Task C2: a failed review of work with no skill writes the finding input for the reworker", async () => {
    const { card } = await aCard();
    await finishTheStage(card.id);
    await finishTheStage(card.id);
    const review = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === analyst.id)!;
    const key = await keyOn(analyst, review.id);
    expect((await ctx.request("PUT", "/api/v1/agents/me/deliverable", { body: "Version one.", note: "A version." }, key)).status).toBe(200);
    expect((await move(card.id, { stageKey: "drafted", note: "Fix the first line.", task: REWORK }, key)).status).toBe(200);
    const failed = await reviewEndingWith(":r1:fail");
    expect(failed?.tags).toEqual(expect.arrayContaining([`agent:${writer.id}`, "authority:agent"]));
    const rows = await findingInputs(companyId);
    expect(rows.map((row) => ({ skillId: row.skillId, agentId: row.agentId }))).toEqual([{ skillId: null, agentId: writer.id }]);
  });

  it("a forward move retains no review", async () => {
    const { card, key } = await aCard();
    const res = await move(card.id, { stageKey: "drafted", task: { title: "Draft the card", description: "Write the first draft from the sources." } }, key);
    expect(res.status, await res.clone().text()).toBe(200);
    await settle();
    expect(reviews()).toHaveLength(0);
  });

  it("a Hindsight outage does not fail the send-back, and the failed retain is logged", async () => {
    const { card } = await aCard();
    await finishTheStage(card.id);
    await finishTheStage(card.id);
    const review = (await detailOf(card.id)).tasks.items.find((task) => task.status === "todo" && task.assignee?.id === analyst.id)!;
    const key = await keyOn(analyst, review.id);
    const warn = vi.spyOn(silentLog, "warn");
    const retains = () => ctx.hindsight.calls.filter((call) => call.operation === "retain" && call.bankId === bankId).length;
    const before = retains();
    try {
      ctx.hindsight.setUnreachable("down");
      const res = await move(card.id, { stageKey: "drafted", note: "Cite the pricing page.", task: REWORK }, key);
      expect(res.status, await res.clone().text()).toBe(200);
      const documentId = `review:${review.id}:r1:fail`;
      const deadline = Date.now() + 2000;
      while (!warn.mock.calls.some(([message, data]) => message === "retain event failed" && (data as { documentId?: string } | undefined)?.documentId === documentId) && Date.now() < deadline) await settle();
      // The fake records the call, then throws. The memory service logs the failed retain with its document id.
      expect(retains()).toBeGreaterThan(before);
      expect(warn).toHaveBeenCalledWith("retain event failed", expect.objectContaining({ documentId, kind: "review" }));
      expect((await detailOf(card.id)).stage?.key).toBe("drafted");
    } finally {
      ctx.hindsight.setUnreachable(null);
      warn.mockRestore();
    }
    expect(reviews()).toHaveLength(0);
  });
});
