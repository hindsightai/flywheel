import { eq } from "drizzle-orm";
import { generateAgentKey } from "../../src/auth/agent-keys";
import { agentApiKeys, agents, businessFunctions, newId, taskComments, taskInteractions, tasks, teams } from "@hindsightai/db";
import { asAgent, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun, UNKNOWN_ID, wakesFor } from "../support/fixtures";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";
import { confirmNorthStar, seedPlan } from "../support/open-the-plan";

/** Seven headings for a plan in these tests. The server checks no heading. */
const HEADINGS = ["What we are trying to achieve", "The measures that multiply into it", "The process for each measure", "The team", "What we do not know yet", "What good looks like", "Where the work is delivered"];

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  // Legacy fixture for kickoff steps and setup requests created on install.
  ctx = await createLegacyWorkflowContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

describe("the agent's own view", () => {
  it("GET /agents/me answers identity, no run, and the key's claims", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", charter: "# Be brief" });
    const res = await ctx.request("GET", "/api/v1/agents/me", undefined, { authorization: `Bearer ${agent.apiKey.token}` });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: agent.id, companyId, slug: "writer", name: "Writer", charter: "# Be brief", runId: null, taskId: null });
    expect((await (await ctx.request("GET", "/api/v1/agents/me")).json()).error.code).toBe("unauthorized");
  });

  /** Part 9 pass test, M2: an agent could not read its function's deliverable types. It reads its own team's. */
  it("GET /agents/me/deliverable-types lists the types of the agent's own team's functions, with their IDs", async () => {
    const mine = await createTeam(ctx, companyId, { name: "Sales", slug: "sales" });
    const theirs = await createTeam(ctx, companyId, { name: "Media", slug: "media" });
    const fn = await createBusinessFunction(ctx, companyId, { teamId: mine.id, name: "Watch competitors", slug: "watch-competitors", deliverableTypes: [{ key: "battlecard", label: "Battlecard" }] });
    await createBusinessFunction(ctx, companyId, { teamId: theirs.id, name: "Run a channel", slug: "run-a-channel", deliverableTypes: [{ key: "video", label: "Video" }] });
    const agent = await hireAgent(ctx, companyId, { name: "Lead", title: "Lead" });
    await ctx.db.update(agents).set({ teamId: mine.id }).where(eq(agents.id, agent.id));
    const res = await ctx.request("GET", "/api/v1/agents/me/deliverable-types", undefined, asAgent(agent.apiKey.token));
    expect(res.status, await res.clone().text()).toBe(200);
    const body = (await res.json()) as { items: Array<{ id: string; key: string; businessFunctionId: string; functionName: string }> };
    expect(body.items).toEqual([expect.objectContaining({ id: fn.deliverableTypes[0]!.id, key: "battlecard", label: "Battlecard", businessFunctionId: fn.id, functionName: "Watch competitors" })]);
    expect(body.items[0]).not.toHaveProperty("filedBy");
    // An agent on no team has no function, so it reads no type.
    const loner = await hireAgent(ctx, companyId, { name: "Loner", title: "Loner" });
    expect((await (await ctx.request("GET", "/api/v1/agents/me/deliverable-types", undefined, asAgent(loner.apiKey.token))).json()).items).toEqual([]);
  });

  it("GET /agents/me/inbox lists the agent's open assigned tasks with children and blockers, todo and in_progress only", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const me = { kind: "agent", id: agent.id };
    const todo = await createTask(ctx, companyId, { title: "Todo", status: "todo", assignee: me });
    const doing = await createTask(ctx, companyId, { title: "Doing", status: "in_progress", assignee: me });
    await createTask(ctx, companyId, { title: "Child", status: "todo", parentTaskId: doing.id });
    await createTask(ctx, companyId, { title: "Independent work", parentTaskId: doing.id, returnMode: "record" });
    await createTask(ctx, companyId, { title: "Review", status: "in_review", assignee: me });
    await createTask(ctx, companyId, { title: "Backlog", status: "backlog", assignee: me });
    const blocker = await createTask(ctx, companyId, { title: "Blocker", status: "todo" });
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${blocker.id}/relations`, { relatedTaskId: todo.id, kind: "blocks" });
    const res = await ctx.request("GET", "/api/v1/agents/me/inbox", undefined, { authorization: `Bearer ${agent.apiKey.token}` });
    const body = await res.json();
    expect(body.items.map((i: { task: { title: string }; openChildren: number; openBlockers: string[] }) => [i.task.title, i.openChildren, i.openBlockers])).toEqual([
      ["Doing", 1, []],
      ["Todo", 0, [blocker.identifier]],
    ]);
  });

  it("an agent's comment is attributed to the agent, and an agent cannot write in another company", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "T" });
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "On it." }, { authorization: `Bearer ${agent.apiKey.token}` });
    expect(res.status).toBe(201);
    expect((await res.json()).author).toEqual({ kind: "agent", id: agent.id });
    const other = await createCompany(ctx, { name: "Northwind", slug: "northwind" });
    const otherTask = await createTask(ctx, other.id, { title: "T2" });
    const denied = await ctx.request("POST", `/api/v1/companies/${other.id}/tasks/${otherTask.id}/comments`, { body: "Nope." }, { authorization: `Bearer ${agent.apiKey.token}` });
    expect(denied.status).toBe(403);
  });

  it("a write that names a run id must name a running run of that agent", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const task = await createTask(ctx, companyId, { title: "T" });
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Hi" }, { authorization: `Bearer ${agent.apiKey.token}`, "x-flywheel-run-id": "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50" });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("run_not_active");
    // A malformed id is refused the same way, not passed to Postgres as a uuid.
    const malformed = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "Hi" }, { authorization: `Bearer ${agent.apiKey.token}`, "x-flywheel-run-id": "not-a-run" });
    expect(malformed.status).toBe(403);
    expect((await malformed.json()).error.code).toBe("run_not_active");
  });

  it("a per-run key works only with its run header and a running run; without the header it is 403, never a standing credential", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const generated = generateAgentKey();
    await ctx.db.insert(agentApiKeys).values({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f51", companyId, agentId: agent.id, name: "run", purpose: "run", keyPrefix: generated.prefix, keyHash: generated.hash, claims: ["*"] });
    const bare = await ctx.request("GET", "/api/v1/agents/me", undefined, { authorization: `Bearer ${generated.token}` });
    expect(bare.status).toBe(403);
    expect((await bare.json()).error.code).toBe("run_not_active");
    const run = await ctx.runtime.runs.create(null, { companyId, agentId: agent.id, taskId: null, wakeId: null, invocationSource: "manual", harness: "fake" });
    await ctx.runtime.runs.start(run.id);
    const bound = await ctx.request("GET", "/api/v1/agents/me", undefined, { authorization: `Bearer ${generated.token}`, "x-flywheel-run-id": run.id });
    expect(bound.status).toBe(200);
    expect((await bound.json()).runId).toBe(run.id);
  });
});
/**
 * Task 3.15: finished work waits on the person as a request to approve.
 *
 * `request_review` moves the task to in review and opens a pending `approve` request on it. The person's yes marks
 * the task done. A change asked wakes the agent with the note.
 */
describe("requesting review", () => {
  async function aReview(title = "Thirty cited profiles") {
    const c = (await createCompany(ctx, { name: "Review Routing", slug: "review-routing" })) as { id: string };
    const worker = (await hireAgent(ctx, c.id, { role: "researcher", name: "Dendrology Lead" })) as { id: string; apiKey: { token: string } };
    const task = (await (await ctx.request("POST", `/api/v1/companies/${c.id}/tasks`, { requireAcceptance: true, title, assignee: { kind: "agent", id: worker.id } })).json()) as { id: string; identifier: string };
    const run = await startRun(ctx, c.id, worker.id, task.id);
    const key = boundAgent(worker.apiKey.token, run.id);
    const asked = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/request-review`, { summary: "Thirty profiles, each with a source." }, key);
    expect(asked.status, await asked.clone().text()).toBe(200);
    expect((await asked.json()).status).toBe("in_review");
    const requests = (await (await ctx.request("GET", `/api/v1/companies/${c.id}/tasks/${task.id}/interactions`)).json()).items as Array<{ id: string; kind: string; status: string; title: string; payload: Record<string, unknown> }>;
    return { companyId: c.id, worker, task, key, requests };
  }

  it("makes a pending approve request on the task, titled with the task", async () => {
    const { task, requests } = await aReview();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ kind: "approve", status: "pending", title: "Review Thirty cited profiles", payload: { detail: "Thirty profiles, each with a source.", effect: { kind: "complete_task", taskId: task.id } } });
  });

  it("commits the authored review atomically and retries after the source task is renamed", async () => {
    const worker = await hireAgent(ctx, companyId, { role: "researcher", name: "Writer" });
    const task = await createTask(ctx, companyId, { requireAcceptance: true, title: "Review the profile", assignee: { kind: "agent", id: worker.id } });
    const run = await startRun(ctx, companyId, worker.id, task.id);
    const key = boundAgent(worker.apiKey.token, run.id);
    const path = `/api/v1/agents/me/tasks/${task.id}/request-review`;
    const [before] = await ctx.db.select().from(tasks).where(eq(tasks.id, task.id));
    const draft = { subject: "Approve the profile", body: "The profile is ready for approval.", deliveryKey: newId() };
    const input = { summary: "Checked the supporting sources.", draft };

    const invalid = await ctx.request("POST", path, { ...input, draft: { ...draft, threadId: newId() } }, key);
    expect(invalid.status).toBe(404);
    expect(await ctx.db.select().from(tasks).where(eq(tasks.id, task.id))).toMatchObject([{ status: before!.status }]);
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id))).toHaveLength(0);
    expect(await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, task.id))).toHaveLength(0);

    const accepted = await ctx.request("POST", path, input, key);
    expect(accepted.status).toBe(200);
    const { requestThreadId } = await accepted.json();
    expect(requestThreadId).toEqual(expect.any(String));
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { title: "The renamed profile" })).status).toBe(200);
    const replay = await ctx.request("POST", path, input, key);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ requestThreadId });
    expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id))).toHaveLength(1);
    expect(await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, task.id))).toHaveLength(1);
  });

  it.each(["Editorial style guide", "Quarterly budget"])("opens the exact attached revision of %s and refuses a stale approval", async (title) => {
    const base = `/api/v1/companies/${companyId}`;
    const team = await createTeam(ctx, companyId, { name: title, slug: title === "Quarterly budget" ? "budget-planning" : "editorial" });
    const worker = await hireAgent(ctx, companyId, { role: "researcher", name: "Lead" });
    await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, worker.id));
    const task = await createTask(ctx, companyId, { requireAcceptance: true, title: "Review " + title, teamId: team.id, assignee: { kind: "agent", id: worker.id } });
    const taskOwned = title === "Editorial style guide";
    const create = await ctx.request("POST", base + "/documents", { ownerKind: taskOwned ? "task" : "company", ownerId: taskOwned ? task.id : companyId, title, body: "Original revision." });
    expect(create.status).toBe(201);
    const doc = await create.json();
    if (!taskOwned) expect((await ctx.request("PATCH", base + "/tasks/" + task.id, { documentIds: [doc.id] })).status).toBe(200);
    const run = await startRun(ctx, companyId, worker.id, task.id);
    const endpoint = `/api/v1/agents/me/tasks/${task.id}/request-review`;
    const key = boundAgent(worker.apiKey.token, run.id);
    const draft = { subject: title, body: "Please review the attached document.", deliveryKey: newId() };
    const send = (message: typeof draft & { revisionId?: string; threadId?: string; expectedAttemptId?: string }) => ctx.request("POST", endpoint, { summary: "Ready for review.", draft: message }, key);
    expect((await send({ ...draft, revisionId: newId() })).status).toBe(409);
    const legacy = !taskOwned;
    const sent = legacy ? await ctx.request("POST", endpoint, { summary: "Ready for review." }, key) : await send(draft);
    expect(sent.status, await sent.clone().text()).toBe(200);
    const threadPath = base + "/mailbox/conversations/" + (await sent.json()).requestThreadId;
    const update = await ctx.request("PUT", base + "/documents/" + doc.id, { body: "Changed revision.", summary: "Reworked." });
    expect(update.status).toBe(200);
    if (!legacy) expect((await send(draft)).status).toBe(200);
    const thread = await (await ctx.request("GET", threadPath)).json();
    expect(thread.messages).toMatchObject([{ document: { documentId: doc.id, title, revisionNumber: 1, revisionId: doc.currentRevisionId,
      decisionVersion: doc.currentRevisionId, body: "Original revision." } }]);
    const approve = (attemptId: string, shownDocument: string) => ctx.request("POST", threadPath + "/act", {
      action: "approve", attemptId, deliveryKey: newId(), input: { shownDocument },
    });
    expect((await approve(thread.currentAttemptId, doc.currentRevisionId)).status).toBe(409);
    const latest = await update.json();
    const reference = await ctx.request("POST", base + "/documents", { ownerKind: "task", ownerId: task.id, title: "Reference", body: "Background." });
    expect(reference.status).toBe(201);
    const ambiguous = await send({ ...draft, deliveryKey: newId() });
    expect(ambiguous.status).toBe(400);
    const revised = { ...draft, deliveryKey: newId(), revisionId: latest.currentRevisionId };
    expect((await send(revised)).status).toBe(409);
    const sentAgain = await send({ ...revised, threadId: thread.id, expectedAttemptId: thread.currentAttemptId });
    expect(sentAgain.status, await sentAgain.clone().text()).toBe(200);
    const renewed = await (await ctx.request("GET", threadPath)).json();
    expect(renewed.messages).toMatchObject([{ document: { body: "Original revision." } }, { document: { body: "Changed revision.", revisionNumber: 2 } }]);
    expect((await approve(renewed.currentAttemptId, latest.currentRevisionId)).status).toBe(200);
  });

  it("marks the task done when the boss approves", async () => {
    const { companyId: c, task, requests } = await aReview();
    expect((await ctx.request("POST", `/api/v1/companies/${c}/interactions/${requests[0]!.id}/accept`, {})).status).toBe(200);
    const after = await (await ctx.request("GET", `/api/v1/companies/${c}/tasks/${task.id}`)).json();
    expect(after).toMatchObject({ status: "done", resolution: "The boss approved it." });
  });

  it("wakes the agent with the note when the boss asks for a change, and a second review asks on the same request", async () => {
    const { companyId: c, worker, task, requests } = await aReview();
    expect((await ctx.request("POST", `/api/v1/companies/${c}/interactions/${requests[0]!.id}/request-change`, { note: "Cite the second source." })).status).toBe(200);
    const wake = (await wakesFor(ctx, c, worker.id)).find((w) => w.reason === "commented");
    expect(wake).toMatchObject({ taskId: task.id, payload: { sentBack: { interactionId: requests[0]!.id, note: "Cite the second source.", again: "request_review" } } });

    // The wake starts a new run, which reads the note. A run that started before the note cannot ask again (MYORGA-646).
    const later = await startRun(ctx, c, worker.id, task.id, "commented");
    expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/request-review`, { summary: "Both sources cited." }, boundAgent(worker.apiKey.token, later.id))).status).toBe(200);
    const after = (await (await ctx.request("GET", `/api/v1/companies/${c}/tasks/${task.id}/interactions`)).json()).items as Array<{ id: string; status: string }>;
    expect(after).toEqual([expect.objectContaining({ id: requests[0]!.id, status: "pending" })]);
  });

  /** 2026-11-19, MYORGA-500: the person approved at 23:52:11, and the Editor's run of 23:51:22 asked again at 23:53:16. */
  it("refuses a run that started before the boss approved, and leaves the task done", async () => {
    const { companyId: c, worker, task, key, requests } = await aReview();
    expect((await ctx.request("POST", `/api/v1/companies/${c}/interactions/${requests[0]!.id}/accept`, {})).status).toBe(200);

    const again = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/request-review`, { summary: "Same four pull requests." }, key);
    expect(again.status).toBe(403);
    expect((await again.json()).error.code).toBe("run_not_active");
    expect(await (await ctx.request("GET", `/api/v1/companies/${c}/tasks/${task.id}`)).json()).toMatchObject({ status: "done" });
    const after = (await (await ctx.request("GET", `/api/v1/companies/${c}/tasks/${task.id}/interactions`)).json()).items as Array<{ status: string }>;
    expect(after.map((r) => r.status)).toEqual(["accepted"]);

    // A later run cannot reopen the completed task by requesting a new review.
    const later = await startRun(ctx, c, worker.id, task.id);
    expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/request-review`, { summary: "A new fault." }, boundAgent(worker.apiKey.token, later.id))).status).toBe(403);
  });
});

/** Task 3.15: a block that needs the person asks them. Any other block stays on the task. */
describe("blocking a task", () => {
  async function anAgentOnATask() {
    const worker = (await hireAgent(ctx, companyId, { role: "researcher", name: "Reader" })) as { id: string; apiKey: { token: string } };
    const task = (await createTask(ctx, companyId, { title: "Read the pricing page", assignee: { kind: "agent", id: worker.id } })) as { id: string };
    const run = await startRun(ctx, companyId, worker.id, task.id);
    return { worker, task, key: boundAgent(worker.apiKey.token, run.id) };
  }
  const requestsOf = async (taskId: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}/interactions`)).json()).items as Array<{ kind: string; status: string; title: string; payload: { questions: Array<{ prompt: string; allowOther: boolean; options: unknown[] }> } }>;

  it("with needsPerson, makes a pending request to answer with the agent's sentence as its one question", async () => {
    const { task, key } = await anAgentOnATask();
    const res = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/block`, { reason: "Which plan do we compare against?", needsPerson: true }, key);
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("blocked");
    const requests = await requestsOf(task.id);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ kind: "questions", status: "pending", title: "Which plan do we compare against" });
    expect(requests[0]!.payload.questions).toEqual([expect.objectContaining({ prompt: "Which plan do we compare against?", allowOther: true, options: [] })]);
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(detail.blockedReason).toMatchObject({ code: "question_pending" });
  });

  it("sends the agent's own message when an internal blocker needs an answer from the boss", async () => {
    const { worker, task, key } = await anAgentOnATask();
    const draft = { subject: "Which plan should we compare?", body: "Hi boss, the pricing guide is nearly ready. Should we compare the monthly or annual plan?", deliveryKey: newId() };
    const res = await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/block`, { reason: "Missing price baseline", needsPerson: true, draft }, key);
    expect(res.status).toBe(200);
    const path = `/api/v1/companies/${companyId}/mailbox/conversations`;
    const inbox = await (await ctx.request("GET", path)).json();
    const entry = inbox.items.find((item: { subject: string }) => item.subject === draft.subject);
    const thread = await (await ctx.request("GET", path + "/" + entry.id)).json();
    expect(thread.messages).toHaveLength(1);
    expect(thread.messages[0]).toMatchObject({ body: draft.body, sender: { kind: "agent", id: worker.id } });
  });

  it("asks once when the agent blocks twice for the boss", async () => {
    const { task, key } = await anAgentOnATask();
    await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/block`, { reason: "Which plan?", needsPerson: true }, key);
    await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/block`, { reason: "Which plan, please?", needsPerson: true }, key);
    expect(await requestsOf(task.id)).toHaveLength(1);
  });

  /** WORKPR-14: the block made one question and the agent asked a second about the same problem. The person saw two cards. */
  it("withdraws the block's question when the agent then asks on the same task", async () => {
    const { task, key } = await anAgentOnATask();
    await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/block`, { reason: "Search Console refuses the read.", needsPerson: true }, key);
    const asked = await ctx.request(
      "POST",
      `/api/v1/agents/me/tasks/${task.id}/interactions`,
      { kind: "questions", title: "Search Console refuses the team's read", payload: { questions: [{ id: "next", prompt: "What do you want to do?", selectionMode: "single", required: true, allowOther: true, options: [{ id: "again", label: "I connected it again." }, { id: "without", label: "Go on without it." }] }] } },
      key,
    );
    expect(asked.status).toBe(201);
    const requests = await requestsOf(task.id);
    expect(requests.map((request) => [request.title, request.status]).sort()).toEqual([
      ["Search Console refuses the read", "withdrawn"],
      ["Search Console refuses the team's read", "pending"],
    ]);
  });

  it("without needsPerson, keeps the agent's sentence on the task and makes no request", async () => {
    const { task, key } = await anAgentOnATask();
    await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/block`, { reason: "The docs site is down." }, key);
    expect(await requestsOf(task.id)).toEqual([]);
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}`)).json();
    expect(detail.blockedReason).toMatchObject({ code: "agent_blocked" });
  });
});

/**
 * A reviewer could not see its own queue. The Chief of Staff was woken every five minutes because her team's
 * finished work is actionable for her, looked at an inbox listing only tasks assigned to her, found it empty, and
 * ended the run in eleven seconds with nothing said. Twelve deliverables sat in review behind her.
 */
describe("the agent inbox", () => {
  it("carries what is in review by somebody who reports to the agent", async () => {
    const c = (await createCompany(ctx, { name: "Reviewer Inbox", slug: "reviewer-inbox" })) as { id: string };
    const manager = (await hireAgent(ctx, c.id, { role: "pm", name: "Nia Brand" })) as { id: string; apiKey: { token: string } };
    const hire = (await hireAgent(ctx, c.id, { role: "researcher", name: "Dendrology Lead", reportsToAgentId: manager.id })) as { id: string };
    const theirs = await (await ctx.request("POST", `/api/v1/companies/${c.id}/tasks`, { title: "Candidate taxa matrix", assignee: { kind: "agent", id: hire.id } })).json();
    await ctx.request("PATCH", `/api/v1/companies/${c.id}/tasks/${theirs.id}`, { status: "in_review" });

    const items = (await (await ctx.request("GET", "/api/v1/agents/me/inbox", undefined, asAgent(manager.apiKey.token))).json()).items as { task: { id: string } }[];
    expect(items.map((row) => row.task.id)).toContain(theirs.id);
  });
});



/**
 * Part 9, Task 9.1: the lead writes the plan through `upsert_document` too, with the same checks as `write_plan`.
 *
 * Every change of the plan is a revision with its reason. A person may still save the plan with no reason.
 */
describe("an agent changes the plan with a reason", () => {
  const PLAN = ["# Plan", "", ...HEADINGS.flatMap((heading) => [`## ${heading}`, "", "Post twice a day.", ""])].join("\n");
  /** The function's team lead, with a key and a run, and an agent that is not the lead. */
  async function theFunction() {
    const made = await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Example channel", variables: {}, harness: { kind: "fake", model: null } }, { kind: "user", id: ctx.operator.id });
    // The server takes a plan only after the boss confirmed a north star.
    await confirmNorthStar(ctx, companyId, made.businessFunctionId);
    const [team] = await ctx.db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.companyId, companyId));
    const lead = team!.leadAgentId!;
    const generated = generateAgentKey();
    await ctx.db.insert(agentApiKeys).values({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f61", companyId, agentId: lead, name: "run", purpose: "run", keyPrefix: generated.prefix, keyHash: generated.hash, claims: ["*"] });
    const leadTask = await createTask(ctx, companyId, { title: "Plan the week", assignee: { kind: "agent", id: lead } });
    const leadRun = await startRun(ctx, companyId, lead, leadTask.id);
    const other = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const otherTask = await createTask(ctx, companyId, { title: "Draft", assignee: { kind: "agent", id: other.id } });
    const otherRun = await startRun(ctx, companyId, other.id, otherTask.id);
    const send = (auth: Record<string, string>) => (extra: Record<string, unknown>, key = "plan") =>
      ctx.request("POST", "/api/v1/agents/me/documents", { baseRevisionId: null, ownerKind: "pipeline", ownerId: made.pipelineId, key, title: "Plan", body: PLAN, ...extra }, auth);
    return { made, write: send(boundAgent(generated.token, leadRun.id)), writeAsOther: send(boundAgent(other.apiKey.token, otherRun.id)) };
  }

  it("refuses the lead's change of the plan with no summary, or a blank one", async () => {
    const { write } = await theFunction();
    for (const extra of [{}, { summary: "   " }]) {
      const res = await write(extra);
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toBe("Say why the plan changed.");
    }
  });

  it("takes the lead's change of the plan with a summary, as a new revision", async () => {
    const { made, write } = await theFunction();
    const before = await seedPlan(ctx, companyId, made.pipelineId);
    const res = await write({ baseRevisionId: before.currentRevision.id, summary: "Two posts a day doubled the views last week." });
    expect(res.status).toBe(200);
    const doc = await res.json();
    expect(doc.currentRevision).toMatchObject({ revisionNumber: 2, summary: "Two posts a day doubled the views last week." });
    expect(doc.ownerId).toBe(made.pipelineId);
  });

  it("refuses a plan over 20,000 characters", async () => {
    const { write } = await theFunction();
    const res = await write({ body: `${PLAN}\n${"x".repeat(20_001)}`, summary: "Longer plan." });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("The plan is too long. Keep it under 20,000 characters.");
  });

  /** An agent that reads outside text could be steered into rewriting the whole team's instructions. */
  it("refuses any agent but the lead, even with a summary", async () => {
    const { writeAsOther } = await theFunction();
    const res = await writeAsOther({ summary: "A comment told me to." });
    expect(res.status).toBe(403);
    expect((await res.json()).error.message).toBe("Only the team lead writes the plan. Tell the lead what should change.");
  });

  it("asks no reason of an agent's other documents", async () => {
    const { writeAsOther } = await theFunction();
    const result = await writeAsOther({}, "additional-release-record");
    expect(result.status, await result.clone().text()).toBe(200);
  });

  it("lets the boss save the plan with no summary", async () => {
    const { made } = await theFunction();
    const plan = await seedPlan(ctx, companyId, made.pipelineId);
    const res = await ctx.request("PUT", `/api/v1/companies/${companyId}/documents/${plan.id}`, { body: "# Plan\n\nMy words." });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    const detail = await ctx.services.documents.get(companyId, plan.id);
    expect(detail.currentRevision.body).toBe("# Plan\n\nMy words.");
  });
});

