import { and, eq, isNull, sql } from "drizzle-orm";
import { accessRequests, agents, browserIdentities, documentRevisions, documents, newId, tasks, toolApplications, toolConnections, toolInvocations } from "@hindsightai/db";
import type { Actor } from "@hindsightai/shared";
import { createCompany, startRun } from "../support/fixtures";
import { createLegacyWorkflowContext, silentLog, type TestContext } from "../support/harness";
import { createFactService } from "../../src/services/facts";

let ctx: TestContext;
let companyId: string;
let actor: Actor;
let task: { id: string; businessFunctionId: string | null; description: string };
let pipelineId: string;
let teamId: string;

beforeAll(async () => {
  // Its own database: one pick is one long transaction that holds the company row lock.
  // Legacy fixture for kickoff steps and setup requests created on install.
  ctx = await createLegacyWorkflowContext({}, { databaseSuffix: "connecttasks" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  actor = { kind: "user", id: ctx.operator.id };
  const made = await ctx.services.solutions.instantiate(companyId, "publish-long-form-content", { name: "", variables: {}, harness: { kind: "fake", model: null } }, actor);
  pipelineId = made.pipelineId;
  teamId = made.teamId;
  const [row] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.setupSlotKey, "google-analytics")));
  task = row!;
});
afterAll(() => ctx.close());

const statusOf = async (taskId: string) => (await ctx.db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, taskId)))[0]?.status;

describe("a connect task", () => {
  it("lists the tools of the slot's kind, the suggested one first when none is connected", async () => {
    const view = await ctx.services.connectTasks.view(companyId, task.id);
    expect(view).toMatchObject({ slotKey: "google-analytics", picked: null, suggested: "googleanalytics" });
    expect(view.tools.tools[0]?.identity).toBe("googleanalytics");
  });

  it("tells the person that they sign in themselves and that we never see the password", () => {
    expect(task.description).toContain("You sign in yourself, and we never see the password.");
  });

  it("stores the tool the person picks, and refuses a tool of another kind", async () => {
    await ctx.services.connectTasks.pick(companyId, task.id, { identity: "plausibleanalytics" }, actor);
    expect((await ctx.services.connectTasks.view(companyId, task.id)).picked).toBe("plausibleanalytics");
    await expect(ctx.services.connectTasks.pick(companyId, task.id, { identity: "gmail" }, actor)).rejects.toMatchObject({ details: { field: "identity" } });
  });

  it("refuses a task that is not a connect task, and a task of another organization", async () => {
    const [plain] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), isNull(tasks.setupSlotKey)));
    expect(plain).toBeDefined();
    await expect(ctx.services.connectTasks.view(companyId, plain!.id)).rejects.toMatchObject({ status: 404 });
    const other = (await createCompany(ctx, { name: "Northwind", slug: "northwind" })).id;
    await expect(ctx.services.connectTasks.view(other, task.id)).rejects.toMatchObject({ status: 404 });
  });

  it("does not extend the setup answer grant to ordinary pipeline documents", async () => {
    const [lead] = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    const doc = await ctx.services.documents.create(companyId, {
      ownerKind: "pipeline", ownerId: pipelineId, key: "notes", title: "Notes", body: "Original",
    }, actor);
    await expect(ctx.db.transaction(tx => ctx.services.documents.appendWithin(
      tx, companyId, doc.id, "Unauthorized", "Standing agent", { kind: "agent", id: lead!.id },
    ))).rejects.toMatchObject({ code: "run_not_active" });
    expect((await ctx.services.documents.get(companyId, doc.id)).currentRevision.id).toBe(doc.currentRevision.id);
  });

  it("closes the connect task when its tool connects through a connector", async () => {
    await ctx.services.connectTasks.connected(companyId, "googleanalytics", actor, "organization");
    expect(await statusOf(task.id)).toBe("done");
  });

  it("rolls back the answer, request and task together if settlement fails", async () => {
    const before = await answersBody();
    const settle = ctx.services.setup.signInDecidedWithin;
    const failure = vi.spyOn(ctx.services.setup, "signInDecidedWithin").mockImplementationOnce(async (...args) => {
      await settle(...args);
      throw new Error("Settlement interrupted");
    });
    try {
      await expect(ctx.services.connectTasks.connected(companyId, "googleanalytics", actor, "organization"))
        .rejects.toThrow("Settlement interrupted");
    } finally {
      failure.mockRestore();
    }
    expect(await statusOf(task.id)).toBe("todo");
    expect(await answersBody()).toBe(before);
    const [request] = await ctx.db.select().from(accessRequests).where(eq(accessRequests.taskId, task.id));
    expect(request?.status).toBe("pending");
  });

  /**
   * Setup raises a sign-in request for each connect task. The task closed through Composio, and Connectors still
   * asked for the same tool under "What your agents asked for", beside the same tool marked Connected.
   */
  it("settles the task's sign-in request when the tool connects another way", async () => {
    const signIn = async () => (await ctx.db.select().from(accessRequests).where(eq(accessRequests.taskId, task.id)))[0];
    expect((await signIn())?.status).toBe("pending");
    await ctx.services.connectTasks.connected(companyId, "googleanalytics", actor, "organization");
    expect((await signIn())?.status).toBe("connected");
  });

  it("leaves the task open when the person picked another tool of the kind", async () => {
    await ctx.services.connectTasks.pick(companyId, task.id, { identity: "plausibleanalytics" }, actor);
    await ctx.services.connectTasks.connected(companyId, "googleanalytics", actor, "organization");
    expect(await statusOf(task.id)).not.toBe("done");
  });
});

