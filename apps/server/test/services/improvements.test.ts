import { and, eq } from "drizzle-orm";
import { agentWakeupRequests, agentApiKeys, businessFunctions, newId, taskInteractions, tasks, toolApplications, toolConnections } from "@hindsightai/db";
import type { Actor, SolutionInstantiated } from "@hindsightai/shared";
import { planTaskIdWithin } from "../../src/services/getting-started";
import { generateAgentKey } from "../../src/auth/agent-keys";
import { boundAgent, createCompany, startRun } from "../support/fixtures";
import { createLegacyWorkflowContext, type TestContext } from "../support/harness";
import { setupRequestsOf } from "../support/setup-requests";

/**
 * Part 1, Task 6: ways to do better, and the lead's suggestion.
 *
 * An optional connect task and an ask that does not block hold nothing. They are listed as ways to do better. The
 * lead raises a tool the entry does not ask for with suggest_connection.
 */

let ctx: TestContext;
let companyId: string;
let person: Actor;
let made: SolutionInstantiated;
let leadId: string;

beforeAll(async () => {
  // Legacy fixture for plan-first catalog contracts and provisioning.
  ctx = await createLegacyWorkflowContext({}, { databaseSuffix: "improvements" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  person = { kind: "user", id: ctx.operator.id };
  made = await ctx.services.solutions.instantiate(companyId, "automate-seo-strategy", { name: "", variables: {}, harness: { kind: "fake", model: null } }, person);
  const [fn] = await ctx.db.select({ leadAgentId: businessFunctions.leadAgentId }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
  leadId = fn!.leadAgentId!;
});
afterAll(() => ctx.close());

const improvements = () => ctx.services.improvements.list(companyId, made.businessFunctionId);
const suggest = (input: Record<string, unknown>) =>
  ctx.services.improvements.suggestConnection(companyId, leadId, { businessFunctionId: made.businessFunctionId, why: "I estimated volume for 40 terms from web search.", cost: "40 terms have no volume figure.", ...input });

/** A tool connection of this organization, inserted straight in. The test reads the guard, not how a tool connects. */
async function aConnectedTool(key: string, name: string): Promise<void> {
  const applicationId = newId();
  await ctx.db.insert(toolApplications).values({ id: applicationId, companyId, key, name, description: "", type: "mcp_http", status: "active" });
  await ctx.db.insert(toolConnections).values({ id: newId(), companyId, applicationId, name, transport: "mcp_http", status: "active", enabled: true });
}

/** The person says "Not now" on an optional connect task: the existing decline of its request. */
async function decline(taskId: string): Promise<void> {
  const [row] = await ctx.db.select().from(taskInteractions).where(and(eq(taskInteractions.taskId, taskId), eq(taskInteractions.status, "pending")));
  await ctx.services.interactions.reject(companyId, row!.id, { reason: "Not now." }, person);
}

describe("ways to do better", () => {
  it("lists the open optional connect task of the function, with what it unlocks and the fallback", async () => {
    const list = await improvements();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      kind: "connection",
      label: "Search Console",
      connectorKind: "search-performance",
      unlocks: "Real clicks and positions for every query and page.",
      fallback: "The team estimates positions from web search and reads the site's own pages.",
      why: null,
      cost: null,
    });
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, list[0]!.taskId));
    expect(list[0]!.identifier).toBe(task!.identifier);
    expect(task!.setupOptional).toBe(true);
  });

  it("does not list the blocking ask, and does not list a task that closed", async () => {
    const owed = await setupRequestsOf(ctx, companyId, made.businessFunctionId);
    expect((await improvements()).map((item) => item.label)).not.toContain("Which site do we optimize?");
    const connect = owed.find(({ task }) => task.setupSlotKey === "search-console")!;
    await decline(connect.task.id);
    expect(await improvements()).toEqual([]);
  });

  it("lists an open job that does not block as an ask", async () => {
    const other = await ctx.services.solutions.instantiate(companyId, "process-vendor-invoices", { name: "", variables: {}, harness: { kind: "fake", model: null } }, person);
    const list = await ctx.services.improvements.list(companyId, other.businessFunctionId);
    const ask = list.find((item) => item.kind === "ask");
    expect(ask).toMatchObject({ label: "Sign in to the bank and set up the payment run", connectorKind: null });
  });

  it("lists every function's improvements for the organization", async () => {
    await ctx.services.solutions.instantiate(companyId, "process-vendor-invoices", { name: "", variables: {}, harness: { kind: "fake", model: null } }, person);
    const all = await ctx.services.improvements.listForCompany(companyId);
    expect(new Set(all.map((item) => item.businessFunctionId)).size).toBe(2);
  });
});

