import { eq } from "drizzle-orm";
import { agentWakeupRequests } from "@hindsight-os/db";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
let agentId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  agentId = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })).id;
});
afterAll(() => ctx.close());

const failed = { exitCode: 1, signal: null, usage: null, costCents: null, summary: null, outcome: "failed" as const, effects: null, failureMessage: "boom", result: {} };

describe("run controls", () => {
  it("retry-now answers 202 with a retry wake for a failed run, 409 for a running or exhausted one; the agent's runs list is newest first", async () => {
    const task = await createTask(ctx, companyId, { title: "T", assignee: { kind: "agent", id: agentId }, status: "todo" });
    const running = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: task.id, wakeId: null, invocationSource: "manual", harness: "fake" });
    // The assignment's wake was claimed by this run; otherwise the retry wake would fold into it.
    await ctx.db.update(agentWakeupRequests).set({ status: "claimed", runId: running.id, claimedAt: new Date() }).where(eq(agentWakeupRequests.taskId, task.id));
    await ctx.runtime.runs.start(running.id);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/runs/${running.id}/retry-now`)).status).toBe(409);
    await ctx.runtime.runs.finish(running.id, { ...failed, status: "failed", failureCode: "transient_upstream" });
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/runs/${running.id}/retry-now`);
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.wake).toMatchObject({ reason: "retry", status: "pending", taskId: task.id, payload: { retryOfRunId: running.id, attempt: 2 } });
    expect(body.refused).toBeNull();
    // Attempts are bounded at three: a failed third attempt cannot be retried again (the Wake button is the fresh start).
    const exhausted = await ctx.runtime.runs.create(null, { companyId, agentId, taskId: null, wakeId: null, invocationSource: "retry", harness: "fake", attempt: 3 });
    await ctx.runtime.runs.start(exhausted.id);
    await ctx.runtime.runs.finish(exhausted.id, { ...failed, status: "failed", failureCode: "transient_upstream" });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/runs/${exhausted.id}/retry-now`)).status).toBe(409);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/runs/${task.id}/retry-now`)).status).toBe(404);
    const list = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${agentId}/runs`)).json();
    expect(list.items.map((r: { id: string }) => r.id)).toEqual([exhausted.id, running.id]);
    const other = await hireAgent(ctx, companyId, { name: "Other", title: "O" });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${other.id}/runs`)).json()).items).toEqual([]);
  });
});