describe("the connect task routes", () => {
  const path = () => `/api/v1/companies/${companyId}/tasks/${task.id}/connect`;

  it("reads the view, and takes a pick", async () => {
    const read = await ctx.request("GET", path());
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ taskId: task.id, slotKey: "google-analytics" });
    const picked = await ctx.request("PUT", path(), { identity: "posthog" });
    expect(picked.status).toBe(200);
    expect(await picked.json()).toMatchObject({ picked: "posthog" });
    expect((await ctx.request("PUT", path(), { identity: "gmail" })).status).toBe(400);
  });

  it("closes the task when the connect route reads the tool as connected", async () => {
    ctx.fakeMcp.serveAll([{ name: "COMPOSIO_MANAGE_CONNECTIONS" }, { name: "COMPOSIO_SEARCH_TOOLS" }]);
    await ctx.services.aggregators.connect(companyId, "composio", { apiKey: "ck_example" });
    ctx.fakeMcp.answer("COMPOSIO_MANAGE_CONNECTIONS", { result: { structuredContent: { data: { results: { google_analytics: { toolkit: "google_analytics", status: "ACTIVE" } } } } } });
    const connected = await ctx.request("POST", `/api/v1/companies/${companyId}/connectors/googleanalytics/connect`, { provider: "composio" });
    expect(connected.status).toBe(200);
    expect(await connected.json()).toMatchObject({ status: "connected" });
    expect(await statusOf(task.id)).toBe("done");
  });

  it("reads a tool authorized in Composio before the task loads as connected, and closes the task, with no Connect click", async () => {
    ctx.fakeMcp.serveAll([{ name: "COMPOSIO_MANAGE_CONNECTIONS" }, { name: "COMPOSIO_SEARCH_TOOLS" }]);
    await ctx.services.aggregators.connect(companyId, "composio", { apiKey: "ck_example" });
    ctx.fakeMcp.answer("COMPOSIO_MANAGE_CONNECTIONS", { result: { structuredContent: { data: { results: { google_analytics: { toolkit: "google_analytics", accounts: [{ id: "ca_1", status: "ACTIVE" }] } } } } } });
    const read = await ctx.request("GET", path());
    expect(read.status).toBe(200);
    const view = (await read.json()) as { tools: { tools: { identity: string; connected: boolean }[] } };
    expect(view.tools.tools.find((tool) => tool.identity === "googleanalytics")?.connected).toBe(true);
    // One call asks about every tool of the kind that Composio offers.
    expect(ctx.fakeMcp.calls.at(-1)).toMatchObject({ name: "COMPOSIO_MANAGE_CONNECTIONS" });
    expect(await statusOf(task.id)).toBe("done");
  });
});

