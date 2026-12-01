import { and, eq } from "drizzle-orm";
import { documents } from "@hindsight-os/db";
import type { Actor } from "@hindsight-os/shared";
import { asAgent, boundAgent, createCompany, createTask, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * The answer to a question that an agent asked goes into "What the boss told the team" of the task's business
 * function, in the form a setup answer has: the question as a heading, then the answer, newest last.
 */
let ctx: TestContext;
let companyId: string;
let functionId: string;
let pipelineId: string;
let agent: { id: string; apiKey: { token: string } };

beforeAll(async () => {
  // Its own database: each answer holds the company row lock while it writes the document.
  ctx = await createTestContext({}, { databaseSuffix: "questionanswers" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const by: Actor = { kind: "user", id: ctx.operator.id };
  const made = await ctx.services.solutions.instantiate(companyId, "publish-long-form-content", { name: "", variables: {}, harness: { kind: "fake", model: null } }, by);
  functionId = made.businessFunctionId;
  pipelineId = made.pipelineId;
  agent = (await hireAgent(ctx, companyId, { role: "researcher", name: "Reader" })) as typeof agent;
});
afterAll(() => ctx.close());

const answersBody = async (): Promise<string> => {
  const [doc] = await ctx.db.select().from(documents).where(and(eq(documents.companyId, companyId), eq(documents.ownerId, pipelineId), eq(documents.key, "answers")));
  return (await ctx.services.documents.get(companyId, doc!.id)).currentRevision.body;
};
const aTask = async (title: string, under: string | null = functionId) => (await createTask(ctx, companyId, { title, assignee: { kind: "agent", id: agent.id }, ...(under ? { businessFunctionId: under } : {}) })) as { id: string };
const options = [{ id: "a", label: "The first one" }, { id: "b", label: "The second one" }];
const ask = async (taskId: string, questions: unknown[], more: Record<string, unknown> = {}) => {
  const asked = await ctx.request("POST", `/api/v1/agents/me/tasks/${taskId}/interactions`, { kind: "questions", title: "A choice for you", payload: { questions, ...more } }, asAgent(agent.apiKey.token));
  expect(asked.status, await asked.clone().text()).toBe(201);
  return ((await asked.json()) as { id: string }).id;
};
const respond = (id: string, answers: unknown[]) => ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${id}/respond`, { answers });

describe("the answer to a question of an agent", () => {
  it("goes under the question as a heading, after what the document already holds, one section for each question", async () => {
    const before = await answersBody();
    const task = await aTask("Placeholder task");
    const id = await ask(task.id, [
      { id: "q1", prompt: "Which of the two\ndo you want first?", options },
      { id: "q2", prompt: "Who reads it?", options },
    ]);
    expect(await answersBody()).toBe(before);
    expect((await respond(id, [{ questionId: "q1", optionIds: ["b"] }, { questionId: "q2", otherText: "People who already pay." }])).status).toBe(200);

    const body = await answersBody();
    expect(body.startsWith(before)).toBe(true);
    const added = body.slice(before.length);
    expect(added).toMatch(/## Which of the two do you want first\?\nThe second one\n\n_Answered \d{4}-\d\d-\d\d \d\d:\d\d UTC_\n+## Who reads it\?\nPeople who already pay\.\n\n_Answered \d{4}-\d\d-\d\d \d\d:\d\d UTC_\s*$/);
  });

  it("is written for a question that stops the task and for the question a block makes, and a later answer lands last", async () => {
    const first = await aTask("Placeholder task one");
    const stopped = await ask(first.id, [{ id: "q1", prompt: "Which one stops the work?", options }], { stopsTheTask: true });
    await respond(stopped, [{ questionId: "q1", optionIds: ["a"], otherText: "And keep it short." }]);

    const second = await aTask("Placeholder task two");
    const run = await startRun(ctx, companyId, agent.id, second.id);
    await ctx.request("POST", `/api/v1/agents/me/tasks/${second.id}/block`, { reason: "Which account holds the numbers?", needsPerson: true }, boundAgent(agent.apiKey.token, run.id));
    const [blockQuestion] = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${second.id}/interactions`)).json()).items as { id: string }[];
    await respond(blockQuestion!.id, [{ questionId: "answer", otherText: "The shared one." }]);

    const body = await answersBody();
    const one = body.indexOf("## Which one stops the work?\nThe first one. And keep it short.");
    const two = body.indexOf("## Which account holds the numbers?\nThe shared one.");
    expect(one).toBeGreaterThan(-1);
    expect(two).toBeGreaterThan(one);
  });

  it("writes nothing for a question the boss left without an answer, and nothing for a task under no business function", async () => {
    const before = await answersBody();
    const task = await aTask("Placeholder task");
    // An agent's question always needs an answer (Task 2.1), so the optional question is one the server writes.
    const question = (id: string, prompt: string, required: boolean) => ({ id, prompt, selectionMode: "single" as const, required, allowOther: true, options });
    const { id } = await ctx.services.interactions.ask(companyId, agent.id, task.id, null, { kind: "questions", title: "A choice for you", payload: { questions: [question("q1", "Which one?", true), question("q2", "And which other one?", false)] } });
    await respond(id, [{ questionId: "q1", optionIds: ["a"] }]);
    const body = await answersBody();
    expect(body).toContain("## Which one?\nThe first one");
    expect(body).not.toContain("And which other one?");

    const loose = await aTask("Placeholder task under no function", null);
    const looseId = await ask(loose.id, [{ id: "q1", prompt: "Which one, for no function?", options }]);
    const answered = await respond(looseId, [{ questionId: "q1", optionIds: ["a"] }]);
    expect(await answered.json()).toMatchObject({ status: "answered", delivery: "pending" });
    expect(await answersBody()).toBe(body);
    expect(body.length).toBeGreaterThan(before.length);
  });

  it("keeps both answers when the boss answers two questions of one function at the same time", async () => {
    const tasks = [await aTask("Placeholder task one"), await aTask("Placeholder task two")];
    const ids = [await ask(tasks[0]!.id, [{ id: "q1", prompt: "Which one, on task one?", options }]), await ask(tasks[1]!.id, [{ id: "q1", prompt: "Which one, on task two?", options }])];
    const done = await Promise.all(ids.map((id) => respond(id, [{ questionId: "q1", optionIds: ["b"] }])));
    expect(done.map((res) => res.status)).toEqual([200, 200]);
    const body = await answersBody();
    expect(body).toContain("## Which one, on task one?\nThe second one");
    expect(body).toContain("## Which one, on task two?\nThe second one");
  });
});