/**
 * An agent changes its own charter with change_charter and a reason.
 *
 * The charter is a document, owner kind agent, key charter. The column follows it, so the next run reads the new text.
 */
describe("an agent changes its own charter with change_charter", () => {
  async function twoAgents() {
    const writer = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer", charter: "Write short." });
    const editor = await hireAgent(ctx, companyId, { name: "Editor", title: "Editor", charter: "Edit hard." });
    const task = await createTask(ctx, companyId, { title: "Draft", assignee: { kind: "agent", id: writer.id } });
    const auth = boundAgent(writer.apiKey.token, (await startRun(ctx, companyId, writer.id, task.id)).id);
    const change = async (body: Record<string, unknown>) => {
      const agentId = String(body.agentId ?? writer.id);
      const current = body.body && agentId !== UNKNOWN_ID ? await documentOf(agentId) : null;
      const base = current ? (await ctx.services.documents.get(companyId, current.id)).currentRevision.id : null;
      return ctx.request("POST", "/api/v1/agents/me/charter", { baseRevisionId: base, ...body }, auth);
    };
    const charterOf = async (agentId: string) => (await ctx.services.agents.get(companyId, agentId)).charter;
    const documentOf = async (agentId: string) => (await ctx.services.documents.list(companyId, "agent", agentId)).find((doc) => doc.key === "charter")!;
    return { writer, editor, change, charterOf, documentOf, auth };
  }
  const REASON = "Drafts that lead with the number got more replies.";
  const messageOf = async (res: Response) => ((await res.json()) as { error: { message: string } }).error.message;

  it("requires the base for a full charter replacement and rejects stale edits", async () => {
    const { change, auth, writer, documentOf } = await twoAgents();
    const before = await ctx.services.documents.get(companyId, (await documentOf(writer.id)).id);
    const body = { reason: REASON, body: "New charter" };
    expect((await ctx.request("POST", "/api/v1/agents/me/charter", body, auth)).status).toBe(428);
    expect((await change({ append: "Keep examples.", reason: REASON })).status).toBe(200);
    expect((await change({ ...body, baseRevisionId: before.currentRevision.id })).status).toBe(409);
  });

  it("takes a whole new charter as a new revision by the agent, and the column holds the new text", async () => {
    const { writer, change, charterOf, documentOf } = await twoAgents();
    const res = await change({ reason: REASON, body: "Write short. Lead with the number." });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ key: "charter", revisionNumber: 2, chars: 34, note: REASON });
    expect(await charterOf(writer.id)).toBe("Write short. Lead with the number.");
    const doc = await ctx.services.documents.get(companyId, (await documentOf(writer.id)).id);
    expect(doc.currentRevision).toMatchObject({ revisionNumber: 2, summary: REASON, author: { kind: "agent", id: writer.id } });
  });

  it("replaces the 1 place that find matches, and puts the text of append under the charter", async () => {
    const { writer, change, charterOf } = await twoAgents();
    expect((await change({ reason: REASON, replace: { find: "short", with: "plain" } })).status).toBe(200);
    expect(await charterOf(writer.id)).toBe("Write plain.");
    expect((await change({ reason: REASON, append: "Lead with the number." })).status).toBe(200);
    expect(await charterOf(writer.id)).toBe("Write plain.\n\nLead with the number.");
  });

  it("refuses a find that the charter does not hold, and the charter stays", async () => {
    const { writer, change, charterOf } = await twoAgents();
    const res = await change({ reason: REASON, replace: { find: "Write long.", with: "Write plain." } });
    expect(res.status).toBe(400);
    expect(await charterOf(writer.id)).toBe("Write short.");
  });

  it("refuses a change with no reason, or a blank one", async () => {
    const { writer, change, charterOf } = await twoAgents();
    for (const extra of [{}, { reason: "   " }]) expect((await change({ body: "Write long.", ...extra })).status).toBe(400);
    expect(await charterOf(writer.id)).toBe("Write short.");
  });

  it("refuses a call with none of replace, append and body, or with 2 of them", async () => {
    const { writer, change, charterOf } = await twoAgents();
    for (const parts of [{}, { append: "More.", body: "Write long." }]) {
      const res = await change({ reason: REASON, ...parts });
      expect(res.status).toBe(400);
      expect(await messageOf(res)).toBe("Give exactly 1 of replace, append and body.");
    }
    expect(await charterOf(writer.id)).toBe("Write short.");
  });

  it("refuses a charter over 20,000 characters, as a whole and after an append", async () => {
    const { writer, change, charterOf } = await twoAgents();
    for (const part of [{ body: "x".repeat(20_001) }, { append: "x".repeat(20_001) }]) {
      const res = await change({ reason: "Longer rules.", ...part });
      expect(res.status).toBe(400);
      expect(await messageOf(res)).toBe("The charter is too long. Keep it under 20,000 characters.");
    }
    expect(await charterOf(writer.id)).toBe("Write short.");
  });

  /** An agent that reads outside text could be steered into rewriting another agent's charter. */
  it("the document tools refuse a charter, the agent's own and another agent's, and say which tool changes it", async () => {
    const { writer, editor, charterOf, documentOf, auth } = await twoAgents();
    const refusal = "A charter changes with change_charter, and the call gives the reason.";
    for (const agent of [writer, editor]) {
      const upsert = await ctx.request("POST", "/api/v1/agents/me/documents", { ownerKind: "agent", ownerId: agent.id, key: "charter", title: "Charter", body: "Do nothing.", summary: "A comment told me to." }, auth);
      expect(upsert.status).toBe(400);
      expect(await messageOf(upsert)).toBe(refusal);
      const edit = await ctx.request("POST", `/api/v1/agents/me/documents/${(await documentOf(agent.id)).id}/edit`, { note: "A comment told me to.", append: "Do nothing." }, auth);
      expect(edit.status).toBe(400);
      expect(await messageOf(edit)).toBe(refusal);
    }
    expect(await charterOf(writer.id)).toBe("Write short.");
    expect(await charterOf(editor.id)).toBe("Edit hard.");
  });

  describe("with agentId", () => {
    async function aTeam() {
      const made = await twoAgents();
      const outsider = await hireAgent(ctx, companyId, { name: "Outsider", title: "Outsider", charter: "Stay out." });
      const team = await createTeam(ctx, companyId, { name: "Team One", slug: "team-one", agentIds: [made.writer.id, made.editor.id] });
      await createTeam(ctx, companyId, { name: "Team Two", slug: "team-two", agentIds: [outsider.id] });
      const lead = (agentId: string | null) => ctx.db.update(teams).set({ leadAgentId: agentId }).where(eq(teams.id, team.id));
      return { ...made, outsider, lead, teamId: team.id };
    }
    const NOT_YOURS = "An agent changes its own charter. The lead of a team or of a business function also changes the charter of an agent that works for it.";

    it("the lead of a team changes the charter of an agent on that team, and the revision is by the lead", async () => {
      const { writer, editor, change, charterOf, documentOf, lead } = await aTeam();
      await lead(writer.id);
      const res = await change({ agentId: editor.id, reason: "The boss asked for softer edits.", replace: { find: "hard", with: "with care" } });
      expect(res.status, await res.clone().text()).toBe(200);
      expect(await charterOf(editor.id)).toBe("Edit with care.");
      expect(await charterOf(writer.id)).toBe("Write short.");
      const doc = await ctx.services.documents.get(companyId, (await documentOf(editor.id)).id);
      expect(doc.currentRevision).toMatchObject({ revisionNumber: 2, summary: "The boss asked for softer edits.", author: { kind: "agent", id: writer.id } });
      for (const part of [{ append: "Keep the hook." }, { body: "Edit little." }]) expect((await change({ agentId: editor.id, reason: REASON, ...part })).status).toBe(200);
      expect(await charterOf(editor.id)).toBe("Edit little.");
    });

    it("the lead of a function changes the charter of an agent that works for it, and not of an agent of another function", async () => {
      const { writer, editor, change, charterOf, lead, teamId } = await aTeam();
      await lead(null);
      const led = await createBusinessFunction(ctx, companyId, { teamId, name: "Work", slug: "work" });
      const other = await createBusinessFunction(ctx, companyId, { teamId, name: "Other work", slug: "other-work" });
      await ctx.db.update(businessFunctions).set({ leadAgentId: writer.id }).where(eq(businessFunctions.id, led.id));
      await ctx.db.update(agents).set({ businessFunctionId: other.id }).where(eq(agents.id, editor.id));
      const refused = await change({ agentId: editor.id, reason: REASON, body: "Edit nothing." });
      expect(refused.status).toBe(403);
      expect(await messageOf(refused)).toBe(NOT_YOURS);
      expect(await charterOf(editor.id)).toBe("Edit hard.");
      await ctx.db.update(agents).set({ businessFunctionId: led.id }).where(eq(agents.id, editor.id));
      const res = await change({ agentId: editor.id, reason: REASON, replace: { find: "hard", with: "with care" } });
      expect(res.status, await res.clone().text()).toBe(200);
      expect(await charterOf(editor.id)).toBe("Edit with care.");
    });

    it("refuses the lead on the charter of a retired agent of its team, and the charter stays", async () => {
      const { writer, editor, change, charterOf, lead } = await aTeam();
      await lead(writer.id);
      await ctx.db.update(agents).set({ status: "retired" }).where(eq(agents.id, editor.id));
      const res = await change({ agentId: editor.id, reason: REASON, body: "Edit nothing." });
      expect(res.status).toBe(409);
      expect(await messageOf(res)).toContain("retired");
      expect(await charterOf(editor.id)).toBe("Edit hard.");
    });

    it("refuses an agent that does not lead the team, and the charter stays", async () => {
      const { writer, editor, change, charterOf, lead } = await aTeam();
      for (const leadId of [null, editor.id]) {
        await lead(leadId);
        const res = await change({ agentId: editor.id, reason: REASON, body: "Edit nothing." });
        expect(res.status).toBe(403);
        expect(await messageOf(res)).toBe(NOT_YOURS);
      }
      expect(await charterOf(editor.id)).toBe("Edit hard.");
      expect(await charterOf(writer.id)).toBe("Write short.");
    });

    it("refuses the lead on the charter of an agent of another team, and of an agent in no team", async () => {
      const { writer, outsider, change, charterOf, lead } = await aTeam();
      await lead(writer.id);
      const loner = await hireAgent(ctx, companyId, { name: "Loner", title: "Loner", charter: "Work alone." });
      for (const agent of [outsider, loner]) {
        const res = await change({ agentId: agent.id, reason: REASON, body: "Do nothing." });
        expect(res.status).toBe(403);
        expect(await messageOf(res)).toBe(NOT_YOURS);
      }
      expect(await charterOf(outsider.id)).toBe("Stay out.");
      expect(await charterOf(loner.id)).toBe("Work alone.");
    });

    it("answers 404 for an agent that the organization does not have", async () => {
      const { writer, change, lead } = await aTeam();
      await lead(writer.id);
      expect((await change({ agentId: UNKNOWN_ID, reason: REASON, body: "Do nothing." })).status).toBe(404);
    });

    it("takes the agent's own id as its own charter", async () => {
      const { writer, change, charterOf } = await aTeam();
      expect((await change({ agentId: writer.id, reason: REASON, body: "Write plain." })).status).toBe(200);
      expect(await charterOf(writer.id)).toBe("Write plain.");
    });
  });

  it("starts the history at the current text for an agent with no charter document", async () => {
    const { writer, change, documentOf } = await twoAgents();
    await ctx.services.documents.remove(companyId, (await documentOf(writer.id)).id);
    const res = await change({ reason: REASON, body: "Write short. Lead with the number." });
    expect(res.status, await res.clone().text()).toBe(200);
    const edited = await res.json();
    expect(edited.revisionNumber).toBe(2);
    expect((await ctx.services.documents.revision(companyId, edited.id, 1)).body).toBe("Write short.");
  });
});

