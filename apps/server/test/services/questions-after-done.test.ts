import { and, eq } from "drizzle-orm";
import { documents } from "@hindsightai/db";
import type { Actor } from "@hindsightai/shared";
import { asAgent, boundAgent, createCompany, createTask, hireAgent, startRun, wakesFor } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * An agent asks a question that does not stop its task, finishes the task on its guess, and the boss answers later.
 * The question stays open for the boss after the task is done. The answer goes into "What the boss told the team"
 * and gives the agent one run on the done task. A cancelled task withdraws every question.
 */
let ctx: TestContext;
let companyId: string;
let pipelineId: string;
let agent: { id: string; apiKey: { token: string } };

beforeAll(async () => {
  // Its own database: each answer holds the company row lock while it writes the document.
  ctx = await createTestContext({}, { databaseSuffix: "questionsafterdone", runtime: "manual" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const by: Actor = { kind: "user", id: ctx.operator.id };
  const made = await ctx.services.solutions.instantiate(companyId, "publish-long-form-content", { name: "", variables: {}, harness: { kind: "fake", model: null } }, by);
  pipelineId = made.pipelineId;
  agent = (await hireAgent(ctx, companyId, { role: "researcher", name: "Reader" })) as typeof agent;
  task = (await createTask(ctx, companyId, { title: "Placeholder task", assignee: { kind: "agent", id: agent.id }, businessFunctionId: made.businessFunctionId })) as { id: string };
});
afterAll(() => ctx.close());

let task: { id: string };
const options = [{ id: "a", label: "The first one" }, { id: "b", label: "The second one" }];
const ask = async (prompt: string, more: Record<string, unknown> = {}) => {
  const asked = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/interactions`, { kind: "questions", title: prompt, payload: { questions: [{ id: "q1", prompt, options }], ...more } }, asAgent(agent.apiKey.token));
  expect(asked.status, await asked.clone().text()).toBe(201);
  return ((await asked.json()) as { id: string }).id;
};
const close = async (status: "done" | "cancelled") => expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { status })).status).toBe(200);
const requests = async () => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/interactions`)).json()) as { items: { id: string; status: string; delivery: string }[] }).items;
const statusOf = async (id: string) => (await requests()).find((one) => one.id === id)!.status;
const waitingOnTheBoss = async () =>
  ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/inbox`)).json()) as { decisions: { kind: string; interaction?: { id: string } }[] }).decisions.flatMap((one) => (one.interaction ? [one.interaction.id] : []));
const respond = (id: string) => ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${id}/respond`, { answers: [{ questionId: "q1", optionIds: ["b"] }] });
const answersBody = async (): Promise<string> => {
  const [doc] = await ctx.db.select().from(documents).where(and(eq(documents.companyId, companyId), eq(documents.ownerId, pipelineId), eq(documents.key, "answers")));
  return (await ctx.services.documents.get(companyId, doc!.id)).currentRevision.body;
};
/** The runs of the agent on the task. Another agent of the team may run too, for its own reasons. */
const runsOnTheTask = () => ctx.fakeAdapter.calls.filter((call) => call.env.FLYWHEEL_AGENT_ID === agent.id && call.env.FLYWHEEL_TASK_ID === task.id);
/** Each run that the queue holds, to its end. */
const run = async () => {
  await ctx.runtime.tick();
  await ctx.runtime.drain();
};

describe("a question on a task that closes", () => {
  it("stays open for the boss when the task is done and the question did not stop it, and a question that stopped the task is withdrawn", async () => {
    const guess = await ask("Which one do we lead with?");
    const stops = await ask("Which one may we publish?", { stopsTheTask: true });
    await close("done");
    expect(await statusOf(guess)).toBe("pending");
    expect(await statusOf(stops)).toBe("withdrawn");
    expect(await waitingOnTheBoss()).toEqual([guess]);
  });

  it("is withdrawn when the task is cancelled, also when it did not stop the task", async () => {
    const guess = await ask("Which one do we lead with?");
    await close("cancelled");
    expect(await statusOf(guess)).toBe("withdrawn");
    expect(await waitingOnTheBoss()).toEqual([]);
  });

  it("takes the answer after the task is done: the answer goes into the document, and the agent gets one run on the done task with the answer", async () => {
    const guess = await ask("Which one do we lead with?");
    await run();
    await close("done");
    const before = runsOnTheTask().length;

    const answered = await respond(guess);
    expect(answered.status, await answered.clone().text()).toBe(200);
    expect(await answered.json()).toMatchObject({ status: "answered", delivery: "pending" });
    expect(await answersBody()).toContain("## Which one do we lead with?\nThe second one");
    expect(await waitingOnTheBoss()).toEqual([]);
    const wake = (await wakesFor(ctx, companyId, agent.id)).find((one) => one.reason === "question_answered")!;
    expect(wake).toMatchObject({ taskId: task.id, status: "pending" });

    await run();
    const calls = runsOnTheTask().slice(before);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.prompt).toContain("The boss answered a question that you asked on this task. The task was done before the answer came.");
    expect(calls[0]!.prompt).toContain('You asked: "Which one do we lead with?"');
    expect(calls[0]!.prompt).toContain('The boss chose: "The second one"');
    const after = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json()) as { status: string };
    expect(after.status).toBe("done");
  });

  it("lets a run on the done task open a new task for what the answer changes", async () => {
    await close("done");
    const onDone = await startRun(ctx, companyId, agent.id, task.id);
    const opened = await ctx.request("POST", "/api/v1/agents/me/tasks", { title: "Placeholder follow-up" }, boundAgent(agent.apiKey.token, onDone.id));
    expect(opened.status, await opened.clone().text()).toBe(201);
  });

  it("drops every other wake on a done task, as before", async () => {
    await run();
    await close("done");
    const before = runsOnTheTask().length;
    await ctx.runtime.wakes.enqueue(null, { companyId, agentId: agent.id, taskId: task.id, reason: "question_answered", detail: "no kept question", requestedBy: null, payload: {} });
    await run();
    expect(runsOnTheTask()).toHaveLength(before);
  });
});
