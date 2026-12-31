import { vi } from "vitest";
import { eq } from "drizzle-orm";
import { businessFunctions, toolCallEvents, toolCatalogEntries, toolInvocations, accessRequestDependents, accessRequests, connectorAppSnapshots, agentWakeupRequests, browserIdentities, browserSettings, newId, runs, tasks, taskInteractions, toolApplications, toolConnections, users } from "@hindsightai/db";
import { AccessRequestView, Mailbox, type AccessRequest, type BrowserIdentity, type ConnectorConnectResult } from "@hindsightai/shared";
import { recordBrowserSignIn } from "../../src/repos/request-threads";
import { sectionNamed } from "../runtime/prompt/base";
import { aGrantedCatalog, createBusinessFunction, createTeam, asAgent, boundAgent, createCompany, createTask, finishRun, hireAgent, startRun } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

/**
 * An agent that may ask the Boss to connect an account. `tools:request` is in no preset, so it is granted per
 * agent: asking the Boss for an account is a job somebody is given, not one every hire carries.
 */
async function anAgentWhoMayAsk(companyBody?: Record<string, unknown>) {
  const company = companyBody ? await createCompany(ctx, companyBody) : await createCompany(ctx);
  const agent = (await hireAgent(ctx, company.id, { role: "general", name: "Ada Vance" })) as { id: string; name: string; apiKey: { token: string } };
  const trust = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { extraClaims: ["tools:request"] });
  if (trust.status !== 200) throw new Error(`anAgentWhoMayAsk: trust patch answered ${trust.status}: ${await trust.text()}`);
  return { company, agent, token: agent.apiKey.token };
}

const STUDIO = { account: "YouTube Studio", purpose: "The analyst reads watch hours from Studio; without it the gate is unmeasured", origins: ["https://studio.youtube.com"] };

const ask = (token: string, body: unknown = STUDIO) => ctx.request("POST", "/api/v1/agents/me/access-requests", body, asAgent(token));
const mine = (token: string) => ctx.request("GET", "/api/v1/agents/me/access-requests", undefined, asAgent(token));
const view = (companyId: string) => ctx.request("GET", `/api/v1/companies/${companyId}/access-requests`);
const decide = (companyId: string, id: string, body: unknown) => ctx.request("POST", `/api/v1/companies/${companyId}/access-requests/${id}/decide`, body);

it("replaces the fromBlock fallback with a typed access request and can continue it after a reply", async () => {
  const { company, agent, token } = await anAgentWhoMayAsk();
  const task = await createTask(ctx, company.id, { title: "Measure Gopher retention", assignee: { kind: "agent", id: agent.id } });
  const run = await startRun(ctx, company.id, agent.id, task.id);
  const key = boundAgent(token, run.id);
  const blockPath = `/api/v1/agents/me/tasks/${task.id}/block`;
  const block = { reason: "I need access to the Gopher channel.", needsPerson: true };
  expect((await ctx.request("POST", blockPath, block, key)).status).toBe(200);
  const [original] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id));
  expect(original).toMatchObject({ status: "pending", payload: { fromBlock: true } });
  const draft = { subject: "Connect the Gopher channel", body: "I need Gopher's watch time in **Studio**.", deliveryKey: newId() };
  const body = { ...STUDIO, account: "Gopher", draft };
  const raised = await ctx.request("POST", "/api/v1/agents/me/access-requests", body, key);
  expect(raised.status).toBe(201);
  const request = await raised.json();
  expect(request.requestThreadId).toEqual(expect.any(String));
  expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id))).toMatchObject([{ status: "withdrawn" }]);
  expect((await ctx.request("POST", blockPath, block, key)).status).toBe(200);
  expect(await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task.id))).toHaveLength(1);

  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${request.requestThreadId}`;
  const thread = await (await ctx.request("GET", path)).json();
  expect(thread).toMatchObject({ sourceTaskId: task.id, source: { kind: "access_request", id: request.id },
    actions: expect.arrayContaining([{ key: "sign_in", label: "Sign in", capability: "tools:configure", mode: "source" }]) });
  expect((await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: thread.currentAttemptId, body: "Which channel?" })).status).toBe(200);
  expect((await (await view(company.id)).json()).items[0]).toMatchObject({ status: "pending", replyReceived: true, connectionId: null });
  const updated = await ctx.request("POST", "/api/v1/agents/me/access-requests", { ...body, draft: { ...draft, body: "Please choose Gopher.", threadId: request.requestThreadId, deliveryKey: newId() } }, key);
  expect(await updated.json()).toMatchObject({ id: request.id, requestThreadId: request.requestThreadId });
});

it("links concurrent asks for a target across tasks and keeps other accounts on the same site separate", async () => {
  const { company, agent, token } = await anAgentWhoMayAsk();
  const keys: ReturnType<typeof boundAgent>[] = [];
  for (const title of ["Plan", "Research"]) {
    const task = await createTask(ctx, company.id, { title, assignee: { kind: "agent", id: agent.id } });
    keys.push(boundAgent(token, (await startRun(ctx, company.id, agent.id, task.id)).id));
  }
  const send = (i: number, account: string, resourceId: string) => ctx.request("POST", "/api/v1/agents/me/access-requests", {
    ...STUDIO, account, target: { resourceId, name: account },
    draft: { subject: account, body: "Please connect the account.", deliveryKey: newId() },
  }, keys[i]);
  const results = await Promise.all([send(0, "Studio account", "acct-42"), send(1, "Studio login", "acct-42")]);
  expect(results.map(r => r.status).sort()).toEqual([201, 409]);
  const first = await results.find(r => r.status === 201)!.json();
  expect(await results.find(r => r.status === 409)!.json()).toMatchObject({
    error: { details: { accessRequestId: first.id, requestThreadId: first.requestThreadId } },
  });
  // Existing installations stored the display label as the key, including on targeted rows.
  await ctx.db.update(accessRequests).set({ account: first.account, shownAs: null }).where(eq(accessRequests.id, first.id));
  const legacy = await send(0, "Renamed account", "acct-42");
  expect(legacy.status).toBe(409);
  expect(await legacy.json()).toMatchObject({ error: { details: { accessRequestId: first.id } } });
  expect((await send(0, first.account, "acct-420")).status).toBe(201);
  const list = await (await view(company.id)).json();
  expect(list.items).toHaveLength(2);
  const inbox = await (await ctx.request("GET", `/api/v1/companies/${company.id}/mailbox/conversations`)).json();
  const visible = inbox.items.filter((entry: { id: string }) => list.items.some((ask: AccessRequest) => ask.requestThreadId === entry.id));
  expect(visible).toHaveLength(2);
});

it("links a repeated target within its declared connector kind when the provider is still unknown", async () => {
  const { company, agent, token } = await anAgentWhoMayAsk();
  const task = await createTask(ctx, company.id, { title: "Measure account performance", assignee: { kind: "agent", id: agent.id } });
  const credentials = boundAgent(token, (await startRun(ctx, company.id, agent.id, task.id)).id);
  const send = (name: string) => ctx.request("POST", "/api/v1/agents/me/access-requests", { account: name,
    purpose: "Read metrics", kind: "video-hosting", target: { resourceId: "channel-123", name },
    draft: { subject: name, body: "Please connect this channel.", deliveryKey: newId() } }, credentials);
  const first = await send("Company channel");
  expect(first.status).toBe(201);
  const ask = await first.json();
  const again = await send("Renamed channel");
  expect(again.status).toBe(409);
  expect(await again.json()).toMatchObject({ error: { details: { requestThreadId: ask.requestThreadId } } });
});

it("asks for a resource identifier before a second consumer publishes an ambiguous ask for the same reply", async () => {
  const { company, agent, token } = await anAgentWhoMayAsk();
  const messageId = newId();
  const tasksForReply: ReturnType<typeof boundAgent>[] = [];
  for (const title of ["Plan", "Feedback"]) {
    const task = await createTask(ctx, company.id, { title, assignee: { kind: "agent", id: agent.id } });
    const run = await startRun(ctx, company.id, agent.id, task.id);
    if (title === "Feedback") {
      await ctx.db.update(tasks).set({ noteSourceId: "inbox:" + messageId }).where(eq(tasks.id, task.id));
    } else {
      const wakeId = newId();
      await ctx.db.insert(agentWakeupRequests).values({ id: wakeId, companyId: company.id, taskId: task.id, agentId: agent.id,
        reason: "question_answered", idempotencyKey: newId(), payload: { requestThreadReplies: [{ messageId }] } });
      await ctx.db.update(runs).set({ wakeId }).where(eq(runs.id, run.id));
    }
    tasksForReply.push(boundAgent(token, run.id));
  }
  const results = await Promise.all(tasksForReply.map((key, i) => ctx.request("POST", "/api/v1/agents/me/access-requests", {
    account: i ? "Main publication account" : "Publication admin", purpose: "Read the publication.",
    draft: { subject: "Publication", body: "Which account?", deliveryKey: newId() },
  }, key)));
  expect(results.map(r => r.status).sort()).toEqual([201, 409]);
  const first = await results.find(r => r.status === 201)!.json();
  expect(await results.find(r => r.status === 409)!.json()).toMatchObject({
    error: { details: { accessRequestId: first.id, requestThreadId: first.requestThreadId } },
  });
  expect((await (await view(company.id)).json()).items).toHaveLength(1);
});

/** A connection of this company, inserted straight in: nothing here is about how a connection is made. */
async function aConnectionNamed(companyId: string, name: string, url: string): Promise<string> {
  const application = { id: newId(), companyId, key: `app-${name.toLowerCase().replace(/\W+/g, "-")}`, name, description: "", type: "rest_api", status: "active" as const };
  await ctx.db.insert(toolApplications).values(application);
  const connection = {
    id: newId(),
    companyId,
    applicationId: application.id,
    name,
    description: "",
    transport: "rest_api",
    authKind: "api_key" as const,
    credentialPolicy: "shared" as const,
    status: "active" as const,
    enabled: true,
    config: { url },
    credentialKeys: [],
    health: "unchecked" as const,
  };
  await ctx.db.insert(toolConnections).values(connection);
  return connection.id;
}

/**
 * Part 3, Task 3.6: the ask names the connect task it answers. The answer marks that task done.
 *
 * The task carries the connect request after Task 3.7. Until then the ask names the task.
 */
describe("deciding an ask that names a connect task", () => {
  const aConnectTask = async (companyId: string) =>
    (await (await ctx.request("POST", `/api/v1/companies/${companyId}/tasks`, { title: "Connect YouTube Studio" })).json()) as { id: string };
  const taskOf = async (companyId: string, taskId: string) =>
    (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${taskId}`)).json()) as { status: string; resolution: string | null; completedAt: string | null };

  it("marks the task done with the account as its resolution when the login is saved", async () => {
    const company = await createCompany(ctx);
    const task = await aConnectTask(company.id);
    const request = await ctx.services.accessRequests.raiseWithin(ctx.db, company.id, STUDIO, { kind: "user", id: ctx.operator.id }, { taskId: task.id });
    expect(request).toMatchObject({ status: "pending", taskId: task.id });
    expect(request).not.toHaveProperty("caseId");

    const connectionId = await aConnectionNamed(company.id, "YouTube Studio", "https://studio.youtube.com");
    const connected = await decide(company.id, request!.id, { status: "connected", connectionId });
    expect(connected.status).toBe(200);
    const after = await taskOf(company.id, task.id);
    expect(after).toMatchObject({ status: "done", resolution: "Connected YouTube Studio." });
    expect(after.completedAt).not.toBeNull();
  });

  it("marks the task done as skipped on a decline, and leaves a task closed by hand as it is", async () => {
    const company = await createCompany(ctx);
    const task = await aConnectTask(company.id);
    const request = await ctx.services.accessRequests.raiseWithin(ctx.db, company.id, STUDIO, { kind: "user", id: ctx.operator.id }, { taskId: task.id });
    expect((await decide(company.id, request!.id, { status: "declined" })).status).toBe(200);
    expect(await taskOf(company.id, task.id)).toMatchObject({ status: "done", resolution: "Skipped. YouTube Studio is not connected." });

    const closed = await aConnectTask(company.id);
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${closed.id}`, { status: "cancelled" })).status).toBe(200);
    const second = await ctx.services.accessRequests.raiseWithin(ctx.db, company.id, { ...STUDIO, account: "Studio again" }, { kind: "user", id: ctx.operator.id }, { taskId: closed.id });
    expect((await decide(company.id, second!.id, { status: "declined" })).status).toBe(200);
    expect(await taskOf(company.id, closed.id)).toMatchObject({ status: "cancelled", resolution: null });
  });
});

describe("an agent asks for an account", () => {
  it("reads a scoped label longer than 80 characters in Tools and Inbox without relaxing account input", async () => {
    const { company, agent, token } = await anAgentWhoMayAsk();
    const team = await createTeam(ctx, company.id, { name: "Research", slug: "research", agentIds: [agent.id] });
    const name = "B".repeat(26);
    const fn = await createBusinessFunction(ctx, company.id, {
      teamId: team.id, name, slug: "research",
      deliverableTypes: [{ key: "report", label: "Report", isDeliverable: true, fields: [] }],
    });
    // A second install has a distinct sign-in and appends its function name to the displayed account.
    await ctx.db.update(businessFunctions).set({ signsInApart: true }).where(eq(businessFunctions.id, fn.id));
    const task = await createTask(ctx, company.id, { title: "Read engagement", businessFunctionId: fn.id, assignee: { kind: "agent", id: agent.id } });
    const run = await startRun(ctx, company.id, agent.id, task.id);
    const account = "A".repeat(52);
    const label = account + " (" + name + ")";
    const send = (value: string) => ctx.request("POST", "/api/v1/agents/me/access-requests", { ...STUDIO, account: value }, boundAgent(token, run.id));
    expect((await send("A".repeat(81))).status).toBe(400);
    const created = await send(account);
    expect(created.status, await created.clone().text()).toBe(201);
    expect((await created.json()).account).toBe(label);
    const tools = await view(company.id);
    const inbox = await ctx.request("GET", "/api/v1/companies/" + company.id + "/mailbox");
    expect(AccessRequestView.parse(await tools.json()).items[0]?.account).toBe(label);
    expect(Mailbox.parse(await inbox.json()).rows.some(row => row.access?.account === label)).toBe(true);
  });

  it("names the account, why the work needs it and where it is signed into; it is pending, and it is in the operator's list", async () => {
    const { company, agent, token } = await anAgentWhoMayAsk();
    const res = await ask(token);
    expect(res.status).toBe(201);
    const request = (await res.json()) as AccessRequest;
    expect(request).toMatchObject({
      companyId: company.id,
      account: "YouTube Studio",
      purpose: STUDIO.purpose,
      origins: ["https://studio.youtube.com"],
      status: "pending",
      connectionId: null,
      decidedBy: null,
      decidedAt: null,
      requestedBy: { kind: "agent", id: agent.id },
    });
    // Nothing resembling a credential anywhere in the shape, in either direction.
    expect(Object.keys(request)).not.toContain("value");

    const list = (await (await view(company.id)).json()) as AccessRequestView;
    expect(list.items.map((row) => row.id)).toEqual([request.id]);

    // And the asker can read back what is still outstanding without asking the Boss again.
    const outstanding = (await (await mine(token)).json()) as { items: AccessRequest[] };
    expect(outstanding.items.map((row) => row.id)).toEqual([request.id]);
  });

  it("keeps different services that share a sign-in provider separate", async () => {
    const { token } = await anAgentWhoMayAsk();
    for (const site of ["https://mail.example", "https://docs.example"]) {
      const result = await ask(token, { account: "Company workspace", purpose: "Read the reports",
        origins: [site, "https://accounts.example/signin"] });
      expect(result.status).toBe(201);
    }
  });

  it("keeps identically named accounts on different services separate", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    for (const identity of ["slack", "discord"]) {
      const result = await ask(token, { account: "Company workspace", identity, purpose: "Post updates", origins: [] });
      expect(result.status).toBe(201);
    }
    expect(((await (await view(company.id)).json()) as AccessRequestView).items).toHaveLength(2);
  });

  it("refuses a second pending ask for the same account, naming it: asking twice is the same question twice", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    expect((await ask(token)).status).toBe(201);
    const second = await ask(token);
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ error: { message: expect.stringContaining("YouTube Studio") } });
    expect(((await (await view(company.id)).json()) as AccessRequestView).items).toHaveLength(1);
  });

  it("refuses an ask for a sign-in site that a pending request already asks for, and gives the request and its task", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const task = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tasks`, { title: "Connect Google" })).json()) as { id: string; identifier: string };
    const first = await ctx.services.accessRequests.raiseWithin(ctx.db, company.id, { account: "Google", purpose: "The team publishes with it.", origins: ["https://accounts.google.com"] }, { kind: "user", id: ctx.operator.id }, { taskId: task.id });
    const second = await ask(token, { account: "YouTube (the Google sign-in of the channel)", purpose: "The Publisher uploads with it.", origins: ["https://ACCOUNTS.google.com/signin/v2?hl=en"] });
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({
      error: {
        message: `The request "Google" already asks the boss to sign in at https://accounts.google.com. That request is on the task ${task.identifier}, "Connect Google". Use that request for the same account. For a different account, supply its target resource ID.`,
        details: { accessRequestId: first!.id, taskId: task.id },
      },
    });
    expect(((await (await view(company.id)).json()) as AccessRequestView).items.map((row) => row.id)).toEqual([first!.id]);
  });

  it("refuses the second ask for a sign-in site when the first request is on no task", async () => {
    const { token } = await anAgentWhoMayAsk();
    expect((await ask(token)).status).toBe(201);
    const second = await ask(token, { ...STUDIO, account: "The channel" });
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({
      error: { message: 'The request "YouTube Studio" already asks the boss to sign in at https://studio.youtube.com. Use that request for the same account. For a different account, supply its target resource ID.' },
    });
  });

  it("takes an ask for another sign-in site, and an ask with no sign-in site under another name", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    expect((await ask(token)).status).toBe(201);
    expect((await ask(token, { account: "Google", purpose: STUDIO.purpose, origins: ["https://accounts.google.com"] })).status).toBe(201);
    expect((await ask(token, { account: "Ahrefs", purpose: STUDIO.purpose, origins: [] })).status).toBe(201);
    expect((await ask(token, { account: "Ahrefs", purpose: STUDIO.purpose, origins: [] })).status).toBe(409);
    expect(((await (await view(company.id)).json()) as AccessRequestView).items).toHaveLength(3);
  });

  it("is gated on the claim that puts a question in the operator's inbox, which an ordinary hire does not carry", async () => {
    const company = await createCompany(ctx);
    const hire = (await hireAgent(ctx, company.id, { role: "general" })) as { apiKey: { token: string } };
    expect((await ask(hire.apiKey.token)).status).toBe(403);
  });

  it("refuses an origin that is not a url, before any row is written", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    expect((await ask(token, { ...STUDIO, origins: ["studio.youtube.com"] })).status).toBe(400);
    expect(((await (await view(company.id)).json()) as AccessRequestView).items).toHaveLength(0);
  });
});

