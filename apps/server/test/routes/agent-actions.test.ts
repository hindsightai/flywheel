import { reviewsAwaitingRevision } from "../../src/repos/task-relations";
import { taskSection } from "../../src/runtime/prompt/task";
import type { PromptInput } from "../../src/runtime/prompt/types";
import { eq } from "drizzle-orm";
import { agentApiKeys, newId, runs, taskActivity, taskRelations, tasks } from "@hindsightai/db";
import { BusinessFunctionCreate, InteractionCreate } from "@hindsightai/shared";
import { boundAgent, createCompany, createTask, finishRun, hireAgent, startRun, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
let writer: { id: string; apiKey: { token: string } };
let editor: { id: string; apiKey: { token: string } };
let runId: string;
let task: { id: string; identifier: string };
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  writer = await hireAgent(ctx, companyId, { name: "Writer", title: "W", harness: { kind: "fake", config: {} } });
  editor = await hireAgent(ctx, companyId, { name: "Editor", title: "E", harness: { kind: "fake", config: {} } });
  task = await createTask(ctx, companyId, { title: "Hook", status: "in_progress", assignee: { kind: "agent", id: writer.id } });
  const run = await ctx.runtime.runs.create(null, { companyId, agentId: writer.id, taskId: task.id, wakeId: null, invocationSource: "assigned", harness: "fake" });
  await ctx.runtime.runs.start(run.id);
  runId = run.id;
});
afterAll(() => ctx.close());

const asWriter = () => ({ authorization: `Bearer ${writer.apiKey.token}`, "x-flywheel-run-id": runId });
const me = (path: string, body?: unknown, method = "POST") => ctx.request(method, `/api/v1/agents/me${path}`, body, asWriter());
const getTask = async (id = task.id) => (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${id}`)).json();
const thread = async (id = task.id) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${id}/thread`)).json()).items;

