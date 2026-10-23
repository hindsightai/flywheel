import { createCompany, createGoal, createTask, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

// Spec §7a, through the fake: recall at run start, synchronous feedback and verdict retains, goal-close extraction. Nothing here is on screen.
let ctx: TestContext;
let companyId: string;
let agentId: string;
let agentKey: string;
const bankId = "hos-acme";
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const hired = await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } });
  agentId = hired.id;
  agentKey = hired.apiKey.token;
});
afterAll(() => ctx.close());

const me = () => ({ kind: "agent" as const, id: agentId });
const run = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};
const comment = (taskId: string, body: string, headers?: Record<string, string>) => ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${taskId}/comments`, { body }, headers);
/** Retains run after the write commits (fire-and-forget), so wait for the fake bank to hold `n` items, bounded. */
async function retained(n: number) {
  const deadline = Date.now() + 2000;
  for (;;) {
    const items = ctx.hindsight.retained(bankId);
    if (items.length >= n || Date.now() > deadline) return items;
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe("memory underneath", () => {
  it("a run's prompt carries what was retained in the agent's read scope, and the run log records only the count", async () => {
    await ctx.hindsight.retain(bankId, [{ content: "The ICP dislikes jargon.", tags: ["agent:writer", "company", "kind:feedback"], scopes: [["agent:writer"], ["company"]], documentId: null }]);
    const t = await createTask(ctx, companyId, { title: "Write the jargon-free hook", assignee: me(), status: "todo" });
    await run();
    const call = ctx.fakeAdapter.calls.at(-1)!;
    expect(call.prompt).toContain("## What you and your team already know");
    expect(call.prompt).toContain("- The ICP dislikes jargon.");
    const runRow = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${t.id}`)).json()).items[0];
    const events = await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs/${runRow.id}/events`)).json();
    const built = events.items.find((e: { kind: string; data: { message?: string } }) => e.kind === "system" && e.data.message === "prompt built");
    expect(built.data.memories).toBe(1);
    expect(JSON.stringify(built.data)).not.toContain("jargon");
  });

  it("an operator comment on an agent's task is retained with the §7a tag set and explicit scopes", async () => {
    const goal = await createGoal(ctx, companyId, { title: "Video One", slug: "video-1", owner: null });
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "in_progress", goalId: goal.id });
    expect((await comment(t.id, "Less jargon, please.")).status).toBe(201);
    const items = await retained(1);
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      content: "Less jargon, please.",
      tags: ["agent:writer", "company", "goal:video-1", `task:${t.identifier}`, "kind:feedback"],
      scopes: [["agent:writer"], ["company"]],
      context: `operator comment on ${t.identifier}`,
      documentId: null,
    });
  });

  it("an operator comment queued behind a running run is retained when the next run delivers it", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "todo" });
    ctx.fakeAdapter.behave({ sleepMs: 60_000 });
    await ctx.runtime.tick();
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${t.id}/queued-comments`, { body: "Lead with the offer.", mode: "interrupt" })).status).toBe(201);
    await ctx.runtime.drain(); // the interrupt cancelled the run; nothing is retained until the comment is delivered
    expect(ctx.hindsight.retained(bankId)).toHaveLength(0);
    ctx.fakeAdapter.behave({});
    await run();
    const items = await retained(1);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ content: "Lead with the offer.", tags: expect.arrayContaining(["agent:writer", `task:${t.identifier}`, "kind:feedback"]), context: `operator comment on ${t.identifier}` });
    expect(ctx.fakeAdapter.calls.at(-1)!.prompt).toContain("Lead with the offer.");
  });

  it("a thumbs down on an agent's comment is remembered as a verdict on its words; one on a person's comment is not", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "in_progress" });
    const theirs = await (await comment(t.id, "Here is a hook with three buzzwords.", { authorization: `Bearer ${agentKey}` })).json();
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/comments/${theirs.id}/reaction`, { verdict: "down" });
    expect(res.status).toBe(204);
    const items = await retained(1);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ content: "The operator marked this as not helpful:\n\nHere is a hook with three buzzwords.", tags: expect.arrayContaining(["agent:writer", `task:${t.identifier}`, "kind:feedback"]), context: `operator reaction on ${t.identifier}` });

    const mine = await (await comment(t.id, "Noted.")).json();
    await retained(2); // the operator's comment itself is retained
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/comments/${mine.id}/reaction`, { verdict: "up" })).status).toBe(204);
    await new Promise((r) => setTimeout(r, 50));
    expect(ctx.hindsight.retained(bankId)).toHaveLength(2);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/comments/${theirs.id}/reaction`, { verdict: "sideways" })).status).toBe(400);
  });

  it("an agent's own comment on its task retains nothing", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "in_progress" });
    expect((await comment(t.id, "On it.", { authorization: `Bearer ${agentKey}` })).status).toBe(201);
    await new Promise((r) => setTimeout(r, 50));
    expect(ctx.hindsight.retained(bankId)).toHaveLength(0);
    expect(ctx.hindsight.calls.filter((c) => c.operation === "retain")).toHaveLength(0);
  });

  it("an operator verdict from in_review is retained with the latest operator comment appended", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "in_review" });
    await comment(t.id, "Tighten the first line.");
    await retained(1);
    const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${t.id}`, { status: "todo" });
    expect(res.status).toBe(200);
    const items = await retained(2);
    expect(items[1]).toMatchObject({ content: `Verdict on ${t.identifier}: changes requested\n\nTighten the first line.`, tags: expect.arrayContaining(["agent:writer", "company", `task:${t.identifier}`, "kind:feedback"]), context: `operator verdict on ${t.identifier}` });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${t.id}`, { status: "in_review" });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${t.id}`, { status: "done" });
    expect((await retained(3))[2]?.content).toMatch(/^Verdict on .*: approved/);
  });

  it("goal close retains one item per document of the goal and its tasks with spec §7a document ids, asynchronously", async () => {
    const goal = await createGoal(ctx, companyId, { title: "Video One", slug: "video-1", owner: null });
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "done", goalId: goal.id });
    await ctx.request("POST", `/api/v1/companies/${companyId}/documents`, { ownerKind: "task", ownerId: t.id, key: "script", title: "Script", body: "# S1" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/documents`, { ownerKind: "goal", ownerId: goal.id, key: "brief", title: "Brief", body: "One great video." });
    await ctx.request("POST", `/api/v1/companies/${companyId}/documents`, { ownerKind: "goal", ownerId: goal.id, key: "empty", title: "Empty", body: "" });
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/goals/${goal.id}`, { status: "achieved" })).status).toBe(200);
    const items = await retained(2);
    expect(items.map((i) => i.documentId).sort()).toEqual([`goal/video-1/brief`, `goal/video-1/task/${t.identifier}/script`]);
    const script = items.find((i) => i.documentId?.endsWith("/script"))!;
    expect(script).toMatchObject({ content: "# Script\n\n# S1", tags: ["goal:video-1", `task:${t.identifier}`, "company", "kind:work"], scopes: [["company"]] });
    expect(script.context).toContain("achieved");
  });

  it("a Hindsight outage fails neither the operator's comment nor the agent's run", async () => {
    const t = await createTask(ctx, companyId, { title: "Hook", assignee: me(), status: "todo" });
    ctx.hindsight.setUnreachable("down");
    expect((await comment(t.id, "Less jargon.")).status).toBe(201);
    await run();
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/runs?taskId=${t.id}`)).json()).items[0].status).toBe("completed");
    expect(ctx.fakeAdapter.calls.at(-1)!.prompt).not.toContain("## What you and your team already know");
    ctx.hindsight.setUnreachable(null);
    expect(ctx.hindsight.retained(bankId)).toHaveLength(0);
  });
});