describe("the operator answers", () => {
  it("connecting records the connection that answered it, and leaves the ask on the list", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    const connectionId = await aConnectionNamed(company.id, "YouTube (channel)", "https://www.googleapis.com/youtube/v3");

    const res = await decide(company.id, request.id, { status: "connected", connectionId });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "connected", connectionId, decidedBy: { kind: "user", id: ctx.operator.id } });

    // A decided ask stays on the list, which is the record of what was asked and what was answered.
    expect(((await (await view(company.id)).json()) as AccessRequestView).items).toHaveLength(1);
  });

  it("declining takes a reason and records the refusal", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    const res = await decide(company.id, request.id, { status: "declined", note: "We will not connect the channel account; read the public API instead." });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "declined", connectionId: null });
    expect(((await (await view(company.id)).json()) as AccessRequestView).items[0]).toMatchObject({ status: "declined" });
  });

  it("refuses a connected decision that names no connection, and one that names another company's", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    expect((await decide(company.id, request.id, { status: "connected" })).status).toBe(400);
    const elsewhere = await createCompany(ctx, { name: "Other", slug: "other-co" });
    const theirs = await aConnectionNamed(elsewhere.id, "Theirs", "https://example.com");
    expect((await decide(company.id, request.id, { status: "connected", connectionId: theirs })).status).toBe(404);
    // Nothing moved: a refused decision leaves the ask exactly where it was.
    expect(((await (await view(company.id)).json()) as AccessRequestView).items[0]).toMatchObject({ status: "pending", connectionId: null });
  });

  it("refuses a second decision on an ask that is already answered", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    expect((await decide(company.id, request.id, { status: "declined" })).status).toBe(200);
    const again = await decide(company.id, request.id, { status: "declined" });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: { details: { status: "declined" } } });
  });

  it("is 404 for an ask of another company", async () => {
    const { token } = await anAgentWhoMayAsk();
    const request = (await (await ask(token)).json()) as AccessRequest;
    const elsewhere = await createCompany(ctx, { name: "Other", slug: "other-co" });
    expect((await decide(elsewhere.id, request.id, { status: "declined" })).status).toBe(404);
  });
});

/**
 * Web search is a tool that the boss sets on the Tools page. No account answers an ask for it, so the agent's door
 * refuses the ask and says where the setting is.
 */
describe("an ask to read the web", () => {
  const WEB = {
    account: "Web page reading: RNLI, RLSS and British Canoeing",
    purpose: "The team reads the public safety pages for cold water shock times. My web search and page fetch tools are not approved, so no agent can open a source page.",
    origins: ["https://rnli.org/safety/float-to-live"],
  };

  it("is refused with a sentence that says web search is a tool on the Tools page, and writes no ask", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const res = await ask(token, WEB);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain("Web search and web fetch are tools, and the boss sets them on the Tools page.");
    expect(((await (await view(company.id)).json()) as AccessRequestView).items).toEqual([]);
  });

  it("leaves the two answers of an account ask as they are: the sign-in page, and the list of connectors for an ask with no page", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    await ask(token, STUDIO);
    await ask(token, { account: "Stripe", purpose: "The finance agent reads last month's revenue.", origins: [] });
    const inbox = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).json()) as { decisions: { kind: string; actions: string[]; request?: { account: string } }[] };
    const rows = inbox.decisions.filter((d) => d.kind === "access_request");
    expect(rows.find((d) => d.request?.account === "YouTube Studio")?.actions).toEqual(["sign_in", "decline"]);
    expect(rows.find((d) => d.request?.account === "Stripe")?.actions).toEqual(["connect", "decline"]);
  });
});

describe("the browser door beside the list", () => {
  it("is the company's browser connection when it has one", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    await ask(token);
    await aConnectionNamed(company.id, "Notion (team)", "https://mcp.example.com");
    const browser = await aConnectionNamed(company.id, "Browser Use", "https://api.browser-use.com/api/v4");
    expect(((await (await view(company.id)).json()) as AccessRequestView).browserConnectionId).toBe(browser);
  });

  it("is the self-hosted browser's connection too, by the same predicate the browser service uses", async () => {
    const { company } = await anAgentWhoMayAsk();
    const browser = await aConnectionNamed(company.id, "Flywheel Browser", "flywheel://browser");
    expect(((await (await view(company.id)).json()) as AccessRequestView).browserConnectionId).toBe(browser);
  });

  it("is null when the company has no browser connection at all", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    await ask(token);
    await aConnectionNamed(company.id, "Notion (team)", "https://mcp.example.com");
    expect(((await (await view(company.id)).json()) as AccessRequestView).browserConnectionId).toBeNull();
  });
});

