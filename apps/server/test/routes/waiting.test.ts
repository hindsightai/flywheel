import type { Task, WaitingQueue } from "@hindsightai/shared";
import { writeTestDeliverable, aWorkProduct, asAgent, stagesForType, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun } from "../support/fixtures";
import { eq } from "drizzle-orm";
import { agents } from "@hindsightai/db";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";
import { HOLDING_JOB, holdTheStart, withEntry } from "../support/held-start";
import { answerSetupRequest, setupRequestsOf } from "../support/setup-requests";

/**
 * Waiting on you.
 *
 * Task 3.15: every pending request, grouped by the function its task works for. A request asks the person to
 * approve or to answer. Beside the requests sit the rules an agent proposed.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
beforeAll(async () => {
  // Legacy fixture for kickoff steps and setup requests created on install.
  ctx = await createLegacyWorkflowContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;
const queue = () => json<WaitingQueue>("GET", "/waiting");
const person = () => ({ kind: "user" as const, id: ctx.operator.id });

const makeFunction = (name: string, slug: string) =>
  createBusinessFunction(ctx, companyId, {
    teamId,
    name,
    slug,
    status: "running",
    traits: { owedToAPerson: true, reviewableOutput: true },
    deliverableTypes: [{ key: "battlecard", label: "Battlecard", isDeliverable: true, fields: [] }],
  });

/** An agent on a task of the function, inside a run, so the agent doors take its key. */
async function anAgentOnATask(functionId: string | null, title = "Write the first card", requireAcceptance = false) {
  const agent = (await hireAgent(ctx, companyId, { role: "general", name: "Writer" })) as { id: string; name: string; apiKey: { token: string } };
  const task = (await createTask(ctx, companyId, { title, requireAcceptance, assignee: { kind: "agent", id: agent.id }, ...(functionId ? { businessFunctionId: functionId } : {}) })) as Task;
  const run = await startRun(ctx, companyId, agent.id, task.id);
  return { agent, task, key: boundAgent(agent.apiKey.token, run.id) };
}

const askOne = (agentId: string, taskId: string, title = "Which competitors?") =>
  ctx.services.interactions.ask(companyId, agentId, taskId, null, {
    kind: "questions",
    title,
    payload: { questions: [{ id: "who", prompt: title, selectionMode: "single", required: true, options: [], allowOther: true }] },
  });

