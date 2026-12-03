import { eq } from "drizzle-orm";
import { taskBlockers } from "@hindsight-os/db";
import { wakeSection } from "../../src/runtime/prompt/wake";
import type { PromptInput } from "../../src/runtime/prompt/types";
import type { RunEffects } from "@hindsight-os/shared";
import { boundAgent, finishRun, createCompany, createTask, createTeam, hireAgent, startRun, wakesFor } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext({}, { runtime: "manual" }); });
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const afterMinutes = (n: number) => new Date(Date.now() + n * 60_000);

async function replay(sameOwner = false) {
  const { id: companyId } = await createCompany(ctx);
  const base = `/api/v1/companies/${companyId}`;
  const lead = await hireAgent(ctx, companyId, { name: "Producer" });
  const reviewer = await hireAgent(ctx, companyId, { name: "Reviewer" });
  const editor = await hireAgent(ctx, companyId, { name: "Editor" });
  await createTeam(ctx, companyId, { name: "Video", slug: "video", leadAgentId: lead.id, agentIds: [lead.id, reviewer.id, editor.id] });
  const review = await createTask(ctx, companyId, { title: "Review the cut" });
  const rewrite = await createTask(ctx, companyId, { title: "Rewrite the cut", status: "todo", assignee: { kind: "agent", id: editor.id } });
  const editorRun = await startRun(ctx, companyId, editor.id, rewrite.id);
  const block = await ctx.request("POST", `/api/v1/agents/me/tasks/${rewrite.id}/block`,
    { blockedByTaskIds: [review.id], reason: "Waiting for the reviewer's revisions." }, boundAgent(editor.apiKey.token, editorRun.id));
  expect(block.status).toBe(200);
  await finishRun(ctx, editorRun.id, { outcome: "blocked" });
  expect((await ctx.runtime.tick()).refused).toBe(1);
  await ctx.request("POST", `${base}/tasks/${rewrite.id}/comments`, { body: "Please revise the narration." });
  expect((await ctx.runtime.tick()).refused).toBe(1);
  const refused = (await wakesFor(ctx, companyId, editor.id)).filter(w => w.refusedCode === "dependency");
  expect(refused).toHaveLength(2);
  const [blocker] = await ctx.db.select().from(taskBlockers).where(eq(taskBlockers.taskId, rewrite.id));
  expect(blocker).toMatchObject({ cause: "dependency", runId: editorRun.id, wakeId: null });
  const reviewOwner = sameOwner ? editor : reviewer;
  expect((await ctx.request("PATCH", `${base}/tasks/${review.id}`, { assignee: { kind: "agent", id: reviewOwner.id } })).status).toBe(200);
  const check = async (effects: Partial<RunEffects> = {}) => {
    const run = await startRun(ctx, companyId, reviewOwner.id, review.id, "scheduled");
    await ctx.runtime.runs.finish(run.id, { status: "completed", exitCode: 0, signal: null, usage: null, costCents: null, summary: null,
      failureCode: null, failureMessage: null, result: {}, outcome: "advanced",
      effects: { comments: 0, taskPatches: 0, documents: 0, childTasks: 0, blocked: false, reviewRequested: false, wakeScheduled: true, ...effects } });
  };
  const pages = async () => (await wakesFor(ctx, companyId, lead.id)).filter(w => w.reason === "supervision");
  return { companyId, base, review, rewrite, refused, check, pages };
}

it("pages the Producer once about the single review edge and the refused Editor wake", async () => {
  const { review, rewrite, refused, check, pages } = await replay();
  await check();
  await check();
  await ctx.runtime.supervisor.pageLeads(afterMinutes(31));
  expect(await pages()).toHaveLength(0);
  await check({ comments: 1, wakeScheduled: false });
  await ctx.runtime.supervisor.pageLeads(afterMinutes(29));
  expect(await pages()).toHaveLength(0);
  await Promise.all([ctx.runtime.supervisor.pageLeads(afterMinutes(31)), ctx.runtime.supervisor.pageLeads(afterMinutes(31))]);
  const [page] = await pages();
  expect(page?.payload.stalls).toEqual([expect.objectContaining({ cause: "stalled_review_handoff", taskId: review.id, taskIdentifier: review.identifier,
    blockedTaskId: rewrite.id, blockedTaskIdentifier: rewrite.identifier, refusedWakeId: expect.stringMatching(refused.map(w => w.id).join("|")) })]);
  const prompt = wakeSection({ wakeReason: "supervision", wakePayload: page!.payload } as PromptInput).join("\n");
  for (const id of [review.id, rewrite.id]) expect(prompt).toContain(id);
  expect(prompt).toContain("request_task_changes");
  for (let i = 0; i < 4; i++) await check();
  await ctx.runtime.supervisor.pageLeads(afterMinutes(121));
  expect(await pages()).toHaveLength(1);
});