/** Task 27: an ask names a tool or a kind, and the person sees every way to connect it. */
describe("an ask that names a tool or a kind", () => {
  const firstRequest = async (companyId: string): Promise<AccessRequest> => ((await (await view(companyId)).json()) as AccessRequestView).items[0]!;

  /** A saved login on the company's browser connection, inserted straight in. */
  async function aSavedLogin(companyId: string, name: string, origins: string[]): Promise<{ connectionId: string; identityId: string }> {
    const connectionId = await aConnectionNamed(companyId, "Browser Use", "https://api.browser-use.com/api/v4");
    const identityId = newId();
    await ctx.db.insert(browserIdentities).values({ id: identityId, companyId, connectionId, name, origins, checkUrl: `${origins[0]}/`, device: { userAgent: "test", width: 1280, height: 800, timezone: "UTC", locale: "en-US" } });
    return { connectionId, identityId };
  }

  it("lists the ways to connect the tool the agent named", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    expect((await ask(token, { account: "Google Analytics", purpose: "Read the visits.", identity: "googleanalytics" })).status).toBe(201);
    const request = await firstRequest(company.id);
    expect(request.ways).toMatchObject({ identity: "googleanalytics", ways: [{ kind: "aggregator", provider: "composio" }, { kind: "browser" }] });
  });

  it("lists the tools of the kind the agent named", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    expect((await ask(token, { account: "web analytics", purpose: "Read the visits.", kind: "web-analytics" })).status).toBe(201);
    expect(((await firstRequest(company.id)).ways as { kind: string }).kind).toBe("web-analytics");
  });

  it("works as today without an identity or a kind", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    await ask(token, STUDIO);
    expect(await firstRequest(company.id)).toMatchObject({ identity: null, kind: null, ways: null, sameLogin: null });
  });

  it("keeps the ways off the agent's own read", async () => {
    const { token } = await anAgentWhoMayAsk();
    await ask(token, { account: "Google Analytics", purpose: "Read the visits.", identity: "googleanalytics" });
    const [request] = ((await (await mine(token)).json()) as { items: AccessRequest[] }).items;
    expect(request).toMatchObject({ identity: "googleanalytics", ways: null, sameLogin: null });
  });

  it("asks once whether a saved login of the same account covers the new site, and adds it on yes", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const { connectionId, identityId } = await aSavedLogin(company.id, "Google", ["https://accounts.google.com"]);
    await ask(token, { account: "Google Calendar", purpose: "Book the interview.", origins: ["https://calendar.google.com"] });
    const request = await firstRequest(company.id);
    expect(request.sameLogin).toEqual({ identityId, name: "Google" });
    const used = await ctx.request("POST", `/api/v1/companies/${company.id}/access-requests/${request.id}/use-saved-login`, { identityId });
    expect(used.status).toBe(200);
    expect(await used.json()).toMatchObject({ status: "connected", connectionId });
    const [saved] = await ctx.db.select().from(browserIdentities).where(eq(browserIdentities.id, identityId));
    expect(saved?.origins).toEqual(expect.arrayContaining(["https://accounts.google.com", "https://calendar.google.com"]));
  });

  const useSavedLogin = (companyId: string, requestId: string, identityId: string) => ctx.request("POST", `/api/v1/companies/${companyId}/access-requests/${requestId}/use-saved-login`, { identityId });
  const originsOf = async (identityId: string) => (await ctx.db.select().from(browserIdentities).where(eq(browserIdentities.id, identityId)))[0]?.origins;

  it("adds only the asked sites of the saved login's account, each once", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const { identityId } = await aSavedLogin(company.id, "Google", ["https://accounts.google.com"]);
    await ask(token, {
      account: "Google Calendar",
      purpose: "Book the interview.",
      origins: ["https://calendar.google.com", "https://calendar.google.com/r/week", "https://accounts.google.com/signin", "https://app.hubspot.com"],
    });
    const request = await firstRequest(company.id);
    expect((await useSavedLogin(company.id, request.id, identityId)).status).toBe(200);
    expect(await originsOf(identityId)).toEqual(["https://accounts.google.com", "https://calendar.google.com"]);
  });

  it("adds no site that is not http or https", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const { identityId } = await aSavedLogin(company.id, "Google", ["https://accounts.google.com"]);
    await ask(token, { account: "Google Calendar", purpose: "Book the interview.", origins: ["https://calendar.google.com", "ftp://drive.google.com"] });
    const request = await firstRequest(company.id);
    expect((await useSavedLogin(company.id, request.id, identityId)).status).toBe(200);
    expect(await originsOf(identityId)).toEqual(["https://accounts.google.com", "https://calendar.google.com"]);
  });

  it("refuses when the saved login would hold more than 12 sites, and changes nothing", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    const held = Array.from({ length: 11 }, (_, i) => `https://s${i}.google.com`);
    const { identityId } = await aSavedLogin(company.id, "Google", held);
    await ask(token, { account: "Google Calendar", purpose: "Book the interview.", origins: ["https://calendar.google.com", "https://drive.google.com"] });
    const request = await firstRequest(company.id);
    const refused = await useSavedLogin(company.id, request.id, identityId);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { message: expect.stringContaining("12 sites") } });
    expect(await originsOf(identityId)).toEqual(held);
    expect((await firstRequest(company.id)).status).toBe("pending");
  });

  it("refuses a saved login that the question did not name", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    await aSavedLogin(company.id, "Google", ["https://accounts.google.com"]);
    await ask(token, { account: "Google Calendar", purpose: "Book the interview.", origins: ["https://calendar.google.com"] });
    const request = await firstRequest(company.id);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/access-requests/${request.id}/use-saved-login`, { identityId: newId() })).status).toBe(400);
  });

  it("offers no saved login of another account", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    await aSavedLogin(company.id, "HubSpot", ["https://app.hubspot.com"]);
    await ask(token, { account: "Google Calendar", purpose: "Book the interview.", origins: ["https://calendar.google.com"] });
    expect((await firstRequest(company.id)).sameLogin).toBeNull();
  });
});

/**
 * 2026-11-30: the lead asked for YouTube with the tool youtube and the site studio.youtube.com. The person signed in
 * at accounts.google.com, the sign-in page of YouTube. The Connectors page said YouTube was connected through the
 * browser, and the request stayed in Waiting on you.
 */
describe("a saved login that holds answers a request", () => {
  const ACCOUNT = "YouTube sign-in that manages the channel @generatedgeniusai";
  const YOUTUBE = { account: ACCOUNT, purpose: "The Publisher uploads the videos.", origins: ["https://studio.youtube.com"], identity: "youtube" };
  const SIGNED_IN_AT = new Date("2026-11-30T19:13:10.000Z");

  /** The Google login of the browser connection, inserted straight in. It holds a session unless the test says no. */
  async function aGoogleLogin(companyId: string, state: Partial<typeof browserIdentities.$inferInsert> = {}): Promise<{ connectionId: string; identityId: string }> {
    const connectionId = await aConnectionNamed(companyId, "Browser", "https://api.browser-use.com/api/v4");
    const identityId = newId();
    await ctx.db.insert(browserIdentities).values({
      id: identityId,
      companyId,
      connectionId,
      name: "Google",
      origins: ["https://accounts.google.com"],
      checkUrl: "https://accounts.google.com/",
      device: { userAgent: "test", width: 1280, height: 800, timezone: "UTC", locale: "en-US" },
      hasState: true,
      status: "signed_in",
      statusDetail: "The boss said that they signed in",
      lastSavedAt: SIGNED_IN_AT,
      lastCheckedAt: SIGNED_IN_AT,
      ...state,
    });
    return { connectionId, identityId };
  }
  /** A request that waits, inserted straight in, as a release before this one left it. */
  async function aWaitingRequest(companyId: string, agentId: string, row: Partial<typeof accessRequests.$inferInsert> = {}): Promise<string> {
    const id = newId();
    await ctx.db.insert(accessRequests).values({ id, companyId, account: ACCOUNT, purpose: YOUTUBE.purpose, origins: YOUTUBE.origins, identity: "youtube", requestedByKind: "agent", requestedById: agentId, status: "pending", ...row });
    return id;
  }
  const rowOf = async (id: string) => (await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, id)))[0]!;
  const waitingText = async (companyId: string) => (await ctx.request("GET", `/api/v1/companies/${companyId}/waiting`)).text();

  it("leaves the request when the person reads Waiting on you, the inbox and the Connectors page, and when the agent reads its list", async () => {
    const { company, agent, token } = await anAgentWhoMayAsk();
    const { identityId } = await aGoogleLogin(company.id);
    const id = await aWaitingRequest(company.id, agent.id, { identityId });
    const before = await rowOf(id);

    expect(await waitingText(company.id)).toContain(ACCOUNT);
    expect(await (await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`)).text()).toContain(ACCOUNT);
    expect(((await (await view(company.id)).json()) as AccessRequestView).items.find((item) => item.id === id)).toMatchObject({ status: "pending" });
    expect(((await (await mine(token)).json()) as { items: AccessRequest[] }).items.find((item) => item.id === id)).toMatchObject({ status: "pending" });
    expect(await rowOf(id)).toEqual(before);
    expect(await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id))).toEqual([]);
  });

  it("a sign-in that the person finishes answers by each of three matches: the saved login of the request, a site of the request, the sign-in page of the tool", async () => {
    const { company, agent } = await anAgentWhoMayAsk();
    const { connectionId, identityId } = await aGoogleLogin(company.id);
    const byLogin = await aWaitingRequest(company.id, agent.id, { account: "By login", identity: null, origins: ["https://studio.youtube.com"], identityId });
    const bySite = await aWaitingRequest(company.id, agent.id, { account: "By site", identity: null, origins: ["https://accounts.google.com/signin"] });
    const byTool = await aWaitingRequest(company.id, agent.id, { account: "By tool", identity: "youtube", origins: [] });
    const other = await aWaitingRequest(company.id, agent.id, { account: "Other site", identity: "slack", origins: ["https://app.slack.com"] });
    await waitingText(company.id);
    for (const id of [byLogin, bySite, byTool, other]) expect(await rowOf(id)).toMatchObject({ status: "pending" });
    await ctx.services.accessRequests.noteSignedIn(company.id, { id: identityId, connectionId, origins: ["https://accounts.google.com"] }, { kind: "user", id: ctx.operator.id });
    for (const id of [byLogin, bySite, byTool]) expect(await rowOf(id)).toMatchObject({ status: "connected", connectionId });
    expect(await rowOf(other)).toMatchObject({ status: "pending" });
  });

  it("leaves a request for a kind of tool to the person, who picks the tool", async () => {
    const { company, agent } = await anAgentWhoMayAsk();
    const { connectionId, identityId } = await aGoogleLogin(company.id);
    const id = await aWaitingRequest(company.id, agent.id, { account: "A video host", identity: null, kind: "video-hosting", origins: [] });
    await ctx.services.accessRequests.noteSignedIn(company.id, { id: identityId, connectionId, origins: ["https://accounts.google.com"] }, { kind: "user", id: ctx.operator.id });
    expect(await waitingText(company.id)).toContain("A video host");
    expect(await rowOf(id)).toMatchObject({ status: "pending" });
  });

  it("takes request_access when the saved login needs a sign-in, and when it holds no session yet", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    await aGoogleLogin(company.id, { status: "needs_sign_in" });
    expect((await ask(token, YOUTUBE)).status).toBe(201);

    const next = await anAgentWhoMayAsk({ name: "Second", slug: "second" });
    await aGoogleLogin(next.company.id, { hasState: false, status: "unknown" });
    expect((await ask(next.token, YOUTUBE)).status).toBe(201);
  });

  it("refuses request_access for a tool that a saved login already signs in, and says what the agent does next", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    await aGoogleLogin(company.id);
    const refused = await ask(token, YOUTUBE);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toBe(
      `${ACCOUNT} is already connected. The saved login "Google" on the connection "Browser" signs in at https://accounts.google.com. The last sign-in was saved at 2026-11-30T19:13:10.000Z. Open the browser with that saved login and look at which account the page shows. One sign-in can reach more than one account, channel or workspace, so switch on the site to the one the work needs when the site lets you. If the sign-in reaches what the work needs, do the work. If it cannot reach it, call request_access again and give seenInBrowser: which page you opened and what the page showed. That request goes to the boss.`,
    );
    expect(await ctx.db.select().from(accessRequests).where(eq(accessRequests.companyId, company.id))).toHaveLength(0);
  });

  it("refuses request_access for a site that a saved login already signs in, and takes one for another site", async () => {
    const { company, token } = await anAgentWhoMayAsk();
    await aGoogleLogin(company.id);
    const refused = await ask(token, { account: "Google", purpose: "Read the mail.", origins: ["https://accounts.google.com/signin"] });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toContain("Google is already connected.");
    // No saved login answers Slack, so the ask is a first ask. What the agent says it saw is kept as the agent gave it.
    const slack = await ask(token, { account: "Slack", purpose: "Post the report.", origins: ["https://app.slack.com"], identity: "slack", seenInBrowser: "The page showed a sign-in form." });
    expect(slack.status).toBe(201);
    expect(((await slack.json()) as AccessRequest).seenInBrowser).toBe("The page showed a sign-in form.");
  });

  it("leaves a request that waits, and refuses the next one, when the agent asks again for the same account", async () => {
    const { company, agent, token } = await anAgentWhoMayAsk();
    await aGoogleLogin(company.id);
    const id = await aWaitingRequest(company.id, agent.id);
    const refused = await ask(token, YOUTUBE);
    expect(refused.status).toBe(409);
    expect(await rowOf(id)).toMatchObject({ status: "pending" });
  });

  it("counts no saved login on a connection that is off: a finished sign-in closes nothing, request_access takes the ask, and the tool does not read connected", async () => {
    const { company, agent, token } = await anAgentWhoMayAsk();
    const { connectionId, identityId } = await aGoogleLogin(company.id);
    const signedIn = () => ctx.services.accessRequests.noteSignedIn(company.id, { id: identityId, connectionId, origins: ["https://accounts.google.com"] }, { kind: "user", id: ctx.operator.id });
    await ctx.db.update(toolConnections).set({ enabled: false }).where(eq(toolConnections.id, connectionId));
    const id = await aWaitingRequest(company.id, agent.id, { account: "YouTube of last week", origins: [], identity: null, identityId });

    await signedIn();
    expect(await rowOf(id)).toMatchObject({ status: "pending", connectionId: null });
    expect((await ask(token, YOUTUBE)).status).toBe(201);
    expect((await ctx.services.waysToConnect.waysFor(company.id, "youtube")).ways.filter((way) => way.kind === "connected")).toEqual([]);

    await ctx.db.update(toolConnections).set({ enabled: true }).where(eq(toolConnections.id, connectionId));
    expect((await ctx.services.waysToConnect.waysFor(company.id, "youtube")).ways).toContainEqual({ kind: "connected", through: "browser", connectionId });
    await signedIn();
    expect(await rowOf(id)).toMatchObject({ status: "connected", connectionId });
  });
});

