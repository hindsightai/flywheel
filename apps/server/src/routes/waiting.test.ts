import { ApprovalCreate, type Case, type WaitingQueue } from "@hindsight-os/shared";
import { asAgent, boundAgent, createBusinessFunction, createCompany, createTask, createTeam, hireAgent, startRun } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * Waiting on a person.
 *
 * Every work item owed to a person, grouped by the function that owns it, each with its approval chain. A work
 * item owes a person when it carries an ask.
 */
let ctx: TestContext;
let companyId: string;
let teamId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  teamId = (await createTeam(ctx, companyId)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;

const makeFunction = (name: string, slug: string) =>
  createBusinessFunction(ctx, companyId, { teamId, name, slug, status: "setting_up", traits: { owedToAPerson: true } });

const askedItem = (title: string, businessFunctionId: string | null) =>
  json<Case>("POST", "/cases", {
    title,
    ...(businessFunctionId ? { businessFunctionId } : {}),
    asks: { verb: "do", instruction: `Do it: ${title}`, confirmLabel: "Done" },
  });

const queue = () => json<WaitingQueue>("GET", "/waiting");

describe("waiting on a person", () => {
  it("groups the work items a person owes by business function, and leaves out the ones that ask nothing", async () => {
    const channel = await makeFunction("Generated Genius AI", "generated-genius-ai");
    const devrel = await makeFunction("DevRel", "devrel");
    const asked = await askedItem("Connect YouTube", channel.id);
    await askedItem("Verify your phone number", channel.id);
    await askedItem("Pick a conference", devrel.id);
    // Neither of these owes anybody: one asks nothing, the other is answered.
    await json<Case>("POST", "/cases", { title: "Read what this company already pays for", businessFunctionId: channel.id });
    await json<Case>("POST", `/cases/${asked.id}/answer`, { confirmed: true });

    const answer = await queue();
    // The groups follow the function order, which is by name: DevRel, then Generated Genius AI.
    expect(answer.groups.map((group) => group.businessFunctionName)).toEqual(["DevRel", "Generated Genius AI"]);
    expect(answer.groups[0]).toMatchObject({ businessFunctionId: devrel.id, businessFunctionSlug: "devrel", businessFunctionStatus: "setting_up", teamId });
    expect(answer.groups[0]?.items.map((item) => item.case.title)).toEqual(["Pick a conference"]);
    expect(answer.groups[1]?.items.map((item) => item.case.title)).toEqual(["Verify your phone number"]);
    // Every row carries the ask it is waiting on.
    expect(answer.groups[1]?.items[0]?.case.asks).toMatchObject({ verb: "do", confirmLabel: "Done" });
  });

  it("carries the approval chain of the work the item is doing, each approval once and oldest first", async () => {
    const channel = await makeFunction("Generated Genius AI", "generated-genius-ai");
    const item = await askedItem("Approve the video", channel.id);
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Editor" })) as { id: string };
    const first = (await createTask(ctx, companyId, { title: "Cut the video", assignee: { kind: "agent", id: agent.id } })) as { id: string };
    const second = (await createTask(ctx, companyId, { title: "Write the description" })) as { id: string };
    await ctx.request("PUT", `${base()}/cases/${item.id}/tasks`, { taskId: first.id, role: "work" });
    await ctx.request("PUT", `${base()}/cases/${item.id}/tasks`, { taskId: second.id, role: "output" });

    // One approval over both tasks, then a second over one of them.
    const signOff = await json<{ id: string }>("POST", "/approvals", { title: "Reviewer signed off", taskIds: [first.id, second.id] });
    const publish = await json<{ id: string }>("POST", "/approvals", { title: "You approve", taskIds: [first.id] });
    await ctx.request("POST", `${base()}/approvals/${signOff.id}/approve`, { decisionNote: "Good." });

    const chain = (await queue()).groups[0]?.items[0]?.chain ?? [];
    expect(chain.map((step) => step.title)).toEqual(["Reviewer signed off", "You approve"]);
    expect(chain[0]).toMatchObject({ approvalId: signOff.id, status: "approved", decidedBy: { kind: "user" } });
    expect(chain[0]?.decidedAt).not.toBeNull();
    expect(chain[1]).toMatchObject({ approvalId: publish.id, status: "pending", decidedBy: null, decidedAt: null });
  });

  /**
   * The battlecards run on 2026-10-30: an agent filed three cards and resolved them, and the publish stop opened
   * three approvals. The work items asked nothing and no task did their work, so the queue showed none of them.
   * The person had no screen to approve on and Published work stayed empty.
   */
  it("lists a deliverable an agent's publish waits on, with that approval as its chain", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, { kind: "user", id: ctx.operator.id });
    const fn = await json<{ deliverableTypes: Array<{ id: string; key: string }> }>("GET", `/business-functions/${made.businessFunctionId}`);
    const battlecard = fn.deliverableTypes.find((t) => t.key === "battlecard")!;
    const writer = (await hireAgent(ctx, companyId, { role: "general", name: "Card writer" })) as { id: string; apiKey: { token: string } };
    const run = await startRun(ctx, companyId, writer.id, null);
    const card = await json<Case>("POST", "/cases", { title: "Mem0 battlecard", businessFunctionId: made.businessFunctionId, deliverableTypeId: battlecard.id, fields: { competitor: "Mem0", "what-changed": "The first card." } });
    const refused = await ctx.request("POST", `${base()}/cases/${card.id}/resolve`, { resolution: "The Mem0 card is ready." }, boundAgent(writer.apiKey.token, run.id));
    expect(refused.status).toBe(409);
    const approvalId = ((await refused.json()) as { error: { details: { approvalId: string } } }).error.details.approvalId;

    const item = (await queue()).groups.flatMap((group) => group.items).find((entry) => entry.case.id === card.id);
    expect(item?.chain).toMatchObject([{ approvalId, status: "pending" }]);

    // Approved, it leaves the queue: the approval published it.
    await ctx.request("POST", `${base()}/approvals/${approvalId}/approve`, { decisionNote: "" });
    const after = (await queue()).groups.flatMap((group) => group.items).map((entry) => entry.case.id);
    expect(after).not.toContain(card.id);
    expect((await json<Case>("GET", `/cases/${card.id}`)).status).toBe("resolved");
  });

  /** After "Ask for a change" the agent has the next move. The deliverable waits on the team. */
  it("leaves out a deliverable the person sent back, and a second resolve reuses that approval", async () => {
    const made = await ctx.services.solutions.instantiate(companyId, "watch-competitors", { name: "Battlecards", variables: {} }, { kind: "user", id: ctx.operator.id });
    const fn = await json<{ deliverableTypes: Array<{ id: string; key: string }> }>("GET", `/business-functions/${made.businessFunctionId}`);
    const battlecard = fn.deliverableTypes.find((t) => t.key === "battlecard")!;
    const writer = (await hireAgent(ctx, companyId, { role: "general", name: "Card writer" })) as { id: string; apiKey: { token: string } };
    const run = await startRun(ctx, companyId, writer.id, null);
    const card = await json<Case>("POST", "/cases", { title: "Zep battlecard", businessFunctionId: made.businessFunctionId, deliverableTypeId: battlecard.id, fields: { competitor: "Zep", "what-changed": "The first card." } });
    const resolve = () => ctx.request("POST", `${base()}/cases/${card.id}/resolve`, { resolution: "The Zep card is ready." }, boundAgent(writer.apiKey.token, run.id));
    const approvalId = ((await (await resolve()).json()) as { error: { details: { approvalId: string } } }).error.details.approvalId;

    await ctx.request("POST", `${base()}/approvals/${approvalId}/request-revision`, { decisionNote: "Name the price." });
    const ids = (await queue()).groups.flatMap((group) => group.items).map((entry) => entry.case.id);
    expect(ids).not.toContain(card.id);

    // The agent tries again while the change is asked. The rule points at the same approval.
    const again = await resolve();
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: { details: { approvalId: string } } }).error.details.approvalId).toBe(approvalId);
  });

  it("puts the work items under no function in a group of their own, last", async () => {
    const channel = await makeFunction("Generated Genius AI", "generated-genius-ai");
    await askedItem("Connect YouTube", channel.id);
    await askedItem("Sign the lease", null);
    const answer = await queue();
    expect(answer.groups.map((group) => group.businessFunctionId)).toEqual([channel.id, null]);
    expect(answer.groups[1]).toMatchObject({ businessFunctionName: null, businessFunctionSlug: null, businessFunctionStatus: null, teamId: null });
    expect(answer.groups[1]?.items[0]?.chain).toEqual([]);
  });

  /**
   * P4.3: the queue reads the stored date, and nothing derives one.
   *
   * Longest wait first. A work item nothing outside the company holds has no date, so it comes after every
   * item that has one. The dates here are older than the rows, which is the point: a queue that sorted by
   * when the row was written would answer the other way round.
   */
  it("puts the longest wait first, and the work nobody outside holds last", async () => {
    const cash = await makeFunction("Collect what we are owed", "collect-what-we-are-owed");
    const waiting = (title: string, who: string | null, since: string | null) =>
      json<Case>("POST", "/cases", {
        title,
        businessFunctionId: cash.id,
        asks: { verb: "do", instruction: `Approve ${title}`, confirmLabel: "Approved" },
        ...(who ? { waitingOn: who, waitingSince: since } : {}),
      });
    // Filed youngest first, so the order the queue answers cannot come from the order they were written.
    await waiting("Invoice 2043 to Pennant Rail", null, null);
    await waiting("Invoice 2042 to Harbourline Safety", "Harbourline Safety accounts payable", "2026-10-26T09:00:00.000Z");
    await waiting("Invoice 2041 to Trellis Foods", "Trellis Foods accounts payable", "2026-10-20T09:00:00.000Z");

    const items = (await queue()).groups[0]?.items ?? [];
    expect(items.map((item) => item.case.title)).toEqual(["Invoice 2041 to Trellis Foods", "Invoice 2042 to Harbourline Safety", "Invoice 2043 to Pennant Rail"]);
    expect(items.map((item) => item.case.waitingOn)).toEqual(["Trellis Foods accounts payable", "Harbourline Safety accounts payable", null]);
    expect(items.every((item) => item.case.blockers.length === 0)).toBe(true);
  });

  /** A question an agent asks on its task is owed by the person as much as a work item with an ask. */
  it("lists a pending question an agent asked, under the function its task works for", async () => {
    const channel = await makeFunction("Generated Genius AI", "generated-genius-ai");
    const agent = (await hireAgent(ctx, companyId, { name: "Watcher", title: "Watcher" })) as { id: string; name: string };
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const task = await ctx.services.tasks.create(
      companyId,
      { title: "Daily start", description: "", status: "in_progress", priority: 0, assignee: { kind: "agent", id: agent.id }, parentTaskId: null, projectId: null, dueDate: null, businessFunctionId: channel.id },
      actor,
    );
    const item = await ctx.services.pipelines.createCase(
      companyId,
      { title: "Read the pages", description: "", fields: {}, priority: 0, pipelineId: null, parentCaseId: null, labelIds: [], businessFunctionId: channel.id, deliverableTypeId: null, asks: null },
      actor,
    );
    await ctx.services.pipelines.linkTask(companyId, item.id, task.id, "work", null);
    await ctx.services.interactions.ask(companyId, agent.id, task.id, null, {
      kind: "questions",
      title: "The registry is empty. 5 answers start the pipeline.",
      payload: { questions: [{ id: "subject", prompt: "What is this channel about?", selectionMode: "single", required: true, options: [], allowOther: true }] },
    });

    const answer = await ctx.services.waiting.list(companyId);
    const group = answer.groups.find((g) => g.businessFunctionId === channel.id);
    expect(group?.items).toEqual([]);
    expect(group?.questions).toHaveLength(1);
    expect(group?.questions[0]).toMatchObject({
      kind: "questions",
      title: "The registry is empty. 5 answers start the pipeline.",
      taskId: task.id,
      taskIdentifier: task.identifier,
      taskTitle: "Daily start",
      agentId: agent.id,
      agentName: agent.name,
      // Task 3.9: a task names no case, so the question carries none.
      caseId: null,
    });
  });

  it("lists a task an agent stopped on, with the sentence it wrote", async () => {
    const channel = await makeFunction("Generated Genius AI", "generated-genius-ai");
    const agent = (await hireAgent(ctx, companyId, { name: "Watcher", title: "Watcher" })) as { id: string; name: string };
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const task = await ctx.services.tasks.create(
      companyId,
      { title: "Read the pages", description: "", status: "in_progress", priority: 0, assignee: { kind: "agent", id: agent.id }, parentTaskId: null, projectId: null, dueDate: null },
      actor,
    );
    const item = await ctx.services.pipelines.createCase(
      companyId,
      { title: "Read the pages", description: "", fields: {}, priority: 0, pipelineId: null, parentCaseId: null, labelIds: [], businessFunctionId: channel.id, deliverableTypeId: null, asks: null },
      actor,
    );
    await ctx.services.pipelines.linkTask(companyId, item.id, task.id, "work", null);
    await ctx.db.transaction((tx) => ctx.services.blockers.block(tx, { companyId, taskId: task.id, cause: "agent_blocked", params: { agent: agent.name, detail: "The task names no competitors." } }));

    const answer = await ctx.services.waiting.list(companyId);
    const group = answer.groups.find((g) => g.businessFunctionId === channel.id);
    expect(group?.questions[0]).toMatchObject({ kind: "blocked", title: "The task names no competitors.", taskIdentifier: task.identifier, agentId: agent.id, agentName: agent.name });
  });

  /** The battlecards run on 2026-10-31: the Writer asked to publish two cards, and the page said "Nothing waits on you". */
  it("lists an approval an agent asked for on a task, linked by the approval's id", async () => {
    const channel = await makeFunction("Generated Genius AI", "generated-genius-ai");
    const agent = (await hireAgent(ctx, companyId, { name: "Writer", title: "Writer" })) as { id: string; name: string };
    const actor = { kind: "user" as const, id: ctx.operator.id };
    const task = await ctx.services.tasks.create(
      companyId,
      { title: "Write the first card", description: "", status: "in_progress", priority: 0, assignee: { kind: "agent", id: agent.id }, parentTaskId: null, projectId: null, dueDate: null },
      actor,
    );
    const item = await ctx.services.pipelines.createCase(
      companyId,
      { title: "Write the first card", description: "", fields: {}, priority: 0, pipelineId: null, parentCaseId: null, labelIds: [], businessFunctionId: channel.id, deliverableTypeId: null, asks: null },
      actor,
    );
    await ctx.services.pipelines.linkTask(companyId, item.id, task.id, "work", null);
    const approval = await ctx.db.transaction((tx) => ctx.services.approvals.createWithin(tx, companyId, ApprovalCreate.parse({ title: "Publish Zep battlecard", taskIds: [task.id] }), { kind: "agent", id: agent.id }));

    const answer = await ctx.services.waiting.list(companyId);
    const group = answer.groups.find((g) => g.businessFunctionId === channel.id);
    expect(group?.questions).toEqual([expect.objectContaining({ id: approval.id, kind: "approval", title: "Publish Zep battlecard", taskIdentifier: task.identifier, agentId: agent.id, agentName: agent.name })]);
  });

  /** Task 2.5: the lead proposes a rule from the setup answers. Only the person makes it a rule, so it waits on them. */
  it("lists a proposed rule as its own kind, with its text and the agent's reason, until a person accepts or drops it", async () => {
    const channel = await makeFunction("Generated Genius AI", "generated-genius-ai");
    const agent = (await hireAgent(ctx, companyId, { name: "Analyst", title: "Analyst" })) as { id: string; name: string; apiKey: { token: string } };
    const propose = async (text: string) => {
      const res = await ctx.request("POST", "/api/v1/agents/me/rules", { businessFunctionId: channel.id, text, reason: "The person said it in their answer." }, asAgent(agent.apiKey.token));
      expect(res.status, await res.clone().text()).toBe(201);
      return (await res.json()) as { id: string };
    };
    const first = await propose("Never name a customer in a card.");
    const second = await propose("Send no card before 09:00.");

    const group = (await ctx.services.waiting.list(companyId)).groups.find((g) => g.businessFunctionId === channel.id);
    expect(group?.rules).toEqual([
      expect.objectContaining({ id: first.id, kind: "rule", text: "Never name a customer in a card.", reason: "The person said it in their answer.", agentId: agent.id, agentName: agent.name, teamSlug: "media-network" }),
      expect.objectContaining({ id: second.id, kind: "rule", text: "Send no card before 09:00." }),
    ]);

    expect((await ctx.request("POST", `${base()}/rules/${first.id}/accept`)).status).toBe(200);
    expect((await ctx.request("POST", `${base()}/rules/${second.id}/drop`)).status).toBe(200);
    expect(await queue()).toEqual({ groups: [] });
  });

  it("is empty for a company that owes nobody anything, and not found for a company that does not exist", async () => {
    await makeFunction("Generated Genius AI", "generated-genius-ai");
    expect(await queue()).toEqual({ groups: [] });
    expect((await ctx.request("GET", `/api/v1/companies/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50/waiting`)).status).toBe(404);
  });
});