it("keeps the lead quiet when the same agent owns both dependent tasks", async () => {
  const { check, pages } = await replay(true);
  for (let i = 0; i < 3; i++) await check();
  await ctx.runtime.supervisor.pageLeads(afterMinutes(31));
  expect(await pages()).toHaveLength(0);
});

it.each(["revision", "title", "priority", "productive run"] as const)("requires three checks after an intervening %s", async change => {
  const { review, rewrite, base, check, pages } = await replay();
  await check();
  if (change === "revision") {
    expect((await ctx.request("POST", `${base}/documents`, { ownerKind: "task", ownerId: rewrite.id, title: "Cut", body: "Revised narration" })).status).toBe(201);
  } else if (change === "title") {
    expect((await ctx.request("PATCH", `${base}/tasks/${rewrite.id}`, { title: "Revised cut title" })).status).toBe(200);
  } else if (change === "priority") {
    expect((await ctx.request("PATCH", `${base}/tasks/${review.id}`, { priority: 1 })).status).toBe(200);
  } else {
    await check({ documents: 1 });
  }
  await check();
  await check();
  await ctx.runtime.supervisor.pageLeads(afterMinutes(31));
  expect(await pages()).toHaveLength(0);
  await check();
  await ctx.runtime.supervisor.pageLeads(afterMinutes(31));
  expect(await pages()).toHaveLength(1);
});

it("finds the refusal even after a coalesced wake replaces the board sentence", async () => {
  const { companyId, rewrite, check, pages } = await replay();
  await ctx.runtime.blockers.block(null, { companyId, taskId: rewrite.id, cause: "coalesced", params: { agent: "Editor" } });
  for (let i = 0; i < 3; i++) await check();
  await ctx.runtime.supervisor.pageLeads(afterMinutes(31));
  expect(await pages()).toHaveLength(1);
});

it("requires a refusal on the current edge when a dependency is removed and recreated", async () => {
  const { base, review, rewrite, check, pages } = await replay();
  const detail = await (await ctx.request("GET", `${base}/tasks/${rewrite.id}`)).json();
  expect(detail.relations).toHaveLength(1);
  expect((await ctx.request("DELETE", `${base}/relations/${detail.relations[0].id}`)).status).toBe(204);
  const nextEdge = await ctx.request("POST", `${base}/tasks/${review.id}/relations`, { relatedTaskId: rewrite.id, kind: "blocks" });
  expect(nextEdge.status).toBe(201);
  for (let i = 0; i < 3; i++) await check();
  await ctx.runtime.supervisor.pageLeads(afterMinutes(31));
  expect(await pages()).toHaveLength(0);
});

it("keeps a publication with scheduled checks and a future wake quiet", async () => {
  const { id: companyId } = await createCompany(ctx);
  const lead = await hireAgent(ctx, companyId, { name: "Publisher" });
  await createTeam(ctx, companyId, { name: "News", slug: "news", leadAgentId: lead.id, agentIds: [lead.id] });
  const task = await createTask(ctx, companyId, { title: "Publish tomorrow", assignee: { kind: "agent", id: lead.id } });
  for (let i = 0; i < 3; i++) {
    const run = await startRun(ctx, companyId, lead.id, task.id, "scheduled");
    await ctx.runtime.runs.finish(run.id, { status: "completed", exitCode: 0, signal: null, usage: null, costCents: null, summary: null, outcome: "advanced",
      effects: { comments: 0, taskPatches: 0, documents: 0, childTasks: 0, blocked: false, reviewRequested: false, wakeScheduled: true },
      failureCode: null, failureMessage: null, result: {} });
  }
  await ctx.runtime.wakes.enqueue(null, { companyId, agentId: lead.id, taskId: task.id, reason: "scheduled", detail: "Publish", requestedBy: null, notBefore: afterMinutes(24 * 60) });
  expect(await ctx.runtime.supervisor.pageLeads(afterMinutes(121))).toBe(0);
});