/**
 * 2026-11-30: a lead asked for YouTube from its task and waited. A saved login answered the request, and nothing woke
 * the lead or told it. The tool said "You are told when it is done."
 */
describe("the agent that asked is told the answer", () => {
  const SLACK = { account: "Slack", purpose: "The writer posts the report.", origins: ["https://app.slack.com"], identity: "slack" };

  /** The agent asks from a run on its task, and the run ends. */
  async function asked(body: unknown = SLACK) {
    const { company, agent, token } = await anAgentWhoMayAsk();
    const task = (await createTask(ctx, company.id, { title: "Post the report", assignee: { kind: "agent", id: agent.id }, status: "in_progress" })) as { id: string };
    const run = await startRun(ctx, company.id, agent.id, task.id);
    const res = await ctx.request("POST", "/api/v1/agents/me/access-requests", body, boundAgent(token, run.id));
    expect(res.status, await res.clone().text()).toBe(201);
    await finishRun(ctx, run.id);
    await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id));
    return { company, agent, task, run, request: (await res.json()) as AccessRequest };
  }
  const wakesOf = async (agentId: string) => (await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agentId))).map((wake) => [wake.reason, wake.status, wake.taskId, wake.payload]);
  /** The next run of the task, and the two sections of its prompt that give the answer. */
  async function nextPrompt(taskId: string) {
    expect(await ctx.runtime.tick()).toMatchObject({ admitted: 1, dropped: 0 });
    await ctx.runtime.drain();
    const prompt = ctx.fakeAdapter.calls.find((call) => call.env.FLYWHEEL_TASK_ID === taskId)!.prompt;
    return { why: sectionNamed(prompt, "## Why you run"), answered: sectionNamed(prompt, "## What the boss answered") };
  }
  async function aSlackLogin(companyId: string): Promise<{ connectionId: string; identityId: string }> {
    const connectionId = await aConnectionNamed(companyId, "Browser", "https://api.browser-use.com/api/v4");
    const identityId = newId();
    await ctx.db.insert(browserIdentities).values({
      id: identityId,
      companyId,
      connectionId,
      name: "Slack of the team",
      origins: ["https://app.slack.com"],
      checkUrl: "https://app.slack.com/",
      device: { userAgent: "test", width: 1280, height: 800, timezone: "UTC", locale: "en-US" },
      hasState: true,
      status: "signed_in",
      lastSavedAt: new Date("2026-11-30T19:13:10.000Z"),
    });
    return { connectionId, identityId };
  }

  it("keeps the run that asked on the request", async () => {
    const { run, request } = await asked();
    expect((await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, request.id)))[0]).toMatchObject({ sourceRunId: run.id, taskId: null });
  });

  it("a connection of the boss wakes the agent once on the task of the run that asked, and the run reads which connection", async () => {
    const { company, agent, task, request } = await asked();
    const connectionId = await aConnectionNamed(company.id, "Composio of the team", "https://example.test/composio");
    expect((await decide(company.id, request.id, { status: "connected", connectionId })).status).toBe(200);
    expect(await wakesOf(agent.id)).toEqual([["question_answered", "pending", task.id, { accessRequestId: request.id }]]);
    const { why, answered } = await nextPrompt(task.id);
    expect(why.split("\n")[1]).toBe("A request of yours for an account has an answer.");
    expect(answered).toContain(`### The account "Slack": connected by "${ctx.operator.displayName}" (`);
    expect(answered).toContain('You asked the boss for the account "Slack".\nThe account is connected through the connection "Composio of the team".');
  });

  it("a no of the boss wakes the agent on that task, and the run reads the no", async () => {
    const { company, agent, task, request } = await asked();
    expect((await decide(company.id, request.id, { status: "declined" })).status).toBe(200);
    expect(await wakesOf(agent.id)).toEqual([["question_answered", "pending", task.id, { accessRequestId: request.id }]]);
    const { answered } = await nextPrompt(task.id);
    expect(answered).toContain(`### The account "Slack": declined by "${ctx.operator.displayName}" (`);
    expect(answered).toContain('You asked the boss for the account "Slack".\nThe boss said no. The account is not connected.');
  });

  it("a read of a page closes no request that a saved login answers, and wakes nobody", async () => {
    const { company, agent, request } = await asked();
    await aSlackLogin(company.id);
    await ctx.request("GET", `/api/v1/companies/${company.id}/waiting`);
    await ctx.request("GET", `/api/v1/companies/${company.id}/inbox`);
    await view(company.id);
    expect((await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, request.id)))[0]).toMatchObject({ status: "pending", connectionId: null });
    expect(await wakesOf(agent.id)).toEqual([]);
  });

  it("a sign-in that the boss finishes wakes the agent, and the run reads the saved login", async () => {
    const { company, agent, task, request } = await asked();
    const login = await aSlackLogin(company.id);
    await ctx.services.accessRequests.noteSignedIn(company.id, { id: login.identityId, connectionId: login.connectionId, origins: ["https://app.slack.com"] }, { kind: "user", id: ctx.operator.id });
    expect(await wakesOf(agent.id)).toEqual([["question_answered", "pending", task.id, { accessRequestId: request.id }]]);
    const { answered } = await nextPrompt(task.id);
    expect(answered).toContain('The account is connected through the browser. The saved login "Slack of the team" on the connection "Browser" signs in at https://app.slack.com.\nOpen the browser with that saved login. Check that the page shows the account that the work needs before you rely on it. If the sign-in cannot reach it, call request_access again and give seenInBrowser: which page you opened and what the page showed.');
    expect(answered).not.toContain("When you asked, you said what the browser showed");
  });

  it("wakes nobody when the task of the run that asked is closed", async () => {
    const { company, agent, task, request } = await asked();
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/tasks/${task.id}`, { status: "done" })).status).toBe(200);
    await ctx.db.delete(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id));
    expect((await decide(company.id, request.id, { status: "declined" })).status).toBe(200);
    expect(await wakesOf(agent.id)).toEqual([]);
  });

  it("wakes nobody for a request that no run made", async () => {
    const { company, agent, token } = await anAgentWhoMayAsk();
    const request = (await (await ask(token, SLACK)).json()) as AccessRequest;
    expect((await decide(company.id, request.id, { status: "declined" })).status).toBe(200);
    expect(await wakesOf(agent.id)).toEqual([]);
  });
});

it("keeps a targeted access request pending until its owner verifies the requested resource", async () => {
  const { company, agent, token } = await anAgentWhoMayAsk();
  const task = await createTask(ctx, company.id, { title: "Publish to Gopher", assignee: { kind: "agent", id: agent.id } });
  const run = await startRun(ctx, company.id, agent.id, task.id);
  const credentials = boundAgent(token, run.id);
  const target = { resourceId: "@gopher8556", name: "Gopher" };
  const request = await (await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    ...STUDIO, target,
    draft: { subject: "Connect Gopher", body: "Please sign in to Gopher.", deliveryKey: newId() },
  }, credentials)).json();
  expect(request).toMatchObject({ target, status: "pending", connectionId: null });
  const thread = await (await ctx.request("GET", `/api/v1/companies/${company.id}/mailbox/conversations/${request.requestThreadId}`)).json();
  const connectionId = await aConnectionNamed(company.id, "Unrelated connection", "https://example.org");
  expect((await decide(company.id, request.id, { status: "connected", connectionId, expectedAttemptId: thread.currentAttemptId })).status).toBe(409);
  expect((await ctx.request("POST", `/api/v1/agents/me/access-requests/${request.id}/verify`, {
    handoffId: newId(), status: "verified", observed: target.resourceId, evidence: "The channel appears in Studio.",
  }, credentials)).status).toBe(409);
});

async function targetedAsk(options: Record<string, unknown> = {}, operation?: string) {
  const { company, agent, token } = await anAgentWhoMayAsk();
  const task = await createTask(ctx, company.id, {
    title: "Publish to Gopher", assignee: { kind: "agent", id: agent.id }, status: "in_progress",
  });
  const run = await startRun(ctx, company.id, agent.id, task.id);
  const permissions = boundAgent(token, run.id);
  const target = { resourceId: "@gopher8556", name: "Gopher", ...(operation && { operation }) };
  const response = await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    ...STUDIO, target, ...options,
    draft: { subject: "Connect Gopher", body: "Please sign in to Gopher.", deliveryKey: newId() },
  }, permissions);
  expect(response.status).toBe(201);
  const request = await response.json() as AccessRequest;
  const threadPath = `/api/v1/companies/${company.id}/mailbox/conversations/${request.requestThreadId}`;
  const thread = () => ctx.request("GET", threadPath).then((result) => result.json());
  const accessPath = `/api/v1/companies/${company.id}/access-requests/${request.id}`;
  const result = () => ctx.db.select().from(accessRequests).where(eq(accessRequests.id, request.id)).then((rows) => rows[0]!);
  const verify = (handoffId: string, status: "verified" | "mismatch", observed: string, observationRef?: string) =>
    ctx.request("POST", `/api/v1/agents/me/access-requests/${request.id}/verify`, { handoffId, status, observed, operation, observationRef, evidence: `Studio showed ${observed}.` }, permissions);
  return { company, agent, task, run, target, request, thread, accessPath, result, verify };
}

it("hands a direct account to this request's verifier without synthesizing speech or claiming voice access", async () => {
  const { company, request, thread, result } = await targetedAsk({
    account: "ElevenLabs", identity: "elevenlabs", origins: [],
    target: { resourceId: "sample-voice", name: "Requested voice", operation: "narrate" },
  });
  const { currentAttemptId } = await thread();
  const available = await (await view(company.id)).json();
  expect(available.items[0].ways.ways).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "direct", methodKey: "api_key" })]));
  const fetchAccount = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    expect(String(url)).toBe("https://api.elevenlabs.io/v1/user");
    expect(init?.method ?? "GET").toBe("GET");
    return Response.json({ user_id: "studio" });
  });
  try {
    const path = `/api/v1/companies/${company.id}/connectors/elevenlabs/connect`;
    const connect = (attempt: string) => ctx.request("POST", path, { method: "api_key", values: { apiKey: "dummy" },
      accessRequest: { requestId: request.id, expectedAttemptId: attempt } });
    const stale = await connect(newId());
    expect(stale.status, await stale.clone().text()).toBe(409);
    expect(await result()).toMatchObject({ status: "pending", handoff: null });
    expect(await (await connect(currentAttemptId)).json()).toMatchObject({ status: "connected", accessHandoffMatched: true });
    expect(await result()).toMatchObject({ status: "pending", lastCheck: null, handoff: { ready: true, attemptId: currentAttemptId, registeredService: "elevenlabs" } });
  } finally { fetchAccount.mockRestore(); }
});

it("lets the owner withdraw the current check and refuses its late verification", async () => {
  const { company, request, agent, thread, result, target, verify } = await targetedAsk();
  const { currentAttemptId } = await thread();
  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${request.requestThreadId}`;
  const reply = await ctx.request("POST", path + "/reply", { expectedAttemptId: currentAttemptId, deliveryKey: newId(), body: "Try now." });
  expect(reply.ok).toBe(true);
  const withdraw = (expectedAttemptId: string) => decide(company.id, request.id, {
    expectedAttemptId, status: "declined", note: "We no longer need this account.",
  });
  expect((await withdraw(newId())).status).toBe(409);
  expect((await withdraw(currentAttemptId)).status).toBe(200);
  expect((await verify(currentAttemptId, "verified", target.resourceId)).status).toBe(409);
  expect(await result()).toMatchObject({ status: "declined", lastCheck: null });
  expect(JSON.stringify(await thread())).toContain("We no longer need this account.");
  const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id));
  expect(wakes.filter(wake => wake.payload.accessRequestId === request.id && wake.payload.accessStatus === "declined")).toHaveLength(1);
});

