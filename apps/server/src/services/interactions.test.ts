import { eq } from "drizzle-orm";
import { taskInteractions } from "@hindsight-os/db";
import type { TaskInteraction } from "@hindsight-os/shared";
import { asAgent, createCompany, createTask, hireAgent, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { DELIVERY_MAX_ATTEMPTS } from "./interactions";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

/**
 * A question asked and answered while the asking agent was paused, so its wake was refused and the answer is still
 * undelivered. The task is left in review, which is the one open status `resume` does not wake, so the only wake in
 * play afterwards is the delivery retry's own.
 */
async function undelivered() {
  const company = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
  const task = (await createTask(ctx, company.id, { title: "Pick a name", assignee: { kind: "agent", id: agent.id } })) as { id: string };
  await ctx.runtime.tick();
  await ctx.runtime.drain();
  await ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${task.id}`, { status: "in_review" });
  const asked = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Go?", payload: { prompt: "Go?" } }, asAgent(agent.apiKey.token))).json()) as { id: string };
  await ctx.request("POST", `/api/v1/companies/${company.id}/agents/${agent.id}/pause`);
  const answered = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/interactions/${asked.id}/accept`, {})).json()) as TaskInteraction;
  expect(answered).toMatchObject({ status: "accepted", delivery: "failed" });
  return { companyId: company.id, agent, task, interactionId: asked.id };
}

const read = async (companyId: string, taskId: string, id: string): Promise<TaskInteraction> => {
  const list = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}/interactions`)).json()) as { items: TaskInteraction[] };
  return list.items.find((row) => row.id === id)!;
};

describe("the answer's delivery retry", () => {
  it("delivers a refused answer again once the agent can be woken, and counts the attempt", async () => {
    const { companyId, agent, task, interactionId } = await undelivered();
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/resume`);
    expect((await wakesFor(ctx, companyId, agent.id)).filter((w) => w.reason === "question_answered" && w.status !== "refused")).toHaveLength(0);

    // The registered phase, through the tick that owns it: a minute after the failure, the answer is delivered again.
    await ctx.runtime.tick(new Date(Date.now() + 61_000));
    expect(await read(companyId, task.id, interactionId)).toMatchObject({ delivery: "pending" });
    expect((await wakesFor(ctx, companyId, agent.id)).filter((w) => w.reason === "question_answered" && w.status !== "refused")).toHaveLength(1);
  });

  it("stops after the attempt ceiling, so a wake that can never land is not retried forever", async () => {
    const { companyId, agent, task, interactionId } = await undelivered();
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/resume`);
    await ctx.db.update(taskInteractions).set({ deliveryAttempts: DELIVERY_MAX_ATTEMPTS }).where(eq(taskInteractions.id, interactionId));

    await ctx.runtime.tick(new Date(Date.now() + 61_000));
    expect(await read(companyId, task.id, interactionId)).toMatchObject({ delivery: "failed" });
    expect((await wakesFor(ctx, companyId, agent.id)).filter((w) => w.reason === "question_answered" && w.status !== "refused")).toHaveLength(0);
  });
});
