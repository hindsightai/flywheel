import { eq } from "drizzle-orm";
import { taskInteractions } from "@hindsight-os/db";
import type { TaskInteraction } from "@hindsight-os/shared";
import { asAgent, createCompany, createTask, hireAgent, wakesFor } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { DELIVERY_MAX_ATTEMPTS } from "../../src/services/interactions";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

/**
 * A question asked and answered while the asking agent was paused, so its wake was refused and the answer is still
 * undelivered. The task is left in review so resuming the agent does not itself trigger a task wake.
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

// A coalesced receipt points at the wake that actually carries the answer to a run.
async function answerDeliveries(companyId: string, agentId: string, interactionId: string) {
  return (await wakesFor(ctx, companyId, agentId)).filter((wake) =>
    wake.payload.interactionId === interactionId && ["pending", "deferred", "claimed"].includes(wake.status));
}

describe("the answer's delivery retry", () => {
  it("delivers a refused answer again once the agent can be woken, and counts the attempt", async () => {
    const { companyId, agent, task, interactionId } = await undelivered();
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/resume`);
    expect(await answerDeliveries(companyId, agent.id, interactionId)).toHaveLength(0);

    // The registered phase, through the tick that owns it: a minute after the failure, the answer is delivered again.
    await ctx.runtime.tick(new Date(Date.now() + 61_000));
    expect(await read(companyId, task.id, interactionId)).toMatchObject({ delivery: "pending" });
    expect(await answerDeliveries(companyId, agent.id, interactionId)).toEqual([expect.objectContaining({ taskId: task.id })]);
    const [row] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.id, interactionId));
    expect(row?.deliveryAttempts).toBe(2);
  });

  it("stops after the attempt ceiling, so a wake that can never land is not retried forever", async () => {
    const { companyId, agent, task, interactionId } = await undelivered();
    await ctx.request("POST", `/api/v1/companies/${companyId}/agents/${agent.id}/resume`);
    await ctx.db.update(taskInteractions).set({ deliveryAttempts: DELIVERY_MAX_ATTEMPTS }).where(eq(taskInteractions.id, interactionId));

    await ctx.runtime.tick(new Date(Date.now() + 61_000));
    expect(await read(companyId, task.id, interactionId)).toMatchObject({ delivery: "failed" });
    expect(await answerDeliveries(companyId, agent.id, interactionId)).toHaveLength(0);
  });
});

describe("whom an answer wakes", () => {
  /** 2026-11-19: the Producer asked on the Publisher's task. The answer woke the Producer, admission refused it, and nobody worked. */
  it("wakes the agent that has the task when another agent asked the question", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const publisher = (await hireAgent(ctx, company.id, { role: "engineer", name: "Publisher" })) as { id: string; apiKey: { token: string } };
    const producer = (await hireAgent(ctx, company.id, { role: "engineer", name: "Producer" })) as { id: string };
    const task = (await createTask(ctx, company.id, { title: "Upload Short 1", assignee: { kind: "agent", id: publisher.id } })) as { id: string };
    await ctx.runtime.tick();
    await ctx.runtime.drain();
    const asked = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Attach the file?", payload: { prompt: "Attach the file?" } }, asAgent(publisher.apiKey.token))).json()) as { id: string };
    // The lead asked it: the question names the Producer as the agent that asked.
    await ctx.db.update(taskInteractions).set({ requestedByAgentId: producer.id }).where(eq(taskInteractions.id, asked.id));

    const answered = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/interactions/${asked.id}/accept`, {})).json()) as TaskInteraction;
    expect(answered).toMatchObject({ status: "accepted", delivery: "pending" });
    const live = (agentId: string) => wakesFor(ctx, company.id, agentId).then((wakes) => wakes.filter((w) => w.reason === "question_answered" && w.status !== "refused"));
    expect(await live(publisher.id)).toHaveLength(1);
    expect(await live(producer.id)).toHaveLength(0);
  });
});