it("records exactly one decision when a verified read races an owner's withdrawal", async () => {
  const { company, agent, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages" });
  await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
    extraClaims: ["tools:request", "tools:read", "tools:use"],
  });
  const created = await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    account: "Purchasing ledger", purpose: "Read supplier balances", identity: "notion",
    target: { resourceId: "ledger", name: "Ledger", operation: "read" },
    draft: { subject: "Supplier balances", body: "Please provide ledger access.", deliveryKey: newId() },
  }, key);
  expect(created.status).toBe(201);
  const request = await created.json();
  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${request.requestThreadId}`;
  const { currentAttemptId } = await (await ctx.request("GET", path)).json();
  await ctx.request("POST", path + "/reply", { expectedAttemptId: currentAttemptId, deliveryKey: newId(), body: "Try now." });
  ctx.fakeMcp.answer("search_pages", { _meta: { "flywheel/access-observation": {
    kind: "read", operation: "read", resourceId: "ledger", service: "notion",
  } } });
  const call = await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key)).json();
  expect(call.status).toBe("ok");
  const [verified, declined] = await Promise.all([
    ctx.request("POST", `/api/v1/agents/me/access-requests/${request.id}/verify`, {
      handoffId: currentAttemptId, status: "verified", observationRef: call.invocationId, operation: "read", observed: "ledger", evidence: "Read the ledger.",
    }, key),
    decide(company.id, request.id, { expectedAttemptId: currentAttemptId, status: "declined" }),
  ]);
  expect([verified.status, declined.status].sort()).toEqual([200, 409]);
  const [stored] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, request.id));
  expect(stored?.status).toBe(verified.ok ? "connected" : "declined");
  const transcript = JSON.stringify(await (await ctx.request("GET", path)).json());
  expect(transcript.includes("I verified access to")).toBe(verified.ok);
  expect(transcript.includes("Access request declined.")).toBe(declined.ok);
});

it("can record an informational answer without claiming account access", async () => {
  const { company, agent, token } = await anAgentWhoMayAsk();
  const task = await createTask(ctx, company.id, { title: "Learn which system owns invoices", assignee: { kind: "agent", id: agent.id } });
  const key = boundAgent(token, (await startRun(ctx, company.id, agent.id, task.id)).id);
  const req = await (await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    account: "Invoice system", purpose: "Identify the system of record",
    draft: { subject: "Which invoice system?", body: "Which service holds invoices?", deliveryKey: newId() },
  }, key)).json();
  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${req.requestThreadId}`;
  const attemptId = (await (await ctx.request("GET", path)).json()).currentAttemptId;
  await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: attemptId, body: "We use Ledger." });
  const response = await ctx.request("POST", `/api/v1/agents/me/access-requests/${req.id}/acknowledge`, {
    attemptId, message: "Thanks. Ledger is the system of record.", }, key);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: "answered", connectionId: null });
  expect((await (await view(company.id)).json()).items[0].status).toBe("answered");
});

it("lets a separate assignment dispatch a check without taking over the request", async () => {
  const { company, request, agent, thread, result } = await targetedAsk();
  const task = await createTask(ctx, company.id, { title: "Follow up on the channel", assignee: { kind: "agent", id: agent.id } });
  const key = boundAgent(agent.apiKey.token, (await startRun(ctx, company.id, agent.id, task.id)).id);
  const path = `/api/v1/agents/me/access-requests/${request.id}/recheck`;
  const attemptId = (await thread()).currentAttemptId;
  for (let retry = 0; retry < 2; retry++) expect((await ctx.request("POST", path, {}, key)).status).toBe(200);
  expect((await result()).status).toBe("pending");
  expect((await thread()).currentAttemptId).toBeNull();
  const checks = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id));
  expect(checks.filter(w => w.idempotencyKey.includes("access-dispatch:" + attemptId))).toHaveLength(1);
});

it("binds a custom account to the selected attempt without granting the requested resource", async () => {
  const { company, request, thread, result } = await targetedAsk();
  const connectionId = await aConnectionNamed(company.id, "Custom research MCP", "https://archive.example/mcp");
  const binding = { requestId: request.id, expectedAttemptId: (await thread()).currentAttemptId };
  expect(await ctx.services.accessRequests.noteCustomConnection(company.id, ctx.operator.id, { ...binding, expectedAttemptId: newId() }, connectionId)).toBe(false);
  expect(await ctx.services.accessRequests.noteCustomConnection(company.id, ctx.operator.id, binding, connectionId)).toBe(true);
  expect(await result()).toMatchObject({ status: "pending", handoff: { connectionId, ready: true, attemptId: binding.expectedAttemptId } });
  expect((await thread()).currentAttemptId).toBeNull();
});

it("separates reading a resource from changing it", async () => {
  const { company, agent, token } = await anAgentWhoMayAsk();
  const task = await createTask(ctx, company.id, { title: "Check a supplier ledger", assignee: { kind: "agent", id: agent.id } });
  const key = boundAgent(token, (await startRun(ctx, company.id, agent.id, task.id)).id);
  const send = (operation: string, principal = key) => ctx.request("POST", "/api/v1/agents/me/access-requests", {
    account: "Supplier ledger", identity: "ledger", target: { resourceId: "supplier-12", name: "Supplier 12", operation },
    purpose: "Settle the supplier account", draft: { subject: "Ledger access", body: "Check the ledger", deliveryKey: newId() },
  }, principal);
  const first = await send("read");
  expect(first.status).toBe(201);
  const read = await first.json();
  expect((await send("write")).status).toBe(201);
  const second = await createTask(ctx, company.id, { title: "Check totals", assignee: { kind: "agent", id: agent.id } });
  const secondKey = boundAgent(token, (await startRun(ctx, company.id, agent.id, second.id)).id);
  const repeats = await Promise.all([send("read", secondKey), send("read", secondKey)]);
  for (const repeat of repeats) expect(await repeat.json()).toMatchObject({ id: read.id, requestThreadId: read.requestThreadId });
  const dependents = await ctx.db.select().from(accessRequestDependents).where(eq(accessRequestDependents.requestId, read.id));
  expect(dependents.map(link => link.taskId).sort()).toEqual([task.id, second.id].sort());
  expect((await (await view(company.id)).json()).items).toHaveLength(2);
});

