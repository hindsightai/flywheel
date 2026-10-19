import { asAgent, createCompany, createTask, hireAgent, startRun, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

async function company() {
  const c = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, c.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
  return { id: c.id, agent };
}

/**
 * A task the agent is already working on: assigned, the assignment wake admitted, and its first run finished — the
 * state an agent asks for an approval from. Without the tick the assignment wake is still pending and P2's wake
 * service folds the approve wake into it, which stamps its own `coalesced` sentence on the task.
 */
async function taskInProgress(companyId: string, agentId: string, title: string) {
  const task = (await createTask(ctx, companyId, { title, assignee: { kind: "agent", id: agentId } })) as { id: string; identifier: string };
  await ctx.runtime.tick();
  await ctx.runtime.drain();
  return task;
}

describe("approvals", () => {
  it("an agent asks, the task says why it stopped, the operator approves, and the agent is woken", async () => {
    const { id, agent } = await company();
    const task = await taskInProgress(id, agent.id, "Ship it");
    const asked = await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200 on ads", rationale: "The campaign needs a budget.", taskIds: [task.id] }, asAgent(agent.apiKey.token));
    expect(asked.status).toBe(201);
    const approval = (await asked.json()) as { id: string; status: string; kind: string; requestedBy: { kind: string; id: string } };
    expect(approval).toMatchObject({ status: "pending", kind: "generic", requestedBy: { kind: "agent", id: agent.id } });

    const blocked = await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}`)).json();
    expect(blocked.blockedReason).toMatchObject({ code: "approval_pending", params: { title: "Spend $200 on ads", agent: "Writer" } });

    const decided = await ctx.request("POST", `/api/v1/companies/${id}/approvals/${approval.id}/approve`, { decisionNote: "Go ahead." });
    expect(decided.status).toBe(200);
    expect(await decided.json()).toMatchObject({ status: "approved", decisionNote: "Go ahead.", decidedBy: { kind: "user" } });
    // The blocker is gone and the requester has an approval_approved wake.
    expect((await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    expect((await wakesFor(ctx, id, agent.id)).some((w) => w.reason === "approval_approved")).toBe(true);
  });

  it("rejects with a note, leaves the task unblocked, and wakes nobody", async () => {
    const { id, agent } = await company();
    const task = await taskInProgress(id, agent.id, "Ship it");
    const approval = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Buy a server", taskIds: [task.id] }, asAgent(agent.apiKey.token))).json()) as { id: string };
    const res = await ctx.request("POST", `/api/v1/companies/${id}/approvals/${approval.id}/reject`, { decisionNote: "Not this quarter." });
    expect(await res.json()).toMatchObject({ status: "rejected", decisionNote: "Not this quarter." });
    expect((await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    expect((await wakesFor(ctx, id, agent.id)).some((w) => w.reason === "approval_approved")).toBe(false);
  });

  it("asks for a revision, and only the requester may resubmit", async () => {
    const { id, agent } = await company();
    const other = (await hireAgent(ctx, id, { role: "designer", name: "Intern" })) as { apiKey: { token: string } };
    const approval = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Rename the product", rationale: "v1" }, asAgent(agent.apiKey.token))).json()) as { id: string };
    const revision = await ctx.request("POST", `/api/v1/companies/${id}/approvals/${approval.id}/request-revision`, { decisionNote: "Say what it costs." });
    expect(await revision.json()).toMatchObject({ status: "revision_requested", decisionNote: "Say what it costs." });
    // The operator has no Resubmit: only whoever asked can send it back.
    expect((await ctx.request("POST", "/api/v1/agents/me/approvals/" + approval.id + "/resubmit", { rationale: "v2, $0." }, asAgent(other.apiKey.token))).status).toBe(403);
    const resubmitted = await ctx.request("POST", `/api/v1/agents/me/approvals/${approval.id}/resubmit`, { rationale: "v2, $0." }, asAgent(agent.apiKey.token));
    expect(await resubmitted.json()).toMatchObject({ status: "pending", rationale: "v2, $0." });
  });

  it("carries comments and the linked tasks on the detail, and lists only what needs the operator by default", async () => {
    const { id, agent } = await company();
    const task = await taskInProgress(id, agent.id, "Ship it");
    const approval = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200", taskIds: [task.id] }, asAgent(agent.apiKey.token))).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${id}/approvals/${approval.id}/comments`, { body: "What is the return?" })).status).toBe(201);
    expect((await ctx.request("POST", `/api/v1/agents/me/approvals/${approval.id}/comments`, { body: "Three new customers." }, asAgent(agent.apiKey.token))).status).toBe(201);
    const detail = await (await ctx.request("GET", `/api/v1/companies/${id}/approvals/${approval.id}`)).json();
    expect(detail.comments).toHaveLength(2);
    expect(detail.tasks[0]).toMatchObject({ identifier: task.identifier });

    expect((await (await ctx.request("GET", `/api/v1/companies/${id}/approvals`)).json()).items as unknown[]).toHaveLength(1);
    await ctx.request("POST", `/api/v1/companies/${id}/approvals/${approval.id}/approve`, {});
    expect((await (await ctx.request("GET", `/api/v1/companies/${id}/approvals`)).json()).items as unknown[]).toHaveLength(0);
    expect((await (await ctx.request("GET", `/api/v1/companies/${id}/approvals?status=all`)).json()).items as unknown[]).toHaveLength(1);
  });

  it("re-blocks a task with the next open governance cause and never leaves two blockers", async () => {
    const { id, agent } = await company();
    const task = await taskInProgress(id, agent.id, "Two asks");
    const first = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "First", taskIds: [task.id] }, asAgent(agent.apiKey.token))).json()) as { id: string };
    const second = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Second", taskIds: [task.id] }, asAgent(agent.apiKey.token))).json()) as { id: string };
    await ctx.request("POST", `/api/v1/companies/${id}/approvals/${first.id}/approve`, {});
    const after = await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}`)).json();
    expect(after.blockedReason).toMatchObject({ code: "approval_pending", params: { title: "Second" } });
    await ctx.request("POST", `/api/v1/companies/${id}/approvals/${second.id}/approve`, {});
    expect((await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    const history = (await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}/blockers`)).json()).items as { resolvedAt: string | null }[];
    expect(history.filter((row) => row.resolvedAt === null)).toHaveLength(0);
  });

  it("keeps an open approval's sentence through a run that advances the task", async () => {
    const { id, agent } = await company();
    const task = await taskInProgress(id, agent.id, "Ship it");
    await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200 on ads", taskIds: [task.id] }, asAgent(agent.apiKey.token));
    const waiting = await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}`)).json();
    expect(waiting.blockedReason).toMatchObject({ code: "approval_pending", params: { title: "Spend $200 on ads" } });

    // A run goes ahead on the task anyway (the operator asked for one) and gets work done: a comment, so the outcome is `advanced`.
    expect((await ctx.request("POST", `/api/v1/companies/${id}/agents/${agent.id}/wakeup`, { taskId: task.id })).status).toBe(202);
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const runs = (await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}/runs`)).json()).items as { status: string; outcome: string | null }[];
    expect(runs[0]).toMatchObject({ status: "completed", outcome: "advanced" });

    // The operator still owes an answer, so the sentence is still true: same cause, same clock, and no second blocker row.
    const after = await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}`)).json();
    expect(after.blockedReason).toMatchObject({ code: "approval_pending", params: { title: "Spend $200 on ads", agent: "Writer" } });
    expect(after.blockedReason.since).toBe(waiting.blockedReason.since);
    const history = (await (await ctx.request("GET", `/api/v1/companies/${id}/tasks/${task.id}/blockers`)).json()).items as { cause: string; resolvedAt: string | null }[];
    expect(history.filter((row) => row.resolvedAt === null)).toHaveLength(1);
    expect(history.filter((row) => row.cause === "approval_pending")).toHaveLength(1);
  });

  it("needs the approval-request claim and a key, not a run", async () => {
    const { id, agent } = await company();
    const run = await startRun(ctx, id, agent.id, null);
    expect(run.status).toBe("running");
    await ctx.request("PATCH", `/api/v1/companies/${id}/agents/${agent.id}/trust`, { revokedClaims: ["governance:approvals:request"] });
    const refused = await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Spend $200" }, asAgent(agent.apiKey.token));
    expect(refused.status).toBe(403);
    expect((await refused.json()).error).toMatchObject({ code: "missing_claim", message: "Writer is not allowed to ask for approval." });
    // Nobody may decide through the agent door, whatever its claims say.
    expect((await ctx.request("POST", `/api/v1/agents/me/approvals/${run.id}/approve`, {}, asAgent(agent.apiKey.token))).status).toBe(404);
  });
});
