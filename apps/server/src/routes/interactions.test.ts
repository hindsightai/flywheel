import { asAgent, boundAgent, createCompany, createTask, hireAgent, startRun, wakesFor } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

/**
 * A task the agent is already working on: assigned, the assignment wake admitted, and its first run finished — the
 * state an agent asks a question from. Without the tick the assignment wake is still pending and P2's wake service
 * folds the answer's wake into it, which stamps its own `coalesced` sentence on the task (the same reason Task 4's
 * approval tests run the tick before asking).
 */
async function scene() {
  const company = (await createCompany(ctx)) as { id: string };
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Writer" })) as { id: string; apiKey: { token: string } };
  const task = (await createTask(ctx, company.id, { title: "Pick a name", assignee: { kind: "agent", id: agent.id } })) as { id: string };
  await ctx.runtime.tick();
  await ctx.runtime.drain();
  return { companyId: company.id, agent, task };
}

describe("interactions", () => {
  it("asks one question, blocks the task, answers it, and wakes the agent once", async () => {
    const { companyId, agent, task } = await scene();
    const asked = await ctx.request(
      "POST",
      `/api/v1/agents/me/tasks/${task.id}/interactions`,
      { kind: "questions", title: "Which name?", payload: { questions: [{ id: "q1", prompt: "Which name?", options: [{ id: "a", label: "Northstar" }, { id: "b", label: "Lodestar" }] }] } },
      asAgent(agent.apiKey.token),
    );
    expect(asked.status).toBe(201);
    const interaction = (await asked.json()) as { id: string; status: string; delivery: string };
    expect(interaction).toMatchObject({ status: "pending", delivery: "not_applicable" });

    const blocked = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(blocked.blockedReason).toMatchObject({ code: "question_pending", params: { title: "Which name?", agent: "Writer" } });

    const answered = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${interaction.id}/respond`, { answers: [{ questionId: "q1", optionIds: ["a"] }] });
    expect(answered.status).toBe(200);
    expect(await answered.json()).toMatchObject({ status: "answered", delivery: "pending", result: { answers: [{ questionId: "q1", optionIds: ["a"] }] } });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    const wakes = await wakesFor(ctx, companyId, agent.id);
    expect(wakes.filter((w) => w.reason === "question_answered")).toHaveLength(1);
  });

  it("blocks with confirmation_pending for a confirmation and records accept and reject", async () => {
    const { companyId, agent, task } = await scene();
    const confirm = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Delete the old files?", payload: { prompt: "Delete the old files?", rejectRequiresReason: true } }, asAgent(agent.apiKey.token))).json()) as { id: string };
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason.code).toBe("confirmation_pending");
    const rejected = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${confirm.id}/reject`, { reason: "Keep them for now." });
    expect(await rejected.json()).toMatchObject({ status: "rejected", result: { reason: "Keep them for now." } });

    const second = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "checkbox_confirmation", title: "Which files?", payload: { prompt: "Which files?", options: [{ id: "a", label: "logs" }, { id: "b", label: "builds" }] } }, asAgent(agent.apiKey.token))).json()) as { id: string };
    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${second.id}/accept`, { selectedOptionIds: ["a"] });
    expect(await accepted.json()).toMatchObject({ status: "accepted", result: { selectedOptionIds: ["a"] } });
  });

  it("records item verdicts and creates the suggested tasks the operator accepted", async () => {
    const { companyId, agent, task } = await scene();
    const verdicts = (await (await ctx.request(
      "POST",
      `/api/v1/agents/me/tasks/${task.id}/interactions`,
      { kind: "item_verdicts", title: "Review these three", payload: { prompt: "Review these three", items: [{ id: "i1", label: "One" }, { id: "i2", label: "Two" }] } },
      asAgent(agent.apiKey.token),
    )).json()) as { id: string };
    const decided = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${verdicts.id}/verdicts`, { verdicts: [{ id: "i1", verdict: "approve" }, { id: "i2", verdict: "reject", reason: "Out of scope." }] });
    expect(await decided.json()).toMatchObject({ status: "answered", result: { verdicts: [{ id: "i1", verdict: "approve" }, { id: "i2", verdict: "reject", reason: "Out of scope." }] } });

    const suggested = (await (await ctx.request(
      "POST",
      `/api/v1/agents/me/tasks/${task.id}/interactions`,
      { kind: "suggested_tasks", title: "Two follow-ups", payload: { tasks: [{ clientKey: "k1", title: "Write the changelog" }, { clientKey: "k2", title: "Email the customer" }] } },
      asAgent(agent.apiKey.token),
    )).json()) as { id: string };
    const accepted = await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${suggested.id}/accept`, { selectedClientKeys: ["k1"] });
    expect(await accepted.json()).toMatchObject({ status: "accepted" });
    const children = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks?parentTaskId=${task.id}`)).json()).items as { title: string }[];
    expect(children.map((t) => t.title)).toEqual(["Write the changelog"]);
  });

  it("lets the asking agent withdraw its own question and nobody else, and offers no operator cancel", async () => {
    const { companyId, agent, task } = await scene();
    const other = (await hireAgent(ctx, companyId, { role: "designer", name: "Intern" })) as { apiKey: { token: string } };
    const asked = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Go?", payload: { prompt: "Go?" } }, asAgent(agent.apiKey.token))).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/agents/me/interactions/${asked.id}/withdraw`, {}, asAgent(other.apiKey.token))).status).toBe(403);
    const withdrawn = await ctx.request("POST", `/api/v1/agents/me/interactions/${asked.id}/withdraw`, {}, asAgent(agent.apiKey.token));
    expect(await withdrawn.json()).toMatchObject({ status: "withdrawn" });
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()).blockedReason).toBeNull();
    // There is no operator cancel and no dismiss: the only verbs are answer and withdraw.
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/cancel`, {})).status).toBe(404);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/dismiss`, {})).status).toBe(404);
  });

  it("puts the interaction in the thread and refuses an answer twice", async () => {
    const { companyId, agent, task } = await scene();
    const asked = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Go?", payload: { prompt: "Go?" } }, asAgent(agent.apiKey.token))).json()) as { id: string };
    const thread = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/thread`)).json()).items as { type: string; interaction?: { id: string } }[];
    expect(thread.some((item) => item.type === "interaction" && item.interaction!.id === asked.id)).toBe(true);
    await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/accept`, {});
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${asked.id}/accept`, {})).status).toBe(409);
  });

  it("binds a run when the header is present and none when it is not", async () => {
    const { companyId, agent, task } = await scene();
    const run = await startRun(ctx, companyId, agent.id, task.id);
    const bound = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Bound?", payload: { prompt: "Bound?" } }, boundAgent(agent.apiKey.token, run.id))).json()) as { sourceRunId: string | null };
    expect(bound.sourceRunId).toBe(run.id);
    const free = (await (await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "confirmation", title: "Free?", payload: { prompt: "Free?" } }, asAgent(agent.apiKey.token))).json()) as { sourceRunId: string | null };
    expect(free.sourceRunId).toBeNull();
  });
});
