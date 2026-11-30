import { eq } from "drizzle-orm";
import { taskInteractions, toolActionRequests, toolInvocations } from "@hindsight-os/db";
import { mergeMarks } from "../../src/repos/runs";
import { aGrantedCatalog, aPolicy, boundAgent, createCompany, createTask, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { HELD_CALL_QUESTION, RUNTIME_FAULT_QUESTION } from "../../src/routes/agent-governance";

/**
 * Part E, Task E3: a question card asks only about the person's own work. The route reads what the server recorded
 * for the run and the task. It never reads the words of the question.
 */
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const QUESTION = { kind: "questions", title: "Workspace access for the visuals", payload: { questions: [{ id: "q1", prompt: "Can you provide a working workspace?", options: [{ id: "a", label: "Restore this workspace" }, { id: "b", label: "Give the team a new workspace" }] }] } };
const cardsOf = async (companyId: string, taskId: string) => (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, taskId))).filter((row) => row.companyId === companyId);

async function aRunOnATask() {
  const companyId = (await createCompany(ctx)).id;
  const worker = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })) as { id: string; apiKey: { token: string } };
  const task = (await createTask(ctx, companyId, { title: "Add the visuals", assignee: { kind: "agent", id: worker.id } })) as { id: string };
  const run = await startRun(ctx, companyId, worker.id, task.id);
  return { companyId, task, run, key: boundAgent(worker.apiKey.token, run.id) };
}

describe("a run asks the person about its own runtime", () => {
  it("is refused with 409 when the run has a recorded runtime fault, and no card is made", async () => {
    const { companyId, task, run, key } = await aRunOnATask();
    await mergeMarks(ctx.db, run.id, { runtimeFault: { kind: "file_write", path: "/srv/w/_shared/x", error: "Failed to write file /srv/w/_shared/x", at: new Date().toISOString() } });
    const res = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, QUESTION, key);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatchObject({ code: "runtime_fault", message: RUNTIME_FAULT_QUESTION });
    expect(await cardsOf(companyId, task.id)).toHaveLength(0);
  });

  it("opens the card from a run with no fault", async () => {
    const { companyId, task, key } = await aRunOnATask();
    const res = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, QUESTION, key);
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await cardsOf(companyId, task.id)).toHaveLength(1);
  });
});

describe("a run asks the person about a call that already waits on its card", () => {
  it("is refused with 409 while a held tool call of the task waits, and opens the card once nothing is held", async () => {
    const { company, task, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask before writing", policyType: "require_approval", selector: { riskLevel: "write" } });
    const held = await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: { title: "Q4 plan", parent: "roadmap" } }, key);
    expect((await held.json()).status).toBe("awaiting_approval");
    const [request] = await ctx.db.select().from(toolActionRequests).where(eq(toolActionRequests.companyId, company.id));
    expect(request).toMatchObject({ status: "pending", taskId: task!.id });

    const res = await ctx.request("POST", `/api/v1/agents/me/tasks/${task!.id}/interactions`, { ...QUESTION, title: "May I run the read-only script?" }, key);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatchObject({ code: "held_call_pending", message: HELD_CALL_QUESTION });

    // The person decided the call. The next question is about the work, and it opens.
    await ctx.db.update(toolActionRequests).set({ status: "rejected" }).where(eq(toolActionRequests.id, request!.id));
    const next = await ctx.request("POST", `/api/v1/agents/me/tasks/${task!.id}/interactions`, QUESTION, key);
    expect(next.status, await next.clone().text()).toBe(201);
  });

  it("is not refused for a held call of another agent on the same task", async () => {
    const { company, task, key } = await aGrantedCatalog(ctx, ["create_page"], { include: "create_page", withRun: true });
    await aPolicy(ctx, company.id, { name: "Ask before writing", policyType: "require_approval", selector: { riskLevel: "write" } });
    expect((await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__create_page/call", { arguments: { title: "Q4 plan", parent: "roadmap" } }, key)).json()).status).toBe("awaiting_approval");
    // The held call is another agent's, on this task.
    const other = (await hireAgent(ctx, company.id, { name: "Reviewer", title: "Reviewer" })) as { id: string };
    const [request] = await ctx.db.select().from(toolActionRequests).where(eq(toolActionRequests.companyId, company.id));
    await ctx.db.update(toolInvocations).set({ agentId: other.id }).where(eq(toolInvocations.id, request!.invocationId));
    const res = await ctx.request("POST", `/api/v1/agents/me/tasks/${task!.id}/interactions`, QUESTION, key);
    expect(res.status, await res.clone().text()).toBe(201);
  });
});