describe("suggest_connection", () => {
  it("makes an optional connect task from the entry's suggested slot, with the lead's reason and cost", async () => {
    const made2 = await suggest({ slotKey: "keyword-data" });
    expect(made2).toMatchObject({ kind: "connection", label: "Keyword research", connectorKind: "keyword-research", why: "I estimated volume for 40 terms from web search.", cost: "40 terms have no volume figure." });
    const [task] = await ctx.db.select().from(tasks).where(eq(tasks.id, made2.taskId));
    expect(task).toMatchObject({ setupSlotKey: "keyword-data", setupOptional: true, assigneeId: null, status: "todo" });
    expect(task!.setupSlot).toMatchObject({ key: "keyword-data", kind: "keyword-research" });
    expect(task!.description).toContain("40 terms have no volume figure.");
    const [request] = await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.taskId, task!.id));
    expect(request!.payload).toMatchObject({ setup: true, optional: true, why: "I estimated volume for 40 terms from web search.", cost: "40 terms have no volume figure." });
    expect((await improvements()).map((item) => item.label).sort()).toEqual(["Keyword research", "Search Console"]);
  });

  it("makes a connect task from a kind the entry does not name, with what it unlocks from the reason", async () => {
    const raised = await suggest({ kind: "crm" });
    expect(raised).toMatchObject({ kind: "connection", connectorKind: "crm", unlocks: "I estimated volume for 40 terms from web search." });
    const view = await ctx.services.connectTasks.view(companyId, raised.taskId);
    expect(view).toMatchObject({ taskId: raised.taskId, optional: true });
    expect(view.tools.kind).toBe("crm");
    const box = `/api/v1/companies/${companyId}/mailbox/conversations`;
    const list = await (await ctx.request("GET", box)).json();
    const item = list.items.find((entry: { sourceTaskId: string }) => entry.sourceTaskId === raised.taskId);
    const detail = await (await ctx.request("GET", box + "/" + item.id)).json();
    expect(detail.messages[0].body).toBe([raised.why, raised.cost].join("\n\n"));
    expect(item.needsAction).toBe(false);
    const wakes = await ctx.db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.companyId, companyId));
    expect(wakes.some(w => JSON.stringify(w.payload?.legacyRequests ?? []).includes(raised.taskId))).toBe(false);
  });

  it("picks the tool the lead names first, and refuses a tool the kind does not list", async () => {
    const raised = await suggest({ kind: "code", tool: "github" });
    const view = await ctx.services.connectTasks.view(companyId, raised.taskId);
    expect(view).toMatchObject({ suggested: "github", picked: null });
    await expect(suggest({ kind: "crm", tool: "github" })).rejects.toMatchObject({ status: 400 });
  });

  it("uses the entry's slot of that kind when the lead names the kind", async () => {
    const raised = await suggest({ kind: "keyword-research" });
    expect(raised).toMatchObject({ label: "Keyword research", fallback: "The team estimates demand from web search and Search Console impressions." });
  });

  it("refuses while an open task asks for the same kind", async () => {
    await suggest({ slotKey: "keyword-data" });
    await expect(suggest({ kind: "keyword-research" })).rejects.toMatchObject({ status: 409, code: "already_suggested" });
    // Search Console is asked for at install, and is still open.
    await expect(suggest({ kind: "search-performance" })).rejects.toMatchObject({ status: 409, code: "already_suggested" });
  });

  it("refuses for 30 days after the person declined the same kind, and names the day the guard ends", async () => {
    const first = await suggest({ slotKey: "keyword-data" });
    await decline(first.taskId);
    const refused = await suggest({ kind: "keyword-research" }).catch((err: unknown) => err);
    expect(refused).toMatchObject({ status: 409, code: "dismissed_recently" });
    const until = (refused as { details: { until: string } }).details.until;
    const days = (new Date(until).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThanOrEqual(30);
    expect((refused as Error).message).toContain(until.slice(0, 10));
  });

  it("asks again once 30 days have passed since the decline", async () => {
    const first = await suggest({ slotKey: "keyword-data" });
    await decline(first.taskId);
    await ctx.db.update(taskInteractions).set({ resolvedAt: new Date(Date.now() - 31 * 86_400_000) }).where(eq(taskInteractions.taskId, first.taskId));
    await expect(suggest({ slotKey: "keyword-data" })).resolves.toMatchObject({ label: "Keyword research" });
  });

  it("applies the guard to a declined recommended slot of the same kind", async () => {
    const connect = (await setupRequestsOf(ctx, companyId, made.businessFunctionId)).find(({ task }) => task.setupSlotKey === "search-console")!;
    await decline(connect.task.id);
    await expect(suggest({ kind: "search-performance" })).rejects.toMatchObject({ status: 409, code: "dismissed_recently" });
  });

  it("refuses a kind the organization already has a tool of", async () => {
    await aConnectedTool("semrush", "Semrush");
    await expect(suggest({ slotKey: "keyword-data" })).rejects.toMatchObject({ status: 409, code: "already_connected" });
  });

  it("refuses a slot key the entry does not name", async () => {
    await expect(suggest({ slotKey: "no-such-slot" })).rejects.toMatchObject({ status: 400 });
  });

  it("does not hold the function and does not wait on the person", async () => {
    // Nothing blocks the start: the lead finds the site.
    await suggest({ slotKey: "keyword-data" });
    const [fn] = await ctx.db.select({ status: businessFunctions.status }).from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    expect(fn!.status).toBe("running");
    const queue = await (await ctx.request("GET", `/api/v1/companies/${companyId}/waiting`)).json();
    expect((queue.groups as { businessFunctionId: string }[]).find((group) => group.businessFunctionId === made.businessFunctionId)).toBeUndefined();
  });

  it("closes the raised task when a tool of the kind connects", async () => {
    const raised = await suggest({ slotKey: "keyword-data" });
    await ctx.services.connectTasks.connectedWithin(ctx.db, companyId, "semrush", person, "organization");
    const [task] = await ctx.db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, raised.taskId));
    expect(task!.status).toBe("done");
  });
});