it("hands an ordinary reply back with the request and previously checked connection", async () => {
  const { company, agent, token } = await anAgentWhoMayAsk();
  const task = await createTask(ctx, company.id, { title: "Read ledger", assignee: { kind: "agent", id: agent.id } });
  const key = boundAgent(token, (await startRun(ctx, company.id, agent.id, task.id)).id);
  const connectionId = await aConnectionNamed(company.id, "Supplier", "https://ledger.example");
  const response = await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    identity: "supplier", account: "Ledger", target: { resourceId: "ledger-a", name: "Ledger A" },
    checked: { connectionId, observed: "ledger-b", evidence: "Saw only Ledger B" },
    purpose: "Read balances", draft: { subject: "Access to Ledger A", body: "I need to read the balances", deliveryKey: newId() },
  }, key);
  const request = await response.json();
  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${request.requestThreadId}`;
  const thread = await (await ctx.request("GET", path)).json();
  await ctx.db.update(tasks).set({ status: "done" }).where(eq(tasks.id, task.id));
  const reply = await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: thread.currentAttemptId, body: "I enabled access. Try now." });
  expect(reply.status).toBe(200);
  const [stored] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, request.id));
  expect(stored).toMatchObject({ status: "pending", handoff: { ready: true, connectionId, attemptId: thread.currentAttemptId } });
  const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id));
  const wake = wakes.find(w => Array.isArray(w.payload.accessVerifications) && w.payload.accessVerifications.some(v => v.requestId === request.id));
  expect(wake).toMatchObject({ taskId: null });
  const verificationRun = await startRun(ctx, company.id, agent.id, null);
  const report = () => ctx.request("POST", `/api/v1/agents/me/access-requests/${request.id}/verify`, {
    handoffId: stored!.handoff!.id, status: "mismatch", observed: "ledger-b", evidence: "Ledger A remains unavailable.",
  }, boundAgent(token, verificationRun.id));
  expect((await report()).status).toBe(404);
  await ctx.db.update(runs).set({ wakeId: wake!.id }).where(eq(runs.id, verificationRun.id));
  expect((await report()).status).toBe(409);
});

it("keeps two checked accounts separate for the same requested property", async () => {
  const { company, agent, token } = await anAgentWhoMayAsk();
  const task = await createTask(ctx, company.id, { title: "Inspect the research archive", assignee: { kind: "agent", id: agent.id } });
  const run = await startRun(ctx, company.id, agent.id, task.id);
  const connectionId = await aConnectionNamed(company.id, "Research gateway", "https://example.org");
  const [gateway] = await ctx.db.select().from(toolConnections).where(eq(toolConnections.id, connectionId));
  await ctx.db.update(toolApplications).set({ key: "composio" }).where(eq(toolApplications.id, gateway!.applicationId));
  const accounts = ["research", "finance"].map(id => ({ id, alias: null, status: "ACTIVE", isDefault: false }));
  await ctx.db.insert(connectorAppSnapshots).values({ id: newId(), companyId: company.id, connectionId, userId: ctx.operator.id,
    credentialKey: "fixture", toolkit: "github", status: "connected", accounts, checkedAt: new Date() });
  const ask = (accountId: string) => ctx.request("POST", "/api/v1/agents/me/access-requests", {
    account: "GitHub", identity: "github", purpose: "Read the research archive", origins: [],
    target: { resourceId: "field/archive", name: "Field archive" },
    checked: { connectionId, accountId, operation: "List repositories", observed: "No archive", evidence: "The repository list contained only client work." },
    draft: { subject: "Review repository access", body: `Check access for ${accountId}.`, deliveryKey: newId() },
  }, boundAgent(token, run.id));
  expect((await ask("unknown")).status).toBe(400);
  for (const account of accounts) {
    const response = await ask(account.id);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ status: "pending", lastCheck: { accountId: account.id, service: "github", connectionId } });
  }
  const inventory = await ctx.services.accessRequests.view(company.id, ctx.operator.id);
  expect(inventory.items.map(request => request.lastCheck?.accountId)).toEqual(["research", "finance"]);
});

async function captureResourceRead(companyId: string, connectionId: string, run: { id: string }, agentId: string,
  observation: { resourceId: string; service: string; identityId?: string; accountId?: string }, denied = false) {
  const entryId = newId();
  const method = denied ? "authorize" : "read";
  await ctx.db.insert(toolCatalogEntries).values({ id: entryId, companyId, connectionId, name: "test__" + method, toolName: method, versionHash: "v1" });
  const invocationId = newId();
  await ctx.db.insert(toolInvocations).values({ id: invocationId, companyId, connectionId, catalogEntryId: entryId, runId: run.id, agentId,
    status: "succeeded", toolName: "test__" + method, argumentsHash: "fixture", catalogVersionHash: "v1", startedAt: new Date(), completedAt: new Date() });
  await ctx.db.insert(toolCallEvents).values({ id: newId(), companyId, invocationId, seq: 1, kind: "upstream_finished",
    data: { accessObservation: { ...observation, ...(denied ? { kind: "denied", denial: "resource_permission_required" } : { kind: "read" }), operation: "read" } } });
  return invocationId;
}

it("ignores an old browser callback after resuming and reopens the same thread after a mismatch", async () => {
  const ask = await targetedAsk({}, "read");
  const { company, task, agent, target, thread, accessPath, result, verify } = ask;
  const connectionId = await aConnectionNamed(company.id, "Browser", "flywheel://browser");
  const firstBrowserId = newId();
  const resumedBrowserId = newId();
  const thirdBrowserId = newId();
  const signIn = vi.spyOn(ctx.services.browsers, "signIn")
    .mockResolvedValueOnce({ taskId: task.id, taskIdentifier: task.identifier, browserId: firstBrowserId })
    .mockResolvedValueOnce({ taskId: task.id, taskIdentifier: task.identifier, browserId: resumedBrowserId })
    .mockResolvedValueOnce({ taskId: task.id, taskIdentifier: task.identifier, browserId: thirdBrowserId });
  const createIdentity = vi.spyOn(ctx.services.browsers, "createIdentity").mockImplementation(async (id, connection, input) => {
    const [row] = await ctx.db.insert(browserIdentities).values({
      id: newId(), companyId: id, connectionId: connection, name: input.name, origins: input.origins, checkUrl: input.checkUrl!,
      device: { userAgent: "test", width: 1280, height: 800, timezone: "UTC", locale: "en-US" },
    }).returning();
    return { ...row!, status: "needs_sign_in", createdAt: "", updatedAt: "", lastSavedAt: null, lastUsedAt: null, lastCheckedAt: null };
  });
  const confirm = vi.spyOn(ctx.services.browsers, "confirmSignIn");
  const start = (expectedAttemptId: string) => ctx.request("POST", accessPath + "/sign-in", { expectedAttemptId });
  const complete = (browserId: string) => ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/browsers/${browserId}/signed-in`);
  const finishBrowserSignIn = async (identityId: string) => {
    const [login] = await ctx.db.update(browserIdentities).set({ hasState: true, status: "signed_in" })
      .where(eq(browserIdentities.id, identityId)).returning();
    await ctx.db.insert(browserSettings).values({ companyId: company.id, connectionId, allowedProfileIds: [identityId] })
      .onConflictDoUpdate({ target: browserSettings.connectionId, set: { allowedProfileIds: [identityId] } });
    confirm.mockResolvedValue({ ...login, createdAt: "", updatedAt: "" } as unknown as BrowserIdentity);
  };
  try {
    const { currentAttemptId } = await thread();
    expect((await start(newId())).status).toBe(409);
    const first = await start(currentAttemptId);
    expect(first.status).toBe(200);
    const original = await first.json();
    expect(original).toMatchObject({ connectionId, browserId: firstBrowserId });
    expect(await result()).toMatchObject({ status: "pending", connectionId: null });

    const resumed = await start(currentAttemptId);
    expect(resumed.status).toBe(200);
    const replacement = await resumed.json();
    expect(replacement).toMatchObject({ browserId: resumedBrowserId, identityId: original.identityId });
    await finishBrowserSignIn(replacement.identityId);
    expect((await complete(firstBrowserId)).status).toBe(204);
    expect((await result()).handoff?.ready).toBe(false);
    expect((await complete(resumedBrowserId)).status).toBe(204);
    expect((await complete(resumedBrowserId)).status).toBe(204);
    const handoffId = (await result()).handoff!.id;
    const wakes = () => ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id));
    const asksToVerify = async () => (await wakes()).flatMap((wake) => wake.payload.accessVerifications ?? []);
    expect(await asksToVerify()).toEqual([expect.objectContaining({ handoffId, identityId: original.identityId, target })]);
    expect(await result()).toMatchObject({ status: "pending", connectionId: null });
    expect((await thread()).currentAttemptId).toBeNull();
    const mailbox = () => ctx.request("GET", `/api/v1/companies/${company.id}/mailbox`).then((response) => response.json());
    expect((await mailbox()).needsActionCount).toBe(0);
    const other = await hireAgent(ctx, company.id, { role: "general", name: "Unassigned reviewer" }) as { id: string; apiKey: { token: string } };
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${other.id}/trust`, { extraClaims: ["tools:request"] });
    expect((await ctx.request("POST", `/api/v1/agents/me/access-requests/${ask.request.id}/verify`, {
      handoffId, status: "verified", observed: target.resourceId, evidence: "Reported the channel ID.",
    }, asAgent(other.apiKey.token))).status).toBe(404);
    expect((await verify(handoffId, "verified", "@wrong")).status).toBe(400);
    expect((await verify(handoffId, "mismatch", "@wrong")).status).toBe(409);
    const denial = await captureResourceRead(company.id, connectionId, ask.run, agent.id,
      { resourceId: target.resourceId, service: "https://studio.youtube.com", identityId: original.identityId }, true);
    vi.spyOn(ctx.services.toolInvocations, "canUseObservation").mockResolvedValueOnce(true);
    expect((await verify(handoffId, "mismatch", target.resourceId, denial)).status).toBe(200);

    const reviewed = await ctx.request("GET", `/api/v1/companies/${company.id}/access-requests`).then(response => response.json());
    expect(reviewed.items.find((item: AccessRequest) => item.id === ask.request.id)).toMatchObject({
      status: "pending", lastCheck: { connectionId, identityId: original.identityId, observed: target.resourceId, checkedAt: expect.any(String) },
    });
    const retry = await thread();
    expect(retry.currentAttemptId).toEqual(expect.any(String));
    expect(retry.currentAttemptId).not.toBe(currentAttemptId);
    expect(JSON.stringify(retry)).toContain("The service denied the requested permission");
    expect((await mailbox()).needsActionCount).toBe(1);
    expect((await start(currentAttemptId)).status).toBe(409);
    expect((await decide(company.id, ask.request.id, { status: "declined", expectedAttemptId: currentAttemptId })).status).toBe(409);
    const next = await start(retry.currentAttemptId);
    expect(next.status).toBe(200);
    const nextBrowser = await next.json();
    expect(nextBrowser.identityId).not.toBe(original.identityId);
    await finishBrowserSignIn(nextBrowser.identityId);
    expect((await complete(resumedBrowserId)).status).toBe(204);
    expect((await result()).handoff?.ready).toBe(false);
    expect((await complete(thirdBrowserId)).status).toBe(204);
    const retryHandoffId = (await result()).handoff!.id;
    expect(await asksToVerify()).toEqual(expect.arrayContaining([
      expect.objectContaining({ handoffId }),
      expect.objectContaining({ handoffId: retryHandoffId, identityId: nextBrowser.identityId }),
    ]));
    expect((await verify(handoffId, "verified", target.resourceId)).status).toBe(409);
    expect((await verify(retryHandoffId, "verified", target.resourceId)).status).toBe(409);
    await captureResourceRead(company.id, connectionId, ask.run, agent.id, { resourceId: target.resourceId, service: "https://studio.youtube.com", identityId: nextBrowser.identityId });
    vi.spyOn(ctx.services.toolInvocations, "canUseObservation").mockResolvedValueOnce(true);
    expect((await verify(retryHandoffId, "verified", target.resourceId)).status).toBe(200);
    expect(await result()).toMatchObject({ status: "connected", connectionId });
    const verifiedThread = await thread();
    expect(verifiedThread.currentAttemptId).toBeNull();
    expect(JSON.stringify(verifiedThread)).toContain("I verified access to Gopher (@gopher8556).");
    expect((await mailbox()).needsActionCount).toBe(0);
  } finally {
    signIn.mockRestore();
    createIdentity.mockRestore();
    confirm.mockRestore();
  }
});

it("hands the exact saved login to the verifying agent", async () => {
  const { company, agent, request, accessPath, thread, result } = await targetedAsk();
  const connectionId = await aConnectionNamed(company.id, "Browser", "https://api.browser-use.com/api/v4");
  const identityId = newId();
  await ctx.db.insert(browserIdentities).values({
    id: identityId, companyId: company.id, connectionId, name: "Google", origins: STUDIO.origins, checkUrl: STUDIO.origins[0]!,
    hasState: true, status: "signed_in", device: { userAgent: "test", width: 1280, height: 800, timezone: "UTC", locale: "en-US" },
  });
  await ctx.db.insert(browserSettings).values({ companyId: company.id, connectionId, allowedProfileIds: [identityId] });
  const { currentAttemptId } = await thread();
  const choices = (await (await view(company.id)).json() as AccessRequestView).items;
  expect(choices.find((row) => row.id === request.id)).toMatchObject({
    sameLogin: { identityId, name: "Google" }, expectedAttemptId: currentAttemptId,
  });
  const select = (id: string) => ctx.request("POST", accessPath + "/use-saved-login", { identityId: id, expectedAttemptId: currentAttemptId });
  expect((await select(newId())).status).toBe(400);
  expect((await select(identityId)).status).toBe(200);
  expect((await select(identityId)).status).toBe(409);
  expect(await result()).toMatchObject({ status: "pending", connectionId: null, handoff: { ready: true, identityId } });
  const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.agentId, agent.id));
  expect(wakes.flatMap((wake) => wake.payload.accessVerifications ?? [])).toEqual([expect.objectContaining({ identityId })]);
});

it.each(["regular connector", "pending setup"])("accepts only the Composio account started for the active request through %s", async (flow) => {
  const { company, request, thread, result, verify, target, agent, run } = await targetedAsk({ identity: "youtube", origins: [] }, "read");
  const connectionId = await aConnectionNamed(company.id, "Composio", "https://example.com/mcp");
  const [connection] = (await ctx.services.toolConnections.listConnections(company.id)).filter((row) => row.id === connectionId);
  const provider = vi.spyOn(ctx.services.connectorConnect, "aggregatorConnection").mockResolvedValue(connection);
  const baseResult: ConnectorConnectResult = {
    identity: "youtube", toolkit: "youtube", provider: "composio", status: "authorization_required",
    authorizationUrl: "https://example.com/consent", accounts: [], messageCode: "authorization_required", messageParams: { service: "YouTube" },
  };
  let alias: string | undefined;
  const connect = vi.spyOn(ctx.services.connectorConnect, "connect").mockImplementation(async (_companyId, _userId, _identity, _provider, options) => {
    alias = options?.alias;
    return baseResult;
  });
  const status = vi.spyOn(ctx.services.connectorConnect, "status");
  try {
    const { currentAttemptId } = await thread();
    const binding = { requestId: request.id, expectedAttemptId: currentAttemptId };
    const connectors = `/api/v1/companies/${company.id}/connectors`;
    const base = connectors + "/youtube";
    const start = (path: string, accessRequest = binding) => ctx.request("POST", path + "/connect", { provider: "composio", accessRequest });
    expect((await start(connectors + "/slack")).status).toBe(400);
    expect((await start(base, { ...binding, expectedAttemptId: newId() })).status).toBe(409);
    let poll = () => ctx.request("GET", base + "/status?provider=composio");
    if (flow === "pending setup") {
      const pendingPath = `/api/v1/companies/${company.id}/pending-connects`;
      const response = await ctx.request("POST", pendingPath, { provider: "composio", identity: "youtube", returnPath: "/c/dev/inbox?conversation=active", accessRequest: binding });
      expect(response.status).toBe(201);
      const pending = await response.json();
      expect((await ctx.request("POST", pendingPath + "/" + pending.id + "/finish")).status).toBe(200);
      poll = () => ctx.request("GET", pendingPath + "/" + pending.id);
    } else {
      expect((await start(base)).status).toBe(200);
    }
    const authorizationStatus = (reportedAlias: string) => status.mockResolvedValue({
      ...baseResult, status: "connected", messageCode: "connected", authorizationUrl: null,
      accounts: [{ id: "ca_123", alias: reportedAlias, status: "ACTIVE", isDefault: false }],
    });
    authorizationStatus("already connected elsewhere");
    expect((await poll()).status).toBe(200);
    expect((await result()).handoff?.ready).toBe(false);
    const canceled = alias!;
    expect((await start(base)).status).toBe(200);
    expect(alias).not.toBe(canceled);
    authorizationStatus(canceled);
    await poll();
    expect((await result()).handoff?.ready).toBe(false);
    authorizationStatus(alias!);
    const callback = await poll();
    expect(callback.status).toBe(200);
    const ready = await result();
    expect(ready).toMatchObject({ status: "pending", connectionId: null, handoff: { ready: true, connector: { accountId: "ca_123" } } });
    expect((await verify(ready.handoff!.id, "mismatch", "other-property")).status).toBe(409);
    const denial = await captureResourceRead(company.id, connectionId, run, agent.id,
      { resourceId: target.resourceId, service: "youtube", accountId: "ca_123" }, true);
    vi.spyOn(ctx.services.toolInvocations, "canUseObservation").mockResolvedValueOnce(true);
    expect((await verify(ready.handoff!.id, "mismatch", target.resourceId, denial)).status).toBe(200);
    const retryAttempt = (await thread()).currentAttemptId;
    const recheck = () => ctx.request("POST", `/api/v1/companies/${company.id}/access-requests/${request.id}/recheck`, { expectedAttemptId: retryAttempt });
    status.mockResolvedValue({ ...baseResult, status: "connected", accounts: [{ id: "different-account", alias: alias!, status: "ACTIVE", isDefault: true }] });
    expect((await recheck()).status).toBe(409);
    authorizationStatus(alias!);
    expect((await recheck()).status).toBe(200);
    const next = await result();
    expect(next.lastCheck).toMatchObject({ accountId: "ca_123", observed: target.resourceId, connectionId });
    expect(next.handoff).toMatchObject({ ready: true, connector: { accountId: "ca_123" } });
    expect((await recheck()).status).toBe(409);
    status.mockResolvedValue({ ...baseResult, status: "connected", accounts: [] });
    expect((await verify(next.handoff!.id, "verified", target.resourceId)).status).toBe(409);
    expect((await result()).status).toBe("pending");
    authorizationStatus(alias!);
    expect((await verify(next.handoff!.id, "verified", target.resourceId)).status).toBe(409);
    await captureResourceRead(company.id, connectionId, run, agent.id, { resourceId: target.resourceId, service: "youtube", accountId: "ca_123" });
    vi.spyOn(ctx.services.toolInvocations, "canUseObservation").mockResolvedValueOnce(true);
    expect((await verify(next.handoff!.id, "verified", target.resourceId)).status).toBe(200);
    expect(await result()).toMatchObject({ status: "connected", connectionId });
  } finally {
    provider.mockRestore();
    connect.mockRestore();
    status.mockRestore();
  }
});

it("keeps a shared saved-login notice visible to a reader outside a private handoff", async () => {
  const { company, agent } = await anAgentWhoMayAsk();
  const connectionId = await aConnectionNamed(company.id, "Shared Browser", "flywheel://browser");
  const identityId = newId();
  await ctx.db.insert(browserIdentities).values({
    id: identityId, companyId: company.id, connectionId, name: "Shared Studio Login", origins: STUDIO.origins,
    checkUrl: STUDIO.origins[0]!, status: "needs_sign_in",
    device: { userAgent: "test", width: 1280, height: 800, timezone: "UTC", locale: "en-US" },
  });
  const recipient = ctx.operator.id;
  const guest = newId();
  await ctx.db.insert(users).values({ id: guest, slug: "separate-login-reader", displayName: "Separate reader", avatarSeed: "other" });
  const { id: taskId } = await ctx.services.mail.compose(company.id, recipient, {
    agentId: agent.id, subject: "Private channel", body: "Check my own channel", deliveryKey: newId(),
  });
  const access = await ctx.services.accessRequests.raiseWithin(ctx.db, company.id, { ...STUDIO, account: "Private Studio Channel" },
    { kind: "agent", id: agent.id }, { taskId });
  await ctx.db.update(accessRequests).set({
    handoff: { id: newId(), attemptId: newId(), userId: recipient, connectionId, identityId, ready: true },
  }).where(eq(accessRequests.id, access!.id));

  const unrelated = await hireAgent(ctx, company.id, { role: "general", name: "Ledger clerk" }) as { id: string; apiKey: { token: string } };
  await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${unrelated.id}/trust`, { extraClaims: ["tools:request"] });
  const inventory = await (await mine(unrelated.apiKey.token)).json();
  expect(inventory.items.map((item: AccessRequest) => item.id)).not.toContain(access!.id);

  const separate = { companyId: company.id, userId: guest, role: "owner" as const };
  const view = await ctx.services.mailboxConversations.list(separate);
  const threadId = view.aliases?.[`login:${identityId}`];
  expect(threadId).toEqual(expect.any(String));
  expect(view.items.find(({ id }) => id === threadId)).toMatchObject({ needsAction: true });
  expect(view.aliases?.[`access_request:${access!.id}`]).toBeUndefined();
  expect((await ctx.services.mailbox(company.id, guest, "owner")).needsActionCount).toBe(1);
  expect((await ctx.services.mailbox(company.id, recipient, "owner")).needsActionCount).toBe(0);
});