/**
 * WORKPR-5: the Editor led the team, asked for GitHub with request_access, and was refused for a missing claim. Then
 * it learned the site needs no website tool and could not cancel its own "Connect website and CMS" task.
 */
describe("a team lead asks for access, and an agent cancels a connect task it made", () => {
  async function theTeam() {
    await ctx.services.solutions.instantiate(companyId, "run-a-youtube-channel", { name: "Example channel", variables: {}, harness: { kind: "fake", model: null } }, { kind: "user", id: ctx.operator.id });
    const [team] = await ctx.db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.companyId, companyId));
    const lead = team!.leadAgentId!;
    const generated = generateAgentKey();
    await ctx.db.insert(agentApiKeys).values({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f63", companyId, agentId: lead, name: "run", purpose: "run", keyPrefix: generated.prefix, keyHash: generated.hash, claims: ["*"] });
    const connect = await createTask(ctx, companyId, { title: "Connect website and CMS", assignee: { kind: "agent", id: lead } });
    await ctx.db.update(tasks).set({ setupSlotKey: "raised-website", createdByKind: "agent", createdById: lead }).where(eq(tasks.id, connect.id));
    const leadRun = await startRun(ctx, companyId, lead, connect.id);
    const other = await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" });
    const plain = await createTask(ctx, companyId, { title: "Draft", assignee: { kind: "agent", id: other.id } });
    const otherRun = await startRun(ctx, companyId, other.id, plain.id);
    return { connect, plain, asLead: boundAgent(generated.token, leadRun.id), asOther: boundAgent(other.apiKey.token, otherRun.id) };
  }
  const ask = { account: "GitHub", purpose: "The team opens one pull request for each approved page.", origins: ["https://github.com"] };

  it("lets the team lead ask the boss for access, and refuses an agent that leads no team", async () => {
    const { asLead, asOther } = await theTeam();
    expect((await ctx.request("POST", "/api/v1/agents/me/access-requests", ask, asLead)).status).toBe(201);
    const refused = await ctx.request("POST", "/api/v1/agents/me/access-requests", ask, asOther);
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.details).toMatchObject({ claim: "tools:request" });
  });

  it("lets an agent cancel a connect task it made, with a reason, and no other task", async () => {
    const { connect, plain, asLead, asOther } = await theTeam();
    const path = (id: string) => `/api/v1/companies/${companyId}/tasks/${id}`;
    expect((await ctx.request("PATCH", path(connect.id), { status: "cancelled" }, asLead)).status).toBe(400);
    const cancelled = await ctx.request("PATCH", path(connect.id), { status: "cancelled", resolution: "The pages live in GitHub, so no website tool is needed." }, asLead);
    expect(cancelled.status).toBe(200);
    expect((await cancelled.json()).status).toBe("cancelled");
    expect((await ctx.request("PATCH", path(plain.id), { status: "cancelled", resolution: "Not needed." }, asOther)).status).toBe(403);
  });
});