describe("the routes", () => {
  async function leadAuth(taskId: string | null = null) {
    const generated = generateAgentKey();
    await ctx.db.insert(agentApiKeys).values({ id: newId(), companyId, agentId: leadId, name: "run", purpose: "run", keyPrefix: generated.prefix, keyHash: generated.hash, claims: ["*"] });
    const run = await startRun(ctx, companyId, leadId, taskId);
    return boundAgent(generated.token, run.id);
  }

  it("keeps future tool suggestions in the first plan without preventing a later suggestion", async () => {
    const [fn] = await ctx.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
    const taskId = await planTaskIdWithin(ctx.db, companyId, fn!);
    expect(taskId).toBeTruthy();
    const auth = await leadAuth(taskId);
    const send = () => ctx.request("POST", "/api/v1/agents/me/connection-suggestions", {
      businessFunctionId: made.businessFunctionId, slotKey: "keyword-data", why: "Missing data.", cost: "No volume figures.",
    }, auth);
    const deferred = await send();
    expect(deferred.status).toBe(409);
    expect((await deferred.json()).error.code).toBe("planning_optional_connection");
    await ctx.db.update(businessFunctions).set({ planAcceptedAt: new Date() }).where(eq(businessFunctions.id, made.businessFunctionId));
    expect((await send()).status).toBe(201);
  });

  it("suggest_connection makes the task on the agent route, and the 409 names the code", async () => {
    const auth = await leadAuth();
    const body = { businessFunctionId: made.businessFunctionId, slotKey: "keyword-data", why: "No volume figures.", cost: "40 terms have no volume figure." };
    const created = await ctx.request("POST", "/api/v1/agents/me/connection-suggestions", body, auth);
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ label: "Keyword research" });
    const again = await ctx.request("POST", "/api/v1/agents/me/connection-suggestions", body, auth);
    expect(again.status).toBe(409);
    expect((await again.json()).error.code).toBe("already_suggested");
  });

  it("refuses a suggestion with no reason, or with both a slot and a kind", async () => {
    const auth = await leadAuth();
    const bad = await ctx.request("POST", "/api/v1/agents/me/connection-suggestions", { businessFunctionId: made.businessFunctionId, slotKey: "keyword-data", why: "", cost: "x" }, auth);
    expect(bad.status).toBe(400);
    const both = await ctx.request("POST", "/api/v1/agents/me/connection-suggestions", { businessFunctionId: made.businessFunctionId, slotKey: "keyword-data", kind: "crm", why: "x", cost: "x" }, auth);
    expect(both.status).toBe(400);
  });

  it("lists the function's improvements and the organization's", async () => {
    const fn = await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${made.businessFunctionId}/improvements`);
    expect(fn.status).toBe(200);
    expect((await fn.json()).items.map((item: { label: string }) => item.label)).toEqual(["Search Console"]);
    const all = await ctx.request("GET", `/api/v1/companies/${companyId}/improvements`);
    expect(all.status).toBe(200);
    expect((await all.json()).items).toHaveLength(1);
  });
});