it("marks a renewed login lapse unread with one fresh action in the original conversation", async () => {
  const company = await createCompany(ctx);
  await hireAgent(ctx, company.id, { role: "ceo", name: "Chief" });
  const connectionId = await aConnectionNamed(company.id, "Browser", "flywheel://browser");
  const identityId = newId();
  await ctx.db.insert(browserIdentities).values({
    id: identityId, companyId: company.id, connectionId, name: "Studio Login", origins: STUDIO.origins,
    checkUrl: STUDIO.origins[0]!, status: "needs_sign_in",
    device: { userAgent: "test", width: 1280, height: 800, timezone: "UTC", locale: "en-US" },
  });
  const base = `/api/v1/companies/${company.id}/mailbox/conversations`;
  const list = async () => (await ctx.request("GET", base)).json();
  const initial = await list();
  const threadId = initial.aliases[`login:${identityId}`];
  const path = `${base}/${threadId}`;
  const detail = async () => (await ctx.request("GET", path)).json();
  const first = await detail();
  expect(first).toMatchObject({ currentAttemptId: expect.any(String), unread: true });
  expect((await ctx.request("PUT", path + "/read", { messageId: first.messages[0].id })).status).toBe(204);
  expect((await ctx.request("POST", path + "/reply", {
    deliveryKey: newId(), expectedAttemptId: first.currentAttemptId, body: "Which account do you need?",
  })).status).toBe(200);
  await list();
  expect(await detail()).toMatchObject({ currentAttemptId: null, unread: false });

  await ctx.db.transaction((tx) => recordBrowserSignIn(tx, company.id, identityId, { lastCheckedAt: new Date() }));
  await list();
  await ctx.db.update(browserIdentities).set({ status: "needs_sign_in", lastCheckedAt: new Date() }).where(eq(browserIdentities.id, identityId));
  await Promise.all([list(), list()]);
  const renewed = await detail();
  expect(renewed).toMatchObject({ currentAttemptId: expect.any(String), unread: true });
  expect(renewed.currentAttemptId).not.toBe(first.currentAttemptId);
  expect(renewed.messages).toHaveLength(3);
  expect((await list()).aliases[`login:${identityId}`]).toEqual(threadId);
  expect((await detail()).messages).toHaveLength(3);
});

it.each([false, true])("settles an empty authorized resource read once and rejects an unrelated read or revoked grant (earlier connection %s)", async earlierConnection => {
  const { company, agent, key, connection } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages" });
  await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
    extraClaims: ["tools:read", "tools:use", "tools:request"],
  });
  const prior = earlierConnection && await aConnectionNamed(company.id, "Earlier", "https://prior.example");
  const ask = await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    ...(prior && { checked: { connectionId: prior, observed: "Missing", evidence: "The first account lacks access" } }),
    account: "Purchasing ledger", identity: "notion", purpose: "Read supplier balances",
    target: { resourceId: "ledger-23", name: "Purchasing ledger", operation: "read" },
    draft: { subject: "Read the ledger", body: "Please grant ledger access.", deliveryKey: newId() },
  }, key);
  expect(ask.status).toBe(201);
  const request = await ask.json();
  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${request.requestThreadId}`;
  const { currentAttemptId } = await (await ctx.request("GET", path)).json();
  expect((await ctx.request("POST", path + "/reply", {
    deliveryKey: newId(), expectedAttemptId: currentAttemptId, body: "You should have access now.",
  })).status).toBe(200);
  const [current] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, request.id));
  const read = async (resourceId: string) => {
    ctx.fakeMcp.answer("search_pages", { structuredContent: { rows: [] }, _meta: {
      "flywheel/access-observation": { kind: "read", service: "notion", operation: "read", resourceId },
    } });
    const call = await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: { resourceId } }, key);
    const result = await call.json();
    expect(result.status).toBe("ok");
    return result.invocationId;
  };
  const verify = (observationRef: string) => ctx.request("POST", `/api/v1/agents/me/access-requests/${request.id}/verify`, {
    handoffId: current?.handoff?.id ?? currentAttemptId, observationRef, status: "verified", observed: "ledger-23", operation: "read", evidence: "Read the ledger",
  }, key);
  expect((await verify(await read("analytics-13"))).status).toBe(409);
  const receipt = await read("ledger-23");
  await ctx.db.update(toolConnections).set({ enabled: false }).where(eq(toolConnections.id, connection.id));
  expect((await verify(receipt)).status).toBe(409);
  await ctx.db.update(toolConnections).set({ enabled: true }).where(eq(toolConnections.id, connection.id));
  const deliveries = await Promise.all([verify(receipt), verify(receipt)]);
  for (const delivery of deliveries) expect(await delivery.json()).toMatchObject({ status: "connected", lastCheck: { observationRef: receipt } });
  const thread = await (await ctx.request("GET", path)).json();
  expect(thread.messages.filter((message: { body: string }) => message.body.includes("I verified access to"))).toHaveLength(1);
});

it.each([false, true])("checks a new team’s bank and respects an explicitly different Hindsight endpoint (%s)", async explicitEndpoint => {
  const { createTeam } = await import("../support/fixtures");
  const { agents, teams } = await import("@hindsightai/db");
  const { company, agent, token } = await anAgentWhoMayAsk();
  const team = await createTeam(ctx, company.id, { name: "Purchasing", slug: "purchasing" });
  await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, agent.id));
  const [stored] = await ctx.db.select().from(teams).where(eq(teams.id, team.id));
  const bankId = stored!.hindsightBankId!;
  expect(bankId).toBeTruthy();
  const task = await createTask(ctx, company.id, { title: "Read supplier terms", assignee: { kind: "agent", id: agent.id } });
  const key = boundAgent(token, (await startRun(ctx, company.id, agent.id, task.id)).id);
  const ask = await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    identity: "hindsight", account: "Purchasing memory", purpose: "Read supplier terms",
    target: { resourceId: bankId, name: "Purchasing memory", operation: "read" },
    draft: { subject: "Read purchasing memory", body: "Please check the bank.", deliveryKey: newId() },
  }, key);
  expect(ask.status).toBe(201);
  const request = await ask.json();
  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${request.requestThreadId}`;
  const { currentAttemptId } = await (await ctx.request("GET", path)).json();
  await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: currentAttemptId, body: explicitEndpoint ? `Read ${bankId} on https://dev.example using DEV_BANK_KEY.` : "You should have access now." });
  const report = () => ctx.request("POST", `/api/v1/agents/me/access-requests/${request.id}/verify`, {
    handoffId: currentAttemptId, source: "team_memory", status: "verified", operation: "read", observed: bankId, evidence: "Check the current bank",
  }, key);
  const before = ctx.hindsight.calls.length;
  if (explicitEndpoint) {
    const list = await (await ctx.request("GET", `/api/v1/companies/${company.id}/access-requests`)).json();
    expect(list.items.find((item: { id: string }) => item.id === request.id)?.bankSetup).toMatchObject({ endpoint: "https://dev.example", secretKey: "DEV_BANK_KEY" });
    expect((await report()).status).toBe(409);
    expect(ctx.hindsight.calls).toHaveLength(before);
    return;
  }
  expect(await (await report()).json()).toMatchObject({ status: "connected", connectionId: null,
    lastCheck: { service: "hindsight", observed: bankId, observationRef: expect.any(String) } });
  expect((await report()).status).toBe(200);
  expect(ctx.hindsight.calls.slice(before)).toEqual([{ operation: "recallDocuments", bankId }]);
});

