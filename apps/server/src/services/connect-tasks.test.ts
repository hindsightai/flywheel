import { and, eq, isNull, sql } from "drizzle-orm";
import { accessRequests, agents, newId, tasks, toolInvocations } from "@hindsight-os/db";
import type { Actor } from "@hindsight-os/shared";
import { createCompany } from "../test/fixtures";
import { createTestContext, silentLog, type TestContext } from "../test/harness";
import { createFactService } from "./facts";

let ctx: TestContext;
let companyId: string;
let actor: Actor;
let task: { id: string; businessFunctionId: string | null; description: string };

beforeAll(async () => {
  // Its own database: one pick is one long transaction that holds the company row lock.
  ctx = await createTestContext({}, { databaseSuffix: "connecttasks" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  actor = { kind: "user", id: ctx.operator.id };
  await ctx.services.solutions.instantiate(companyId, "publish-long-form-content", { name: "", variables: {}, harness: { kind: "fake", model: null } }, actor);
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

  it("closes the connect task when its tool connects through a connector", async () => {
    await ctx.services.connectTasks.connectedWithin(ctx.db, companyId, "googleanalytics", actor);
    expect(await statusOf(task.id)).toBe("done");
  });

  /**
   * Setup raises a sign-in request for each connect task. The task closed through Composio, and Connectors still
   * asked for the same tool under "What your agents asked for", beside the same tool marked Connected.
   */
  it("settles the task's sign-in request when the tool connects another way", async () => {
    const signIn = async () => (await ctx.db.select().from(accessRequests).where(eq(accessRequests.taskId, task.id)))[0];
    expect((await signIn())?.status).toBe("pending");
    await ctx.services.connectTasks.connectedWithin(ctx.db, companyId, "googleanalytics", actor);
    expect((await signIn())?.status).toBe("connected");
  });

  it("leaves the task open when the person picked another tool of the kind", async () => {
    await ctx.services.connectTasks.pick(companyId, task.id, { identity: "plausibleanalytics" }, actor);
    await ctx.services.connectTasks.connectedWithin(ctx.db, companyId, "googleanalytics", actor);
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

describe("a reading through a tool", () => {
  let seoTask: { id: string; businessFunctionId: string | null };

  /** The fact service as the app builds it, with the browser proof the test chooses. */
  const factsWith = (readsOrigin: boolean) => createFactService({ db: ctx.db, log: silentLog, browsers: { readsOrigin: async () => readsOrigin }, connectTasks: ctx.services.connectTasks });

  /** The lead reads the clicks and records them. The reading is a week old, so the range check passes. */
  const leadRecords = async (readsOrigin: boolean) => {
    const [lead] = await ctx.db.select().from(agents).where(eq(agents.companyId, companyId));
    const measure = (await ctx.services.facts.listMeasures(companyId, seoTask.businessFunctionId!)).find((one) => one.source === "browser");
    await factsWith(readsOrigin).recordReading(companyId, { measureKey: measure!.key, taskId: null, workProductId: null, sampleSize: null, value: 631, readAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString() }, { kind: "agent", id: lead!.id });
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