describe("waiting on you", () => {
  it("lists a pending question with its task, its function, the verb answer and its age", async () => {
    const fn = await makeFunction("Watch competitors", "watch-competitors");
    const { agent, task } = await anAgentOnATask(fn.id);
    const asked = await askOne(agent.id, task.id);

    const group = (await queue()).groups.find((g) => g.businessFunctionId === fn.id);
    expect(group?.questions).toEqual([
      expect.objectContaining({
        id: asked.id,
        kind: "questions",
        verb: "answer",
        title: "Which competitors?",
        taskId: task.id,
        taskIdentifier: task.identifier,
        taskTitle: task.title,
        businessFunctionId: fn.id,
        agentId: agent.id,
        agentName: agent.name,
      }),
    ]);
    expect(group?.questions[0]?.ageSeconds).toBeGreaterThanOrEqual(0);
  });

  it("only puts the required copy of a question in the dashboard queue, including after the optional task closes", async () => {
    const fn = await makeFunction("Research", "research");
    const first = await anAgentOnATask(fn.id, "Gather examples");
    const second = await anAgentOnATask(fn.id, "Decide the example");
    const title = "Which example should we use?";
    await ctx.services.interactions.ask(companyId, first.agent.id, first.task.id, null, {
      kind: "questions", title,
      payload: { blocksTask: false, questions: [{ id: "example", prompt: title, selectionMode: "single", required: true, options: [], allowOther: true }] },
    });
    const required = await askOne(second.agent.id, second.task.id, title);
    const ids = async () => (await queue()).groups.flatMap(group => group.questions.map(question => question.id));
    expect(await ids()).toEqual([required.id]);
    expect((await ctx.request("PATCH", `${base()}/tasks/${first.task.id}`, { status: "done" })).status).toBe(200);
    expect(await ids()).toEqual([required.id]);
    expect((await ctx.request("POST", `${base()}/interactions/${required.id}/respond`, { answers: [{ questionId: "who", optionIds: [], otherText: "Use the survey" }] })).status).toBe(200);
    expect(await ids()).toEqual([]);
  });

  it("reads the age from when the request last became pending", async () => {
    const fn = await makeFunction("Watch competitors", "watch-competitors");
    const { agent, task } = await anAgentOnATask(fn.id);
    await askOne(agent.id, task.id);
    const later = new Date(Date.now() + 90 * 60 * 1000);
    const [question] = (await ctx.services.waiting.list(companyId, later)).groups[0]!.questions;
    expect(question!.ageSeconds).toBeGreaterThanOrEqual(90 * 60 - 5);
  });

  it("lists a deliverable a rule holds as a request to approve, on the task whose done sends it out", async () => {
    const fn = await makeFunction("Watch competitors", "watch-competitors");
    await ctx.services.rules.create(companyId, { businessFunctionId: fn.id, text: "Hold every card for my approval.", act: "send_out_deliverable" }, person());
    const { agent, key } = await anAgentOnATask(fn.id);
    await stagesForType(ctx, companyId, fn.deliverableTypes[0]!.id, [{ key: "draft", name: "Draft", ownerAgentId: agent.id }, { key: "published", name: "Published" }]);
    const card = (await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Mem0 battlecard" })).task!;
    await writeTestDeliverable(ctx, companyId, card.workProductId!);
    const held = await ctx.request("PATCH", `${base()}/tasks/${card.id}`, { status: "done" }, key);
    expect(held.status).toBe(409);
    const requestId = String((await held.json()).error.details.requestId);

    const group = (await queue()).groups.find((g) => g.businessFunctionId === fn.id);
    expect(group?.questions).toEqual([expect.objectContaining({ id: requestId, kind: "approve", verb: "approve", taskId: card.id, taskIdentifier: card.identifier, agentId: agent.id })]);
  });

  it("lists a request_approval and a request_review as requests to approve", async () => {
    const fn = await makeFunction("Watch competitors", "watch-competitors");
    const { task, key } = await anAgentOnATask(fn.id);
    expect((await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Post the Zep card to the sales channel" }, key)).status).toBe(201);
    const other = await anAgentOnATask(fn.id, "Write the second card", true);
    expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${other.task.id}/request-review`, { summary: "The card is ready." }, other.key)).status).toBe(200);

    const questions = (await queue()).groups.find((g) => g.businessFunctionId === fn.id)?.questions ?? [];
    expect(questions.map((q) => [q.taskId, q.verb, q.title])).toEqual([
      [task.id, "approve", "Post the Zep card to the sales channel"],
      [other.task.id, "approve", "Review Write the second card"],
    ]);
  });

  it("lists a block that needs the person as a request to answer, and leaves out a block that does not", async () => {
    const fn = await makeFunction("Watch competitors", "watch-competitors");
    const asks = await anAgentOnATask(fn.id, "Read the pricing page");
    const stuck = await anAgentOnATask(fn.id, "Read the docs");
    expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${asks.task.id}/block`, { reason: "Which plan do we compare against?", needsPerson: true }, asks.key)).status).toBe(200);
    expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${stuck.task.id}/block`, { reason: "The docs site is down." }, stuck.key)).status).toBe(200);

    const questions = (await queue()).groups.find((g) => g.businessFunctionId === fn.id)?.questions ?? [];
    expect(questions).toEqual([expect.objectContaining({ kind: "questions", verb: "answer", taskId: asks.task.id, title: "Which plan do we compare against" })]);
  });

  it("leaves out a request the person answered, and one the person sent back for a change", async () => {
    const fn = await makeFunction("Watch competitors", "watch-competitors");
    const one = await anAgentOnATask(fn.id, "One");
    const two = await anAgentOnATask(fn.id, "Two");
    const asked = await askOne(one.agent.id, one.task.id);
    const approve = (await (await ctx.request("POST", "/api/v1/agents/me/approvals", { title: "Post it" }, two.key)).json()) as { id: string };
    expect((await ctx.request("POST", `${base()}/interactions/${asked.id}/respond`, { answers: [{ questionId: "who", optionIds: [], otherText: "Zep" }] })).status).toBe(200);
    expect((await ctx.request("POST", `${base()}/interactions/${approve.id}/request-change`, { note: "Say the date." })).status).toBe(200);
    // Task 3.17: the sent-back task waits on its agent. The queue names it for the board's Being changed lane.
    expect(await queue()).toEqual({ groups: [], changeRequestedTaskIds: [two.task.id] });
  });

  // Issue #9: an agent that replaced a question withdraws the old one, so the boss is not asked twice.
  it("drops a question its agent withdrew, and refuses to withdraw one the boss answered or another agent asked", async () => {
    const fn = await makeFunction("Watch competitors", "watch-competitors");
    const one = await anAgentOnATask(fn.id, "One");
    const other = await anAgentOnATask(fn.id, "Two");
    const replaced = await askOne(one.agent.id, one.task.id, "Which competitors?");
    const answered = await askOne(one.agent.id, one.task.id, "Which market?");
    expect((await queue()).groups[0]!.questions.map((q) => q.id).sort()).toEqual([replaced.id, answered.id].sort());

    const refused = await ctx.request("POST", `/api/v1/agents/me/interactions/${replaced.id}/withdraw`, {}, other.key);
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.message).toBe("Only Writer can take its own question back.");

    const withdrawn = await ctx.request("POST", `/api/v1/agents/me/interactions/${replaced.id}/withdraw`, {}, one.key);
    expect(await withdrawn.json()).toMatchObject({ id: replaced.id, status: "withdrawn" });
    expect((await queue()).groups[0]!.questions.map((q) => q.id)).toEqual([answered.id]);

    expect((await ctx.request("POST", `${base()}/interactions/${answered.id}/respond`, { answers: [{ questionId: "who", optionIds: [], otherText: "Europe" }] })).status).toBe(200);
    const late = await ctx.request("POST", `/api/v1/agents/me/interactions/${answered.id}/withdraw`, {}, one.key);
    expect(late.status).toBe(409);
    expect((await late.json()).error.message).toBe("The boss already answered this question, so it cannot be withdrawn. Read the answer and work from it.");
    const twice = await ctx.request("POST", `/api/v1/agents/me/interactions/${replaced.id}/withdraw`, {}, one.key);
    expect((await twice.json()).error.message).toBe("This question is already withdrawn. Nothing waits on it.");
    expect(await queue()).toEqual({ groups: [], changeRequestedTaskIds: [] });
  });

  it("puts a request on a task under no function in a group of its own, last", async () => {
    const fn = await makeFunction("Watch competitors", "watch-competitors");
    const inside = await anAgentOnATask(fn.id, "Inside");
    const loose = await anAgentOnATask(null, "Loose");
    await askOne(inside.agent.id, inside.task.id);
    await askOne(loose.agent.id, loose.task.id);
    const { groups } = await queue();
    expect(groups.map((g) => g.businessFunctionId)).toEqual([fn.id, null]);
    expect(groups[1]?.questions[0]).toMatchObject({ taskId: loose.task.id, businessFunctionId: null });
  });

  /** Task 2.5: the lead proposes a rule from the setup answers. Only the person makes it a rule, so it waits on them. */
  it("lists a proposed rule as its own kind, with its text and the agent's reason, until a person accepts or drops it", async () => {
    const channel = await makeFunction("Example channel", "example-channel");
    const agent = (await hireAgent(ctx, companyId, { name: "Analyst", title: "Analyst" })) as { id: string; name: string; apiKey: { token: string } };
    const propose = async (text: string) => {
      const res = await ctx.request("POST", "/api/v1/agents/me/rules", { effect: "hold", businessFunctionId: channel.id, text, reason: "The person said it in their answer." }, asAgent(agent.apiKey.token));
      expect(res.status, await res.clone().text()).toBe(201);
      return (await res.json()) as { id: string };
    };
    const first = await propose("Never name a customer in a card.");
    const second = await propose("Send no card before 09:00.");

    const group = (await ctx.services.waiting.list(companyId)).groups.find((g) => g.businessFunctionId === channel.id);
    expect(group?.rules).toEqual([
      expect.objectContaining({ id: first.id, kind: "rule", text: "Never name a customer in a card.", reason: "The person said it in their answer.", agentId: agent.id, agentName: agent.name, teamSlug: "media-network" }),
      expect.objectContaining({ id: second.id, kind: "rule", text: "Send no card before 09:00.", offers: [] }),
    ]);

    expect((await ctx.request("POST", `${base()}/rules/${first.id}/accept`)).status).toBe(200);
    expect((await ctx.request("POST", `${base()}/rules/${second.id}/drop`)).status).toBe(200);
    expect(await queue()).toEqual({ groups: [], changeRequestedTaskIds: [] });
  });

  /** Part E3: a hold the person trusts offers to stop asking. The offer waits on the person beside the proposals. */
  it("lists a rule in force that offers to stop asking, with its count and offers, until the person declines the offer", async () => {
    const channel = await makeFunction("Example channel", "example-channel");
    const rule = await ctx.services.rules.create(companyId, { businessFunctionId: channel.id, text: "Ask me before a battlecard goes out.", act: "send_out_deliverable" }, person());
    for (let i = 0; i < 4; i += 1) await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    expect(await queue()).toEqual({ groups: [], changeRequestedTaskIds: [] });
    await ctx.services.ruleHolds.recordDecisionWithin(ctx.db, companyId, rule.id, "clean");
    const group = (await queue()).groups.find((g) => g.businessFunctionId === channel.id);
    expect(group?.rules).toEqual([
      expect.objectContaining({ id: rule.id, kind: "rule", text: "Ask me before a battlecard goes out.", reason: null, agentId: null, businessFunctionId: channel.id, teamSlug: "media-network", cleanInARow: 5, offers: [{ kind: "sample", setting: { sampleOneIn: 5 } }, { kind: "stop" }] }),
    ]);
    expect((await ctx.request("POST", `${base()}/rules/${rule.id}/decline-offer`)).status).toBe(200);
    expect(await queue()).toEqual({ groups: [], changeRequestedTaskIds: [] });
  });

  /**
   * The Video Production team of 2026-11-18. The Producer asked for a sign-in to the channel and waited for it. The
   * ask was only on the Connectors page, so this list said "Nothing waits on you" and the team slept.
   */
  it("lists an agent's pending sign-in under the first function of the agent's team, until it is decided", async () => {
    const fn = await makeFunction("YouTube channel", "youtube-channel");
    const producer = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    await ctx.db.update(agents).set({ teamId }).where(eq(agents.id, producer.id));
    const asked = await ctx.services.accessRequests.raise(companyId, { account: "YouTube channel @example", purpose: "The team uploads to the channel.", origins: ["https://studio.youtube.com"] }, { kind: "agent", id: producer.id }, null);

    const { groups } = await queue();
    expect(groups.map((g) => g.businessFunctionId)).toEqual([fn.id]);
    expect(groups[0]?.signIns).toEqual([{ id: asked.id, kind: "sign_in", account: "YouTube channel @example", purpose: "The team uploads to the channel.", seenInBrowser: null, agentId: producer.id, agentName: "Producer", since: expect.any(String) }]);

    await ctx.request("POST", `${base()}/access-requests/${asked.id}/decide`, { status: "declined" });
    expect((await queue()).groups).toEqual([]);
  });

  it("leaves out a sign-in whose task still waits on its own request, and lists one whose task waits on nothing", async () => {
    const fn = await makeFunction("YouTube channel", "youtube-channel");
    const covered = await anAgentOnATask(fn.id, "Covered");
    const done = await anAgentOnATask(fn.id, "Done");
    await askOne(covered.agent.id, covered.task.id);
    const sign = (taskId: string, account: string) => ctx.db.transaction((tx) => ctx.services.accessRequests.raiseWithin(tx, companyId, { account, purpose: "Sign in.", origins: ["https://accounts.google.com"] }, person(), { taskId }));
    await sign(covered.task.id, "Google one");
    await sign(done.task.id, "Google two");

    const { groups } = await queue();
    expect(groups[0]?.signIns.map((s) => s.account)).toEqual(["Google two"]);
    expect(groups[0]?.signIns[0]?.agentId).toBeNull();

    // The person opened another way on a task that is done: the tool is connected, and nothing waits.
    const closed = await anAgentOnATask(fn.id, "Closed");
    await ctx.request("PATCH", `${base()}/tasks/${closed.task.id}`, { status: "done" });
    await sign(closed.task.id, "Google three");
    expect((await queue()).groups[0]?.signIns.map((s) => s.account)).toEqual(["Google two"]);
  });

  it("is empty for a company that owes nobody anything, and not found for a company that does not exist", async () => {
    await makeFunction("Example channel", "example-channel");
    expect(await queue()).toEqual({ groups: [], changeRequestedTaskIds: [] });
    expect((await ctx.request("GET", `/api/v1/companies/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50/waiting`)).status).toBe(404);
  });
});

/**
 * Part 1, Task 5: a recommended connection is not something the person owes.
 *
 * A copy of the SEO entry with a job that blocks asks for the job, and for Search Console, which is optional. Only
 * the job waits on the person. The connect task's sign-in is not owed either.
 */
describe("an optional setup request", () => {
  const install = () => ctx.services.solutions.instantiate(companyId, "automate-seo-strategy", { name: "", variables: {} }, person());

  it("leaves an optional connect request out, and keeps the blocking setup request", () => withEntry(holdTheStart("automate-seo-strategy"), async () => {
    const made = await install();
    const group = (await queue()).groups.find((g) => g.businessFunctionId === made.businessFunctionId);
    expect(group?.questions.map((question) => question.title).sort()).toEqual([HOLDING_JOB.title]);
  }));

  it("lists nothing for the function once only optional requests are left", () => withEntry(holdTheStart("automate-seo-strategy"), async () => {
    const made = await install();
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    for (const title of [HOLDING_JOB.title]) await answerSetupRequest(ctx, companyId, owed.find(({ task }) => task.title === title)!.request, "https://example.com");
    expect((await queue()).groups.find((g) => g.businessFunctionId === made.businessFunctionId)).toBeUndefined();
  }));
});