/** The body of the team's answers document. */
const answersBody = async (): Promise<string> => {
  const [doc] = await ctx.db.select().from(documents).where(and(eq(documents.companyId, companyId), eq(documents.ownerId, pipelineId), eq(documents.key, "answers")));
  return (await ctx.services.documents.get(companyId, doc!.id)).currentRevision.body;
};

/** Composio is set up, and it holds these Google Analytics accounts. */
const composioHolds = async (accounts: { id: string; alias: string | null; status: string }[]) => {
  ctx.fakeMcp.serveAll([{ name: "COMPOSIO_MANAGE_CONNECTIONS" }, { name: "COMPOSIO_SEARCH_TOOLS" }]);
  await ctx.services.aggregators.connect(companyId, "composio", { apiKey: "ck_example" });
  ctx.fakeMcp.answer("COMPOSIO_MANAGE_CONNECTIONS", { results: { google_analytics: { toolkit: "google_analytics", status: "ACTIVE", accounts } } });
};

describe("the connection the team uses", () => {
  const heading = "## Which Google Analytics account the team uses";

  it("saves the Composio account by its alias, and tells the agents to name it in each call", async () => {
    await composioHolds([{ id: "ca_1", alias: "Acme", status: "ACTIVE" }, { id: "ca_2", alias: "Blog", status: "ACTIVE" }]);
    const view = await ctx.services.connectTasks.useConnection(companyId, task.id, { identity: "googleanalytics", through: "composio", account: "ca_2" }, actor);
    expect(view.connection).toEqual({ identity: "googleanalytics", through: "composio", account: "Blog" });
    expect(await answersBody()).toContain(`${heading}\nThe team uses the Google Analytics account "Blog" in Composio. Name "Blog" as the account in each Google Analytics call through Composio.`);
  });

  it("writes the same choice once", async () => {
    await composioHolds([{ id: "ca_1", alias: "Acme", status: "ACTIVE" }]);
    await ctx.services.connectTasks.useConnection(companyId, task.id, { identity: "googleanalytics", through: "composio", account: "Acme" }, actor);
    await ctx.services.connectTasks.useConnection(companyId, task.id, { identity: "googleanalytics", through: "composio", account: "Acme" }, actor);
    expect((await answersBody()).split(heading)).toHaveLength(2);
  });

  it("saves the choice on a closed task", async () => {
    await ctx.services.connectTasks.connected(companyId, "googleanalytics", actor, "organization");
    expect(await statusOf(task.id)).toBe("done");
    await composioHolds([{ id: "ca_1", alias: "Acme", status: "ACTIVE" }]);
    const view = await ctx.services.connectTasks.useConnection(companyId, task.id, { identity: "googleanalytics", through: "composio", account: "Acme" }, actor);
    expect(view.connection?.account).toBe("Acme");
  });

  it("refuses an account that Composio does not hold as active", async () => {
    await composioHolds([{ id: "ca_1", alias: "Acme", status: "ACTIVE" }, { id: "ca_2", alias: "Blog", status: "INITIATED" }]);
    await expect(ctx.services.connectTasks.useConnection(companyId, task.id, { identity: "googleanalytics", through: "composio", account: "Blog" }, actor)).rejects.toMatchObject({ status: 409 });
    await expect(ctx.services.connectTasks.useConnection(companyId, task.id, { identity: "googleanalytics", through: "composio", account: "Other" }, actor)).rejects.toMatchObject({ status: 409 });
    expect(await answersBody()).not.toContain(heading);
  });

  it("saves the browser login, and refuses it when no login is saved for the tool", async () => {
    await expect(ctx.services.connectTasks.useConnection(companyId, task.id, { identity: "googleanalytics", through: "browser", account: null }, actor)).rejects.toMatchObject({ status: 409 });
    const applicationId = newId();
    await ctx.db.insert(toolApplications).values({ id: applicationId, companyId, key: "browser-use", name: "Browser Use", description: "", type: "mcp_http", status: "active" });
    const connectionId = newId();
    await ctx.db.insert(toolConnections).values({ id: connectionId, companyId, applicationId, name: "Browser Use", transport: "mcp_http", status: "active", enabled: true });
    await ctx.db.insert(browserIdentities).values({ id: newId(), companyId, connectionId, teamId, name: "Analytics", origins: ["https://analytics.google.com"], checkUrl: "https://analytics.google.com/", device: { userAgent: "test", width: 1280, height: 800, timezone: "UTC", locale: "en-US" }, hasState: true, status: "signed_in" });
    const view = await ctx.services.connectTasks.useConnection(companyId, task.id, { identity: "googleanalytics", through: "browser", account: null }, actor);
    expect(view.connection).toEqual({ identity: "googleanalytics", through: "browser", account: null });
    expect(await answersBody()).toContain(`${heading}\nThe team signs in to Google Analytics in its browser, with its saved login. Use the browser for Google Analytics work.`);
  });

  it("refuses a tool of another kind", async () => {
    await expect(ctx.services.connectTasks.useConnection(companyId, task.id, { identity: "gmail", through: "composio", account: null }, actor)).rejects.toMatchObject({ details: { field: "identity" } });
  });

  it("names the team in the view, for the alias of another account", async () => {
    const view = await ctx.services.connectTasks.view(companyId, task.id);
    expect(view.teamName).toEqual(expect.any(String));
    expect(view.teamName?.length).toBeGreaterThan(0);
    expect(view.connection).toBeNull();
  });

  it("takes the choice on its route", async () => {
    await composioHolds([{ id: "ca_1", alias: "Acme", status: "ACTIVE" }]);
    const res = await ctx.request("PUT", `/api/v1/companies/${companyId}/tasks/${task.id}/connect/connection`, { identity: "googleanalytics", through: "composio", account: "Acme" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ connection: { through: "composio", account: "Acme" } });
  });
});