describe("agent action routes", () => {
  it("create_task makes a subtask of the bound task, created by the agent in this run, and wakes the assignee", async () => {
    const res = await me("/tasks", { title: "Draft", assigneeAgentId: editor.id, priority: 2 });
    expect(res.status).toBe(201);
    const child = await res.json();
    expect(child).toMatchObject({ parentTaskId: task.id, status: "todo", assignee: { kind: "agent", id: editor.id }, createdBy: { kind: "agent", id: writer.id } });
    const wakes = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${editor.id}/wakes`)).json();
    expect(wakes.items.some((w: { reason: string; taskId: string }) => w.reason === "assigned" && w.taskId === child.id)).toBe(true);
    expect((await ctx.runtime.runs.get(companyId, runId)).id).toBe(runId); // effects are counted at finalize (Task 9)
  });
  it("create_task with blockedByTaskIds adds blocks relations", async () => {
    const blocker = await createTask(ctx, companyId, { title: "Blocker" });
    const child = await (await me("/tasks", { title: "After", blockedByTaskIds: [blocker.id] })).json();
    const detail = await getTask(child.id);
    expect(detail.relations).toEqual([expect.objectContaining({ taskId: blocker.id, relatedTaskId: child.id, kind: "blocks" })]);
  });
  /** Recommendation 3, the guard: the order an agent gives at create time holds without the agent. */
  it("create_task with blockedByTaskIds starts no run on the child until the blocker is done, then wakes its assignee", async () => {
    const blocker = await createTask(ctx, companyId, { title: "Research the market" });
    const child = await (await me("/tasks", { title: "Write the brief", assigneeAgentId: editor.id, blockedByTaskIds: [blocker.id] })).json();
    const runsOnChild = async () => (await ctx.runtime.runs.list(companyId, { taskId: child.id, limit: 50 })).items.length;
    const clearedWakes = async () => (await ctx.runtime.wakes.list(companyId, editor.id)).items.filter((w) => w.taskId === child.id && w.reason === "dependency_cleared");

    await ctx.runtime.tick();
    expect(await runsOnChild()).toBe(0);
    expect(await clearedWakes()).toEqual([]);

    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${blocker.id}`, { status: "done" });
    expect(await clearedWakes()).toHaveLength(1);
  });
  describe("request_task_changes", () => {
    const instructions = "Replace the estimate with the measured value.";
    const send = (authorTaskId: string, reviewId = task.id) => me(`/tasks/${reviewId}/request-changes`, { authorTaskId, instructions });
    const authorWithBlocker = async () => {
      const author = await createTask(ctx, companyId, { title: "Rewrite", assignee: { kind: "agent", id: editor.id } });
      await ctx.services.tasks.addRelation(companyId, task.id, { relatedTaskId: author.id, kind: "blocks" }, { kind: "user", id: ctx.operator.id });
      return author;
    };
    const wakes = async (agent: string, id: string) => (await ctx.runtime.wakes.list(companyId, agent)).items.filter(w => w.taskId === id && w.reason === "dependency_cleared");

    it("delivers one revision and returns the finished rewrite to the still-open reviewer", async () => {
      const author = await authorWithBlocker();
      await ctx.runtime.tick();
      expect(await getTask(author.id)).toMatchObject({ status: "blocked", blockedReason: { code: "dependency" } });
      await ctx.db.update(agentApiKeys).set({ claims: ["discovery:tasks:read"] }).where(eq(agentApiKeys.agentId, writer.id));
      expect((await me(`/tasks/${author.id}/dependencies`, { blockedByTaskIds: [] }, "PUT")).status).toBe(403);
      const responses = await Promise.all([send(author.id), send(author.id)]);
      expect(responses.map(r => r.status)).toEqual([200, 200]);
      expect((await thread(author.id)).filter((i: { comment?: { body: string } }) => i.comment?.body === instructions)).toHaveLength(1);
      expect(await wakes(editor.id, author.id)).toHaveLength(1);
      expect(await getTask(author.id)).toMatchObject({ status: "todo", relations: [expect.objectContaining({ taskId: author.id, relatedTaskId: task.id })] });
      expect(await getTask()).toMatchObject({ status: "blocked", blockedReason: { code: "dependency", params: { blocker: author.identifier } } });
      await finishRun(ctx, runId);
      expect((await send(author.id)).status).toBe(403);
      const editing = await startRun(ctx, companyId, editor.id, author.id, "dependency_cleared");
      const done = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${author.id}`, { status: "done", resolution: "Used the measured value." }, boundAgent(editor.apiKey.token, editing.id));
      expect(done.status).toBe(200);
      expect(await wakes(writer.id, task.id)).toEqual([expect.objectContaining({ status: expect.stringMatching(/pending|coalesced/), payload: { blockerTaskId: author.id } })]);
      expect((await getTask(task.id)).status).not.toBe("done");
    });

    it("refuses a revision author blocking on the reviewer, without recording a partial block", async () => {
      const author = await authorWithBlocker();
      expect((await send(author.id)).status).toBe(200);
      const editing = await startRun(ctx, companyId, editor.id, author.id, "dependency_cleared");
      const other = await createTask(ctx, companyId, { title: "Unrelated" });
      const revisionReviews = (await reviewsAwaitingRevision(ctx.db, companyId, author.id)).map(r => r.identifier);
      const prompt = taskSection({ task: { ...author, description: "", revisionReviews } } as PromptInput).join("\n");
      expect(prompt).toContain(task.identifier);
      expect(prompt).toContain("submit it by marking this task done with update_task");
      const before = await thread(author.id);
      const res = await ctx.request("POST", `/api/v1/agents/me/tasks/${author.id}/block`,
        { reason: "Review my revision", blockedByTaskIds: [other.id, task.id] }, boundAgent(editor.apiKey.token, editing.id));
      expect(res.status).toBe(409);
      expect(await res.text()).toContain("update_task");
      expect(await thread(author.id)).toEqual(before);
      expect((await getTask(author.id)).relations).toHaveLength(1);
    });

    it("preserves the existing dependency set when a replacement would form a cycle", async () => {
      const author = await authorWithBlocker();
      const earlier = await createTask(ctx, companyId, { title: "Earlier work" });
      const proposed = await createTask(ctx, companyId, { title: "New prerequisite" });
      const replace = (ids: string[]) => me(`/tasks/${task.id}/dependencies`, { blockedByTaskIds: ids }, "PUT");
      expect((await replace([earlier.id])).status).toBe(200);
      const before = (await getTask()).relations;
      expect((await replace([proposed.id, author.id])).status).toBe(409);
      expect((await getTask()).relations).toEqual(before);
    });

    it("rejects competing edges that together close a transitive cycle", async () => {
      const a = await authorWithBlocker();
      const b = await createTask(ctx, companyId, { title: "Middle" });
      const add = (from: string, to: string) => ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${from}/relations`, { relatedTaskId: to, kind: "blocks" });
      const res = await Promise.all([add(a.id, b.id), add(b.id, task.id)]);
      expect(res.map(r => r.status).sort()).toEqual([201, 409]);
    });

    it.each(["agent", "user"] as const)("recovers a legacy reciprocal revision edge only with author evidence (%s)", async kind => {
      const author = await authorWithBlocker();
      expect((await send(author.id)).status).toBe(200);
      await finishRun(ctx, runId);
      const editing = await startRun(ctx, companyId, editor.id, author.id, "dependency_cleared");
      const edge = newId();
      await ctx.db.insert(taskRelations).values({ id: edge, companyId, taskId: task.id, relatedTaskId: author.id, kind: "blocks" });
      await ctx.db.insert(taskActivity).values({ id: newId(), companyId, taskId: author.id, kind: "relation_added",
        actorId: kind === "agent" ? editor.id : ctx.operator.id, actorKind: kind, data: { relationId: edge, runId: editing.id } });
      await ctx.db.update(tasks).set({ status: "blocked" }).where(eq(tasks.id, author.id));
      await ctx.services.blockers.block(null, { companyId, taskId: author.id, cause: "dependency", params: { blocker: task.identifier }, runId: editing.id });
      await finishRun(ctx, editing.id, { outcome: "blocked" });
      const wakeCount = (await wakes(editor.id, author.id)).length;
      await Promise.all([ctx.runtime.supervisor.sweep(), ctx.runtime.supervisor.sweep()]);
      const result = await getTask(author.id);
      if (kind === "user") {
        expect(result.relations).toHaveLength(2);
        expect(result.status).toBe("blocked");
        expect(await wakes(editor.id, author.id)).toHaveLength(wakeCount);
      } else {
        expect(result.relations).toEqual([expect.objectContaining({ taskId: author.id, relatedTaskId: task.id })]);
        expect(result.status).toBe("todo");
        expect(await wakes(editor.id, author.id)).toHaveLength(wakeCount + 1);
        expect((await getTask()).status).toBe("blocked");
      }
    });

    it("retains an unrelated blocker until its own work finishes", async () => {
      const author = await authorWithBlocker();
      const other = await createTask(ctx, companyId, { title: "Supply measurements" });
      await ctx.services.tasks.addRelation(companyId, other.id, { relatedTaskId: author.id, kind: "blocks" }, { kind: "user", id: ctx.operator.id });
      await ctx.runtime.tick();
      expect((await send(author.id)).status).toBe(200);
      expect(await getTask(author.id)).toMatchObject({ status: "blocked", blockedReason: { params: { blocker: other.identifier } } });
      expect(await wakes(editor.id, author.id)).toHaveLength(0);
      await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${other.id}`, { status: "done" });
      expect(await wakes(editor.id, author.id)).toHaveLength(1);
    });

    it("records no changes if a second path would keep the author waiting on this review", async () => {
      const author = await authorWithBlocker();
      const other = await createTask(ctx, companyId, { title: "Intermediate step" });
      const operator = { kind: "user" as const, id: ctx.operator.id };
      await ctx.services.tasks.addRelation(companyId, task.id, { relatedTaskId: other.id, kind: "blocks" }, operator);
      await ctx.services.tasks.addRelation(companyId, other.id, { relatedTaskId: author.id, kind: "blocks" }, operator);
      expect((await send(author.id)).status).toBe(409);
      expect((await getTask(author.id)).relations).toContainEqual(expect.objectContaining({ taskId: task.id, relatedTaskId: author.id }));
      expect((await thread(author.id)).some((i: { comment?: { body: string } }) => i.comment?.body === instructions)).toBe(false);
      expect(await wakes(editor.id, author.id)).toHaveLength(0);
    });

    it("hands off an author task before admission has written its dependency sentence", async () => {
      const author = await authorWithBlocker();
      expect((await getTask(author.id)).blockedReason).toBeNull();
      expect((await send(author.id)).status).toBe(200);
      expect(await wakes(editor.id, author.id)).toHaveLength(1);
    });

    it.each(["awaiting_reply", "coalesced"] as const)("releases the blocked author after %s replaced its dependency sentence", async cause => {
      const author = await authorWithBlocker();
      await ctx.runtime.tick();
      expect((await getTask(author.id)).status).toBe("blocked");
      await ctx.services.blockers.block(null, { companyId, taskId: author.id, cause, params: { agent: "Editor" } });
      expect((await send(author.id)).status).toBe(200);
      expect((await getTask(author.id)).status).toBe("todo");
      expect(await wakes(editor.id, author.id)).toHaveLength(1);
    });

    it("keeps the author blocked until the boss answers an outstanding question", async () => {
      const author = await authorWithBlocker();
      await ctx.runtime.tick();
      const question = await ctx.services.interactions.ask(companyId, editor.id, author.id, null, InteractionCreate.parse({ kind: "questions", title: "Which source?", payload: { blocksTask: true, questions: [{ id: "q", prompt: "Which source?", selectionMode: "single", required: true, allowOther: true, options: [] }] } }));
      expect((await send(author.id)).status).toBe(200);
      expect(await getTask(author.id)).toMatchObject({ status: "blocked", blockedReason: { code: "question_pending" } });
      expect(await wakes(editor.id, author.id)).toHaveLength(0);
      await ctx.services.interactions.respond(companyId, question.id, { answers: [{ questionId: "q", optionIds: [], otherText: "December measurements." }] }, { kind: "user", id: ctx.operator.id });
      expect(await getTask(author.id)).toMatchObject({ status: "todo", blockedReason: null });
    });

    it("keeps the reviewer waiting for the boss if the rewrite finishes first", async () => {
      const author = await authorWithBlocker();
      expect((await send(author.id)).status).toBe(200);
      const question = await ctx.services.interactions.ask(companyId, writer.id, task.id, null, InteractionCreate.parse({ kind: "questions", title: "Which standard?", payload: { blocksTask: true, questions: [{ id: "q", prompt: "Which standard?", selectionMode: "single", required: true, allowOther: true, options: [] }] } }));
      await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${author.id}`, { status: "done" });
      expect(await getTask()).toMatchObject({ status: "blocked", blockedReason: { code: "question_pending" } });
      expect(await wakes(writer.id, task.id)).toHaveLength(0);
      await ctx.services.interactions.respond(companyId, question.id, { answers: [{ questionId: "q", optionIds: [], otherText: "The December standard." }] }, { kind: "user", id: ctx.operator.id });
      expect((await getTask()).status).toBe("todo");
    });

    it("refuses a different review, a missing edge and a cancelled rewrite", async () => {
      const author = await authorWithBlocker();
      const other = await createTask(ctx, companyId, { title: "Other review" });
      expect((await send(author.id, other.id)).status).toBe(403);
      expect((await send(other.id)).status).toBe(409);
      await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${author.id}`, { status: "cancelled" });
      expect((await send(author.id)).status).toBe(409);
      expect(await getTask(author.id)).toMatchObject({ status: "cancelled", relations: [expect.objectContaining({ taskId: task.id, relatedTaskId: author.id })] });
      expect(await wakes(editor.id, author.id)).toHaveLength(0);
    });
  });
  it("upsert_document creates on first write and revises on the second, authored by the agent in this run", async () => {
    const first = await me("/documents", { baseRevisionId: null, key: "draft", title: "Draft", body: "# v1" });
    expect(first.status).toBe(200);
    const { currentRevision } = await first.json();
    expect(currentRevision).toMatchObject({ revisionNumber: 1, author: { kind: "agent", id: writer.id } });
    const second = await (await me("/documents", { baseRevisionId: currentRevision.id, key: "draft", title: "Draft", body: "# v2", summary: "tightened" })).json();
    expect(second.currentRevision).toMatchObject({ revisionNumber: 2, summary: "tightened" });
  });
  it("upsert_document needs an ownerId for a routine (400) and refuses an owner this company does not have (404)", async () => {
    const missing = await me("/documents", { baseRevisionId: null, ownerKind: "routine", key: "brief", title: "Brief", body: "x" });
    expect(missing.status).toBe(400);
    expect((await missing.json()).error.details.fields[0].path).toBe("ownerId");
    expect((await me("/documents", { baseRevisionId: null, ownerKind: "routine", ownerId: UNKNOWN_ID, key: "brief", title: "Brief", body: "x" })).status).toBe(404);
  });
  it("an ungated review leaves the task, comments and run unchanged", async () => {
    const res = await me(`/tasks/${task.id}/request-review`, { summary: "Ready for a look." });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "in_progress", disposition: "continue" });
    expect((await ctx.runtime.runs.get(companyId, runId)).marks).not.toMatchObject({ reviewRequested: true });
    expect((await thread()).some((i: { comment?: { body: string } }) => i.comment?.body === "Ready for a look.")).toBe(false);
  });
  /** Walk of 2026-11-03: a Reviewer blocked a draft and asked the Editor in a comment. Nothing woke the Editor. */
  it("block_task wakes the lead of the task's function with the reason, and names the lead on the task", async () => {
    const team = await ctx.services.teams.create(companyId, { name: "Content", slug: "content", leadAgentId: editor.id, agentIds: [writer.id, editor.id] });
    const { id: fnId } = await ctx.db.transaction((tx) => ctx.services.businessFunctions.createWithin(tx, companyId, BusinessFunctionCreate.parse({ teamId: team.id, name: "Pages", slug: "pages", status: "running" }), { kind: "user", id: ctx.operator.id }, { leadAgentId: editor.id }));
    await ctx.db.update(tasks).set({ businessFunctionId: fnId }).where(eq(tasks.id, task.id));
    await me(`/tasks/${task.id}/block`, { reason: "The draft must go back to Draft." });
    // A lead page, not a mention: the wake queue drops every mention, and three blocks woke nobody on 2026-11-19.
    const wakes = (await ctx.runtime.wakes.list(companyId, editor.id)).items.filter((w) => w.reason === "supervision");
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toMatchObject({ status: "pending", taskId: null, payload: { stalls: [expect.objectContaining({ cause: "agent_blocked", detail: "The draft must go back to Draft" })] } });
    const actor = { companyId, userId: ctx.operator.id, role: "owner" as const };
    const mailbox = await ctx.services.mailboxConversations.list(actor);
    expect(mailbox.items.some(item => item.kind === "request" && item.sourceTaskId === task.id)).toBe(false);
    // The task stopped at this moment, so the page gives no count of minutes.
    expect((wakes[0]!.payload as { stalls: object[] }).stalls[0]).not.toHaveProperty("stoppedForMinutes");
    expect((await getTask()).blockedReason).toMatchObject({ code: "agent_blocked", params: { agent: "Writer", lead: "Editor" } });
  });

  /**
   * Run of 2026-11-30: the Editor blocked MYORGA-7, and the block woke the Producer, its lead. Each comment of the
   * Producer on the task woke the Editor, the wake took the block off, and the Editor blocked the task again, which
   * woke the Producer again. 8 runs started in 2 minutes after the boss said no to the thing the task waits for.
   */
  describe("a task that its agent blocked, and the lead that the block woke", () => {
    const asLead = () => ({ authorization: `Bearer ${editor.apiKey.token}` });
    const say = (body: string, clearsBlock?: boolean) => ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body, ...(clearsBlock === undefined ? {} : { clearsBlock }) }, asLead());
    /** The wakes of an agent after the task was assigned. */
    const wakesOf = async (agentId: string) => (await ctx.runtime.wakes.list(companyId, agentId)).items.filter((w) => w.reason !== "assigned").map((w) => w.reason).sort();
    beforeEach(async () => {
      const team = await ctx.services.teams.create(companyId, { name: "Content", slug: "content", leadAgentId: editor.id, agentIds: [writer.id, editor.id] });
      const { id: fnId } = await ctx.db.transaction((tx) => ctx.services.businessFunctions.createWithin(tx, companyId, BusinessFunctionCreate.parse({ teamId: team.id, name: "Pages", slug: "pages", status: "running" }), { kind: "user", id: ctx.operator.id }, { leadAgentId: editor.id }));
      await ctx.db.update(tasks).set({ businessFunctionId: fnId }).where(eq(tasks.id, task.id));
    });

    it("keeps a Codex shell startup fault with the runtime even when the agent asks for help", async () => {
      await ctx.db.update(runs).set({ harness: "codex_local" }).where(eq(runs.id, runId));
      const res = await me(`/tasks/${task.id}/block`, { reason: "bwrap: setting up uid map: Permission denied", needsPerson: true });
      expect(res.status).toBe(200);
      expect(await getTask()).toMatchObject({ status: "blocked", blockedReason: { code: "shell_unavailable" } });
      expect(await wakesOf(editor.id)).toEqual([]);
    });

    it("a comment of the lead leaves the task blocked with its sentence and wakes nobody, so the block wakes the lead 1 time", async () => {
      await me(`/tasks/${task.id}/block`, { reason: "The tools are not on this machine." });
      expect((await say("This task stays blocked.")).status).toBe(201);
      expect((await say("Agreed, it stays blocked.")).status).toBe(201);
      expect(await wakesOf(writer.id)).toEqual([]);
      expect(await wakesOf(editor.id)).toEqual(["supervision"]);
      await ctx.runtime.tick();
      expect(await getTask()).toMatchObject({ status: "blocked", blockedReason: { code: "agent_blocked", params: { agent: "Writer", detail: "The tools are not on this machine", lead: "Editor" } } });
      expect((await ctx.runtime.runs.list(companyId, { taskId: task.id, limit: 50 })).items.map((run) => run.id)).toEqual([runId]);
    });

    it("the lead asks the boss on the blocked task, the task says that it waits on the boss, and the no of the boss wakes the agent of the task 1 time", async () => {
      await me(`/tasks/${task.id}/block`, { reason: "The tools are not on this machine." });
      const asked = await ctx.services.interactions.ask(companyId, editor.id, task.id, null, InteractionCreate.parse({ kind: "questions", title: "Put the tools on this machine?", payload: { questions: [{ id: "q", prompt: "Put the tools on this machine?", selectionMode: "single", required: true, allowOther: true, options: [] }] } }));
      await say("I asked the boss.");
      expect(await getTask()).toMatchObject({ status: "blocked", blockedReason: { code: "question_pending" } });
      expect(await wakesOf(writer.id)).toEqual([]);
      await ctx.services.interactions.respond(companyId, asked.id, { answers: [{ questionId: "q", optionIds: [], otherText: "Not today." }] }, { kind: "user", id: ctx.operator.id });
      expect(await getTask()).toMatchObject({ status: "todo", blockedReason: null });
      expect(await wakesOf(writer.id)).toEqual(["question_answered"]);
      await me(`/tasks/${task.id}/block`, { reason: "The boss chose not to put the tools on this machine yet." });
      await say("This task stays blocked.");
      expect(await wakesOf(writer.id)).toEqual(["question_answered"]);
      expect(await wakesOf(editor.id)).toEqual(["supervision", "supervision"]);
      expect(await getTask()).toMatchObject({ status: "blocked", blockedReason: { code: "agent_blocked", params: { detail: "The boss chose not to put the tools on this machine yet" } } });
    });

    it("a comment of the lead that clears the block wakes the agent of the task with the comment", async () => {
      await me(`/tasks/${task.id}/block`, { reason: "I need the brand guide." });
      const said = await (await say("The brand guide is in the shared directory.", true)).json();
      const wakes = (await ctx.runtime.wakes.list(companyId, writer.id)).items.filter((w) => w.reason !== "assigned");
      expect(wakes.map((w) => [w.reason, w.taskId, w.payload])).toEqual([["commented", task.id, { commentIds: [said.id] }]]);
    });

    it("a comment of the boss on the blocked task wakes the agent of the task", async () => {
      await me(`/tasks/${task.id}/block`, { reason: "I need the brand guide." });
      await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/comments`, { body: "It is in the shared directory." });
      expect(await wakesOf(writer.id)).toEqual(["commented"]);
    });
  });

  it("block_task by the lead itself wakes nobody else", async () => {
    const team = await ctx.services.teams.create(companyId, { name: "Content", slug: "content", leadAgentId: writer.id, agentIds: [writer.id] });
    const { id: fnId } = await ctx.db.transaction((tx) => ctx.services.businessFunctions.createWithin(tx, companyId, BusinessFunctionCreate.parse({ teamId: team.id, name: "Pages", slug: "pages", status: "running" }), { kind: "user", id: ctx.operator.id }, { leadAgentId: writer.id }));
    await ctx.db.update(tasks).set({ businessFunctionId: fnId }).where(eq(tasks.id, task.id));
    await me(`/tasks/${task.id}/block`, { reason: "I need the brand guide." });
    expect((await getTask()).blockedReason).toMatchObject({ code: "agent_blocked", params: { agent: "Writer" } });
    expect((await getTask()).blockedReason.params.lead).toBeUndefined();
    const mailbox = await ctx.services.mailboxConversations.list({ companyId, userId: ctx.operator.id, role: "owner" });
    expect(mailbox.items.some(item => item.kind === "request" && item.sourceTaskId === task.id)).toBe(false);
  });

  it("block_task comments, sets the status to blocked, writes the agent's sentence, releases the checkout, and marks the run", async () => {
    await me(`/tasks/${task.id}/checkout`, {});
    const res = await me(`/tasks/${task.id}/block`, { reason: "I need the brand guide." });
    expect(res.status).toBe(200);
    const detail = await getTask();
    expect(detail).toMatchObject({ status: "blocked", checkout: null, blockedReason: { code: "agent_blocked", params: { agent: "Writer", detail: "I need the brand guide" } } });
    expect((await ctx.runtime.runs.get(companyId, runId)).marks).toMatchObject({ blocked: true });
    const kinds = (await thread()).map((i: { type: string; activity?: { kind: string } }) => i.activity?.kind ?? i.type);
    expect(kinds).toEqual(expect.arrayContaining(["status_changed", "blocked", "comment"]));
  });
  /**
   * An agent waiting on a colleague is waiting on the company, not on a person.
   *
   * Every block said `agent_blocked`, which is one of the causes only the operator can clear, so an agent that
   * used the tool exactly as offered — "and optionally which tasks must finish first" — still put the task on the
   * Boss's desk. On a live company the Boss's inbox read "Integrate and verify all six daily plans, Needs you",
   * and the answer was another agent finishing its maps.
   */
  it("block_task names a dependency when it names the tasks, and keeps the operator's cause when it names none", async () => {
    const maps = await createTask(ctx, companyId, { title: "Build the maps" });
    const done = await createTask(ctx, companyId, { title: "Already finished" });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${done.id}`, { status: "done" });

    await me(`/tasks/${task.id}/checkout`, {});
    await me(`/tasks/${task.id}/block`, { reason: "I need the six tested maps.", blockedByTaskIds: [maps.id, done.id] });
    // Only the open one holds it up, and the cause is the one the runtime clears itself.
    expect(await getTask()).toMatchObject({ status: "blocked", blockedReason: { code: "dependency", params: { agent: "Writer", blocker: maps.identifier } } });

    // Nothing named is still the operator's: a person really must act.
    const other = await createTask(ctx, companyId, { title: "Needs a person", assignee: { kind: "agent", id: writer.id } });
    await me(`/tasks/${other.id}/block`, { reason: "The brand guide is not anywhere I can read." });
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${other.id}`)).json();
    expect(detail).toMatchObject({ blockedReason: { code: "agent_blocked" } });
  });

  it.each(["done", "cancelled"] as const)("a %s prerequisite cannot turn an internal wait into a human request", async status => {
    const prerequisite = await createTask(ctx, companyId, { title: "Check the sources" });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${prerequisite.id}`, { status });
    const res = await me(`/tasks/${task.id}/block`, { reason: "Waiting for the source check.", blockedByTaskIds: [prerequisite.id] });
    expect(res.status).toBe(409);
    expect((await res.json()).error.details.code).toBe(status === "done" ? "dependencies_satisfied" : "dependency_cancelled");
    expect(await getTask()).toMatchObject({ status: "in_progress", blockedReason: null });
    const mailbox = await ctx.services.mailboxConversations.list({ companyId, userId: ctx.operator.id, role: "owner" });
    expect(mailbox.items.some(item => item.kind === "request" && item.sourceTaskId === task.id)).toBe(false);
  });

  it("delivers an explicit question after the named prerequisite has finished", async () => {
    const prerequisite = await createTask(ctx, companyId, { title: "Compare the estimates" });
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${prerequisite.id}`, { status: "done" });
    const res = await me(`/tasks/${task.id}/block`, { reason: "Which estimate should we use?", needsPerson: true, blockedByTaskIds: [prerequisite.id] });
    expect(res.status).toBe(200);
    const mailbox = await ctx.services.mailboxConversations.list({ companyId, userId: ctx.operator.id, role: "owner" });
    expect(mailbox.items.filter(item => item.kind === "request" && item.sourceTaskId === task.id && item.needsAction)).toHaveLength(1);
  });

  it("closing a prerequisite during block leaves no stale wait or owner conversation", async () => {
    const prerequisite = await createTask(ctx, companyId, { title: "Check the measurements" });
    const [block, finish] = await Promise.all([
      me(`/tasks/${task.id}/block`, { reason: "Waiting for the measurements.", blockedByTaskIds: [prerequisite.id] }),
      ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${prerequisite.id}`, { status: "done" }),
    ]);
    expect(finish.status).toBe(200);
    expect([200, 409]).toContain(block.status);
    if (block.status === 409) expect((await block.json()).error.details.code).toBe("dependencies_satisfied");
    expect((await getTask()).blockedReason).toBeNull();
    const mailbox = await ctx.services.mailboxConversations.list({ companyId, userId: ctx.operator.id, role: "owner" });
    expect(mailbox.items.some(item => item.kind === "request" && item.sourceTaskId === task.id)).toBe(false);
  });

  it("set_dependencies replaces the incoming blocks relations", async () => {
    const a = await createTask(ctx, companyId, { title: "A" });
    const b = await createTask(ctx, companyId, { title: "B" });
    await me(`/tasks/${task.id}/dependencies`, { blockedByTaskIds: [a.id] }, "PUT");
    const after = await (await me(`/tasks/${task.id}/dependencies`, { blockedByTaskIds: [b.id] }, "PUT")).json();
    expect(after.relations.map((r: { taskId: string }) => r.taskId)).toEqual([b.id]);
  });
  it.each([1, 3])("refuses a timer or a prose-only block waiting on a task %i hops downstream", async hops => {
    await ctx.services.teams.create(companyId, { name: "Warehouse operations", slug: "warehouse", leadAgentId: editor.id, agentIds: [writer.id, editor.id] });
    let downstream = task;
    for (let i = 0; i < hops; i++) {
      const next = await createTask(ctx, companyId, { title: "Process the next batch" });
      await ctx.services.tasks.addRelation(companyId, downstream.id, { relatedTaskId: next.id, kind: "blocks" }, { kind: "user", id: ctx.operator.id });
      downstream = next;
    }
    for (const [action, body] of [
      ["schedule-wake", { delaySec: 3600, note: `Check ${downstream.identifier} for the missing input.` }],
      ["schedule-wake", { delaySec: 300, waitForTaskIds: [downstream.identifier] }],
      ["block", { reason: `Waiting on ${downstream.id} for that input.` }],
    ] as const) {
      const res = await me(`/tasks/${task.id}/${action}`, body);
      expect(res.status).toBe(409);
      expect((await res.json()).error.details).toMatchObject({ code: "dependency_cycle", blockedTaskId: task.id, blockerTaskId: downstream.id });
    }
    const external = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${task.id}`, { waitingOn: downstream.identifier });
    expect(external.status).toBe(409);
    expect((await external.json()).error.details.code).toBe("dependency_cycle");
    expect((await ctx.runtime.wakes.list(companyId, writer.id)).items.some(w => w.reason === "scheduled")).toBe(false);
    expect((await getTask()).status).toBe("in_progress");
  });

  it("rejects a child waiting on its ancestor through a prerequisite and rolls back creation", async () => {
    const other = await createTask(ctx, companyId, { title: "Inventory check" });
    const actor = { kind: "user" as const, id: ctx.operator.id };
    await ctx.services.tasks.addRelation(companyId, task.id, { relatedTaskId: other.id, kind: "blocks" }, actor);
    const res = await me("/tasks", { title: "Verify the input", blockedByTaskIds: [other.id] });
    expect(res.status).toBe(409);
    expect((await res.json()).error.details.code).toBe("dependency_cycle");
    expect((await getTask()).children).toEqual([]);
    const reparent = await ctx.request("PATCH", `/api/v1/companies/${companyId}/tasks/${other.id}`, { parentTaskId: task.id });
    expect(reparent.status).toBe(409);
    expect((await getTask(other.id)).parent).toBeNull();
  });
  it("includes an existing timed wait when a later dependency would close a loop", async () => {
    const audit = await createTask(ctx, companyId, { title: "Audit the inventory" });
    const timer = await me(`/tasks/${task.id}/schedule-wake`, { delaySec: 600, note: `Check ${audit.identifier} for fresh counts.` });
    expect(timer.status).toBe(202);
    const reverse = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/relations`, { relatedTaskId: audit.id, kind: "blocks" });
    expect(reverse.status).toBe(409);
    expect((await reverse.json()).error.details.code).toBe("dependency_cycle");
  });

  it("serializes a timed wait racing the reverse dependency", async () => {
    const audit = await createTask(ctx, companyId, { title: "Audit the inventory" });
    const responses = await Promise.all([
      me(`/tasks/${task.id}/schedule-wake`, { delaySec: 600, waitForTaskIds: [audit.id] }),
      ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/relations`, { relatedTaskId: audit.id, kind: "blocks" }),
    ]);
    expect(responses.filter(response => response.ok)).toHaveLength(1);
    const refused = responses.find(response => !response.ok)!;
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.details.code).toBe("dependency_cycle");
  });
  it("schedule_wake enqueues a scheduled wake not before the delay and marks the run", async () => {
    const res = await me(`/tasks/${task.id}/schedule-wake`, { delaySec: 600, note: "wait for the data" });
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.wake).toMatchObject({ reason: "scheduled", status: "pending" });
    expect(Date.parse(body.wake.notBefore)).toBeGreaterThan(Date.now() + 500_000);
    expect((await ctx.runtime.runs.get(companyId, runId)).marks).toMatchObject({ wakeScheduled: true });
    // Keyed on the minute: the same time again is told to the agent as a duplicate; another time is another wake.
    const again = await me(`/tasks/${task.id}/schedule-wake`, { delaySec: 600 });
    expect(again.status).toBe(409);
    expect((await again.json()).error.details.code).toBe("duplicate");
    expect((await me(`/tasks/${task.id}/schedule-wake`, { delaySec: 7200 })).status).toBe(202);
    const wakes = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${writer.id}/wakes`)).json();
    expect(wakes.items.filter((w: { reason: string; status: string }) => w.reason === "scheduled" && w.status === "pending")).toHaveLength(2);
  });
  it("reassign_task hands another task to the editor with a reason and wakes it; the bound task and finished tasks are refused", async () => {
    const other = await createTask(ctx, companyId, { title: "Other", status: "in_progress", assignee: { kind: "agent", id: writer.id } });
    const res = await me(`/tasks/${other.id}/reassign`, { assigneeAgentId: editor.id, reason: "Editor owns tone." });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "todo", assignee: { kind: "agent", id: editor.id } });
    const wakes = await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${editor.id}/wakes`)).json();
    expect(wakes.items.some((w: { reason: string }) => w.reason === "reassigned")).toBe(true);
    const self = await me(`/tasks/${task.id}/reassign`, { assigneeAgentId: editor.id, reason: "x" });
    expect(self.status).toBe(409);
    expect((await self.json()).error.details.code).toBe("reassignment_current_task");
    const done = await createTask(ctx, companyId, { title: "Done", status: "done" });
    expect((await me(`/tasks/${done.id}/reassign`, { assigneeAgentId: editor.id, reason: "x" })).status).toBe(409);
  });
  it("every action route needs an agent key with the claim and a running run", async () => {
    expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/block`, { reason: "x" })).status).toBe(401);
    expect((await ctx.request("POST", `/api/v1/agents/me/tasks/${task.id}/block`, { reason: "x" }, { authorization: `Bearer ${writer.apiKey.token}` })).status).toBe(401);
    // A key narrowed to reads (P3 narrows per key; here the row is edited) is refused with the claim it lacks.
    // `block` is always on, so the narrowed key is shown against a route that does carry a claim.
    await ctx.db.update(agentApiKeys).set({ claims: ["discovery:tasks:read"] }).where(eq(agentApiKeys.agentId, writer.id));
    const denied = await me(`/tasks/${task.id}/dependencies`, { blockedByTaskIds: [] }, "PUT");
    expect(denied.status).toBe(403);
    expect((await denied.json()).error.details).toMatchObject({ code: "missing_claim", claim: "dependencies:write" });
  });
});