it("keeps an answered request with the team when the verifier has only a prose mismatch", async () => {
  const { company, agent, run, request, thread, result } = await targetedAsk({ identity: "supplier" });
  const { currentAttemptId } = await thread();
  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${request.requestThreadId}`;
  await ctx.request("POST", path + "/reply", { expectedAttemptId: currentAttemptId, deliveryKey: newId(), body: "Try the existing account." });
  const report = await ctx.request("POST", `/api/v1/agents/me/access-requests/${request.id}/verify`, {
    handoffId: currentAttemptId, status: "mismatch", observed: "Permission denied", evidence: "The service denied the requested resource.",
  }, boundAgent(agent.apiKey.token, run.id));
  expect(report.status).toBe(409);
  expect(await result()).toMatchObject({ status: "pending" });
  expect((await thread()).currentAttemptId).toBeNull();
});

it("requires the team's current write grant as well as the service's read-only permission probe", async () => {
  const { company, agent, key, profile } = await aGrantedCatalog(ctx, ["search_pages", "create_page"], { include: "search_pages" });
  await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
    extraClaims: ["tools:read", "tools:use", "tools:request"],
  });
  const response = await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    account: "Purchasing", identity: "notion", purpose: "Maintain supplier records",
    target: { resourceId: "purchasing", name: "Purchasing", operation: "write" },
    draft: { subject: "Write access", body: "Please enable writes.", deliveryKey: newId() },
  }, key);
  const request = await response.json();
  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${request.requestThreadId}`;
  const { currentAttemptId } = await (await ctx.request("GET", path)).json();
  await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: currentAttemptId, body: "Try now." });
  ctx.fakeMcp.answer("search_pages", { _meta: { "flywheel/access-observation": {
    kind: "permission", allowed: true, operation: "write", permissionTool: "notion__create_page", service: "notion", resourceId: "purchasing",
  } } });
  const probe = await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key)).json();
  const verify = () => ctx.request("POST", `/api/v1/agents/me/access-requests/${request.id}/verify`, {
    handoffId: currentAttemptId, observationRef: probe.invocationId, operation: "write", status: "verified", observed: "purchasing", evidence: "Checked capability.",
  }, key);
  expect((await verify()).status).toBe(409);
  await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { toolName: "create_page" } });
  expect((await verify()).status).toBe(200);
  expect(ctx.fakeMcp.calls.filter(call => call.name === "create_page")).toHaveLength(0);
});

it("deduplicates a declared need across incidental credentials and distinguishes required accounts and account-wide scope", async () => {
  const { company, agent, token } = await anAgentWhoMayAsk();
  const task = await createTask(ctx, company.id, { title: "Reconcile purchasing", assignee: { kind: "agent", id: agent.id } });
  const key = boundAgent(token, (await startRun(ctx, company.id, agent.id, task.id)).id);
  const first = await aConnectionNamed(company.id, "Purchasing A", "https://a.example");
  const second = await aConnectionNamed(company.id, "Purchasing B", "https://b.example");
  const exact = { serviceRef: "purchasing", resource: { kind: "resource", id: "supplier-23" }, operation: "read" };
  const send = async (need: unknown, connectionId: string, accountId = "supplier-a") => {
    const response = await ctx.request("POST", "/api/v1/agents/me/access-requests", {
      need, account: "Purchasing", purpose: "Reconcile balances", checked: { connectionId, accountId, observed: "denied", evidence: "Missing read access" },
      draft: { subject: "Purchasing access", body: "Please check this account.", deliveryKey: newId() },
    }, key);
    expect(response.status, await response.clone().text()).toBe(201);
    return response.json();
  };
  const [one, two] = await Promise.all([send(exact, first, "supplier-a"), send(exact, second, "supplier-b")]);
  expect(two).toMatchObject({ id: one.id, need: exact, requestThreadId: one.requestThreadId });
  expect((await send(exact, first, "supplier-c")).id).toBe(one.id);
  const pinned = await send({ ...exact, requiredAccount: { connectionId: first } }, second);
  const otherPinned = await send({ ...exact, requiredAccount: { connectionId: second } }, first);
  const wide = await send({ ...exact, resource: { kind: "account" } }, first);
  expect(new Set([one.id, pinned.id, otherPinned.id, wide.id]).size).toBe(4);
  expect(wide.need.resource).toEqual({ kind: "account" });
});

it("needs an account-wide observation to fulfill an explicitly account-wide request", async () => {
  const { company, agent, key } = await aGrantedCatalog(ctx, ["search_pages"], { include: "search_pages" });
  await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { extraClaims: ["tools:request", "tools:read", "tools:use"] });
  const need = { serviceRef: "notion", operation: "read", resource: { kind: "account" }, requiredAccount: { accountId: "purchasing" } };
  const request = await (await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    account: "Purchasing", need, purpose: "Review all ledgers", draft: { subject: "Read all ledgers", body: "Check account-wide access", deliveryKey: newId() },
  }, key)).json();
  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${request.requestThreadId}`;
  const { currentAttemptId } = await (await ctx.request("GET", path)).json();
  await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: currentAttemptId, body: "Access is ready" });
  const verify = async (scope: string, accountId: string) => {
    ctx.fakeMcp.answer("search_pages", { _meta: { "flywheel/access-observation": {
      kind: "read", resourceId: accountId, accountId, service: "notion", operation: "read", scope,
    } } });
    const result = await (await ctx.request("POST", "/api/v1/agents/me/tools/notion__search_pages/call", { arguments: {} }, key)).json();
    return ctx.request("POST", `/api/v1/agents/me/access-requests/${request.id}/verify`, {
      handoffId: currentAttemptId, status: "verified", observationRef: result.invocationId, observed: accountId,
      operation: "read", evidence: "Reviewed permission",
    }, key);
  };
  expect((await verify("resource", "purchasing")).status).toBe(409);
  expect((await verify("account", "marketing")).status).toBe(409);
  const result = await verify("account", "purchasing");
  expect(await result.json()).toMatchObject({ status: "connected", need, lastCheck: { scope: "account", observed: "purchasing" } });
});

it("turns two answered requests for an unbound saved bank key into one scoped owner decision", async () => {
  const { createTeam } = await import("../support/fixtures");
  const { agents } = await import("@hindsightai/db");
  const { company, agent, token } = await anAgentWhoMayAsk();
  const team = await createTeam(ctx, company.id, { name: "Procurement", slug: "procurement" });
  await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, agent.id));
  await ctx.services.secrets.put(company.id, "PURCHASING_API_KEY", "local-test-key");
  const task = await createTask(ctx, company.id, { title: "Research suppliers", assignee: { kind: "agent", id: agent.id } });
  const key = boundAgent(token, (await startRun(ctx, company.id, agent.id, task.id)).id);
  const asks: AccessRequest[] = [];
  const bank = "suppliers::europe";
  for (const resourceId of [bank, "legacy-alias"]) {
    const posted = await ctx.request("POST", "/api/v1/agents/me/access-requests", {
      identity: "hindsight", account: resourceId, purpose: "Find prior supplier decisions",
      target: { resourceId, name: "Supplier bank", operation: "read" },
      draft: { subject: "Read supplier decisions", body: "Please connect the supplier bank.", deliveryKey: newId() },
    }, key);
    expect(posted.status).toBe(201);
    const ask = await posted.json();
    if (resourceId !== bank) await ctx.db.update(accessRequests).set({ target: { ...ask.target, resourceId: bank } }).where(eq(accessRequests.id, ask.id));
    asks.push(ask);
    const path = `/api/v1/companies/${company.id}/mailbox/conversations/${ask.requestThreadId}`;
    const thread = await (await ctx.request("GET", path)).json();
    expect((await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: thread.currentAttemptId,
      body: `Use ${bank} on https://supplier.example with PURCHASING_API_KEY.` })).status).toBe(200);
  }
  const inventory = await ctx.services.accessRequests.view(company.id, ctx.operator.id);
  expect(inventory.items.filter(r => r.bankGrantRequired).map(r => r.id)).toEqual([asks[0]!.id]);
  const first = await (await ctx.request("GET", `/api/v1/companies/${company.id}/mailbox/conversations/${asks[0]!.requestThreadId}`)).json();
  expect(first.actions.map((a: { key: string }) => a.key)).toEqual(["grant_bank_read", "decline"]);
  expect(first.messages.at(-1).body).toContain("PURCHASING_API_KEY");
  const firstPath = `/api/v1/companies/${company.id}/mailbox/conversations/${asks[0]!.requestThreadId}`;
  expect((await ctx.request("POST", firstPath + "/reply", { expectedAttemptId: first.currentAttemptId, deliveryKey: newId(),
    body: `Would ${bank} at https://other.example using OTHER_BANK_KEY work too?` })).status).toBe(200);
  expect((await (await ctx.request("GET", firstPath)).json()).currentAttemptId).toBe(first.currentAttemptId);
  const current = (await ctx.services.accessRequests.view(company.id, ctx.operator.id)).items.find(r => r.id === asks[0]!.id);
  expect(current?.bankSetup).toMatchObject({ endpoint: "https://supplier.example", secretKey: "PURCHASING_API_KEY" });
  const second = await (await ctx.request("GET", `/api/v1/companies/${company.id}/mailbox/conversations/${asks[1]!.requestThreadId}`)).json();
  expect(second.currentAttemptId).toBeNull();
  expect(await ctx.services.secrets.bindings(company.id, { key: "PURCHASING_API_KEY" })).toEqual([]);
  expect((await decide(company.id, asks[0]!.id, { status: "declined", expectedAttemptId: first.currentAttemptId })).status).toBe(200);
  const [sibling] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.id, asks[1]!.id));
  expect(sibling!.status).toBe("declined");
  await ctx.services.secrets.put(company.id, "PURCHASING_API_KEY", "rotated-test-key");
  const renewed = await (await ctx.request("POST", "/api/v1/agents/me/access-requests", {
    identity: "hindsight", account: bank, purpose: "Find updated supplier decisions",
    target: { resourceId: bank, name: "Supplier bank", operation: "read" },
    draft: { subject: "Updated supplier decisions", body: "May I read the updated bank?", deliveryKey: newId() },
  }, key)).json();
  const path = `/api/v1/companies/${company.id}/mailbox/conversations/${renewed.requestThreadId}`;
  const attempt = (await (await ctx.request("GET", path)).json()).currentAttemptId;
  expect((await ctx.request("POST", path + "/reply", { deliveryKey: newId(), expectedAttemptId: attempt,
    body: `Use ${bank} on https://supplier.example with PURCHASING_API_KEY.` })).status).toBe(200);
  expect((await (await ctx.request("GET", path)).json()).actions[0].key).toBe("grant_bank_read");
});