describe("a sign-in request for the browser way", () => {
  const pendingOf = async () => ctx.db.select().from(accessRequests).where(and(eq(accessRequests.taskId, task.id), eq(accessRequests.status, "pending")));

  it("answers with the request setup raised while it is pending", async () => {
    const [first] = await pendingOf();
    const request = await ctx.services.connectTasks.signInRequest(companyId, task.id, { identity: "googleanalytics" }, actor);
    expect(request.id).toBe(first!.id);
    expect(await pendingOf()).toHaveLength(1);
  });

  it("raises a new request on a closed task, for the sign-in page of the tool", async () => {
    await ctx.services.connectTasks.connected(companyId, "googleanalytics", actor, "organization");
    expect(await pendingOf()).toHaveLength(0);
    const request = await ctx.services.connectTasks.signInRequest(companyId, task.id, { identity: "googleanalytics" }, actor);
    expect(request).toMatchObject({ taskId: task.id, status: "pending", origins: ["https://analytics.google.com"] });
    expect(await pendingOf()).toHaveLength(1);
  });

  it("refuses a tool of another kind, and raises it on its route", async () => {
    await expect(ctx.services.connectTasks.signInRequest(companyId, task.id, { identity: "gmail" }, actor)).rejects.toMatchObject({ details: { field: "identity" } });
    await ctx.services.connectTasks.connected(companyId, "googleanalytics", actor, "organization");
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/connect/sign-in-request`, { identity: "googleanalytics" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ taskId: task.id, status: "pending" });
  });
});

describe("a reading through a tool", () => {
  let seoTask: { id: string; businessFunctionId: string | null };

  /** The fact service as the app builds it, with the browser proof the test chooses. */
  const factsWith = (readsOrigin: boolean) => createFactService({ db: ctx.db, log: silentLog, browsers: { readsOrigin: async () => readsOrigin }, connectTasks: ctx.services.connectTasks });

  /** The lead reads the clicks and records them. The reading is a week old, so the range check passes. */
  const leadRecords = async (readsOrigin: boolean, runId?: string) => {
    const [lead] = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    const measure = (await ctx.services.facts.listMeasures(companyId, seoTask.businessFunctionId!)).find((one) => one.source === "browser");
    await factsWith(readsOrigin).recordReading(companyId, { measureKey: measure!.key, taskId: null, workProductId: null, sampleSize: null, value: 631, readAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString() }, { kind: "agent", id: lead!.id, runId });
  };

  beforeEach(async () => {
    const other = (await createCompany(ctx, { name: "Search Co", slug: "search-co" })).id;
    companyId = other;
    const made = await ctx.services.solutions.instantiate(companyId, "automate-seo-strategy", { name: "", variables: {}, harness: { kind: "fake", model: null } }, actor);
    const [row] = await ctx.db.select().from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.setupSlotKey, "search-console")));
    seoTask = { id: row!.id, businessFunctionId: made.businessFunctionId };
  });

  it("closes the setup task when a reading comes through the tool's sign-in", async () => {
    await leadRecords(true);
    expect(await statusOf(seoTask.id)).toBe("done");
    const [row] = await ctx.db.select({ resolution: tasks.resolution }).from(tasks).where(eq(tasks.id, seoTask.id));
    expect(row?.resolution).toBe("Read Google Search Console through the signed-in browser.");
  });

  it("preserves the reading run on the automatically recorded setup answer", async () => {
    const [lead] = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    const run = await startRun(ctx, companyId, lead!.id, null);
    await leadRecords(true, run.id);
    expect(await statusOf(seoTask.id)).toBe("done");
    const [answer] = await ctx.db.select().from(documents).where(and(eq(documents.companyId, companyId), eq(documents.key, "answers")));
    const [saved] = await ctx.db.select().from(documentRevisions).where(eq(documentRevisions.id, answer!.currentRevisionId!));
    expect(saved).toMatchObject({ authorKind: "agent", authorId: lead!.id, runId: run.id });
  });

  it("closes the setup task when a tool call through the connector returned the number", async () => {
    const [lead] = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    const measure = (await ctx.services.facts.listMeasures(companyId, seoTask.businessFunctionId!)).find((one) => one.source === "browser");
    await ctx.db.insert(toolInvocations).values({ id: newId(), companyId, toolName: "search_analytics_query", agentId: lead!.id, status: "succeeded", argumentsHash: "none", readingEvidence: { from: ["search_analytics_query", "Google Search Console"], numbers: [631] } });
    // The ctx fact service holds the real browser proof, and the agent has no browser open.
    await ctx.services.facts.recordReading(companyId, { measureKey: measure!.key, taskId: null, workProductId: null, sampleSize: null, value: 631, readAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString() }, { kind: "agent", id: lead!.id });
    expect(await statusOf(seoTask.id)).toBe("done");
    const [row] = await ctx.db.select({ resolution: tasks.resolution }).from(tasks).where(eq(tasks.id, seoTask.id));
    expect(row?.resolution).toBe("Read Google Search Console through its connector.");
  });

  it("keeps the reading when the close fails", async () => {
    const [lead] = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    const measure = (await ctx.services.facts.listMeasures(companyId, seoTask.businessFunctionId!)).find((one) => one.source === "browser");
    const failing = createFactService({ db: ctx.db, log: silentLog, browsers: { readsOrigin: async () => true }, connectTasks: { readThroughWithin: async (executor) => { await executor.execute(sql`select 1/0`); } } });
    const fact = await failing.recordReading(companyId, { measureKey: measure!.key, taskId: null, workProductId: null, sampleSize: null, value: 631, readAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString() }, { kind: "agent", id: lead!.id });
    expect(await ctx.services.facts.listFacts(companyId, measure!.id)).toHaveLength(1);
    expect(fact.source).toBe("browser");
    expect(await statusOf(seoTask.id)).toBe("todo");
  });

  it("leaves the setup task open when the reading is only the agent's word", async () => {
    await leadRecords(false);
    expect(await statusOf(seoTask.id)).toBe("todo");
  });
});
