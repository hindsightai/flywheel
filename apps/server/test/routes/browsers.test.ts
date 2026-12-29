import { browserSessions, businessFunctions, tasks } from "@hindsightai/db";
import type { TaskBrowser, ToolConnection } from "@hindsightai/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BrowserUseRequest } from "../../src/services/browser-use-cloud";
import { aProfile, boundAgent, createBusinessFunction, createTask, createTeam, hireAgent, startRun } from "../support/fixtures";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Browsers, part 1: Browser Use Cloud behind a direct connection; seven tools for the agent, a live view and
 * three controls for the person, and a cost that lands in the ledger. The suite is the provider.
 */
interface FakeRun { id: string; sessionId: string; status: string; result: string | null; cost: number; events: Array<{ id: number; type: string; data: Record<string, unknown> }>; body: Record<string, unknown> }
interface FakeBrowser { id: string; sessionId: string; status: "active" | "stopped"; liveUrl: string; cdpUrl: string; timeoutAt: string }

function fakeBrowserUse() {
  const runs = new Map<string, FakeRun>();
  const browsers = new Map<string, FakeBrowser>();
  const calls: Array<{ method: string; path: string; key: string | undefined; body: unknown }> = [];
  let n = 0;
  const id = (prefix: string) => `${prefix}-${String(++n).padStart(4, "0")}`.padEnd(36, "0");
  let liveUrl = (b: string) => `https://live.browser-use.com/view/${b}?token=viewer-secret-${b}`;
  const state = {
    runs, browsers, calls,
    profiles: [{ id: "profile-work", name: "Work" }, { id: "profile-personal", name: "Personal" }],
    refuseKey: false,
    setLiveUrl(fn: (b: string) => string) { liveUrl = fn; },
    finish(runId: string, result: string, cost: number, status = "completed") {
      const run = runs.get(runId)!;
      run.status = status; run.result = result; run.cost = cost;
      run.events.push({ id: run.events.length + 1, type: "done", data: { message: "All done" } });
    },
    progress(runId: string, message: string) {
      const run = runs.get(runId)!;
      run.events.push({ id: run.events.length + 1, type: "step", data: { message } });
    },
    request: (async (url, init) => {
      const u = new URL(url);
      const path = u.pathname.replace(/^\/api\/v4/, "") + u.search;
      const body = init.body ? JSON.parse(init.body) : undefined;
      calls.push({ method: init.method, path, key: init.headers["X-Browser-Use-API-Key"], body });
      const json = (status: number, value: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(value) });
      if (state.refuseKey || init.headers["X-Browser-Use-API-Key"] !== "bu_test_key_1") return json(401, { detail: "bad key" });
      if (init.method === "POST" && path === "/runs") {
        const sessionId = typeof body.sessionId === "string" ? body.sessionId : id("sess");
        const run: FakeRun = { id: id("run"), sessionId, status: "running", result: null, cost: 0, events: [], body };
        runs.set(run.id, run);
        if (![...browsers.values()].some((b) => b.sessionId === sessionId && b.status === "active")) {
          const b = id("brw");
          browsers.set(b, { id: b, sessionId, status: "active", liveUrl: liveUrl(b), cdpUrl: `wss://${b}.cdp.browser-use.com`, timeoutAt: new Date(Date.now() + 3600_000).toISOString() });
        }
        return json(201, { id: run.id, sessionId, status: "queued", model: "bu-1" });
      }
      let m = path.match(/^\/runs\/([^/?]+)\/status$/);
      if (m) return json(200, { status: runs.get(m[1]!)?.status ?? "failed" });
      m = path.match(/^\/runs\/([^/?]+)\/events\?after=(\d+)/);
      if (m) { const run = runs.get(m[1]!)!; const after = Number(m[2]); return json(200, { events: run.events.filter((e) => e.id > after), hasMore: false }); }
      m = path.match(/^\/runs\/([^/?]+)\/cancel$/);
      if (m) { const run = runs.get(m[1]!)!; run.status = "cancelled"; return json(200, {}); }
      m = path.match(/^\/runs\/([^/?]+)$/);
      if (m) { const run = runs.get(m[1]!)!; return json(200, { status: run.status, result: run.result, totalCostUsd: run.cost, model: "bu-1" }); }
      m = path.match(/^\/browsers\?agentSessionId=([^&]+)/);
      if (m) return json(200, { items: [...browsers.values()].filter((b) => b.sessionId === m![1]).map((b) => ({ id: b.id, status: b.status, agentSessionId: b.sessionId, liveUrl: b.liveUrl, cdpUrl: b.cdpUrl, timeoutAt: b.timeoutAt })) });
      m = path.match(/^\/browsers\/([^/?]+)$/);
      if (m && init.method === "GET") { const b = browsers.get(m[1]!); return b ? json(200, { id: b.id, status: b.status, agentSessionId: b.sessionId, liveUrl: b.liveUrl, cdpUrl: b.cdpUrl, timeoutAt: b.timeoutAt }) : json(404, {}); }
      if (m && init.method === "PATCH") { const b = browsers.get(m[1]!)!; b.status = "stopped"; return json(200, {}); }
      if (path.startsWith("/profiles")) return json(200, { items: state.profiles });
      return json(404, { detail: `no route ${init.method} ${path}` });
    }) as BrowserUseRequest,
  };
  return state;
}

const provider = fakeBrowserUse();
const cdpCalls: Array<{ url: string; method: string; params: Record<string, unknown> }> = [];
let ctx: TestContext;
let companyId: string;
let connection: ToolConnection;
let agent: { id: string; apiKey: { token: string } };
let task: { id: string };
let key: Record<string, string>;

beforeAll(async () => {
  ctx = await createTestContext({ publicUrl: "https://flywheel.test" }, { databaseSuffix: "browsers", browserRequest: provider.request, browserCdp: async (url, method, params) => { cdpCalls.push({ url: url.href, method, params }); return {}; } });
}, 120_000);
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ctx.reset();
  provider.runs.clear(); provider.browsers.clear(); provider.calls.length = 0; provider.refuseKey = false; cdpCalls.length = 0;
  provider.setLiveUrl((b) => `https://live.browser-use.com/view/${b}?token=viewer-secret-${b}`);
  companyId = (await createCompany(ctx)).id;
  // The way a person does it: paste the key on the Browser Use card.
  const res = await ctx.request("POST", `/api/v1/companies/${companyId}/connectors/browseruse/connect`, { method: "api_key", values: { apiKey: "bu_test_key_1" } });
  if (res.status !== 200) throw new Error(`connect: ${res.status} ${await res.text()}`);
  connection = ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections`)).json()).items as ToolConnection[]).find((row) => row.applicationKey === "browser_use")!;
  agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Operator" })) as typeof agent;
  await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${agent.id}/trust`, { extraClaims: ["tools:read", "tools:use"] });
  await aProfile(ctx, companyId, { key: "browsing", name: "Browsing", defaultAction: "allow" }, { bindTo: agent.id });
  await ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/grants`, { kind: "organization" });
  task = (await createTask(ctx, companyId, { title: "Renew the domain", assignee: { kind: "agent", id: agent.id } })) as { id: string };
  const run = await startRun(ctx, companyId, agent.id, task.id);
  key = boundAgent(agent.apiKey.token, run.id);
});

const call = async (name: string, args: Record<string, unknown> = {}) => (await (await ctx.request("POST", `/api/v1/agents/me/tools/browser_use__${name}/call`, { arguments: args }, key)).json()) as { status: string; message?: string; result: Record<string, unknown> | null };
const list = async (): Promise<TaskBrowser[]> => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers`)).json()).items;
const sweep = (at = new Date()) => ctx.services.browsers.sweep(at);
/** Every session is due now: the sweep otherwise waits out its five-second poll interval. */
const due = () => ctx.db.update(browserSessions).set({ nextPollAt: new Date(0) });

describe("the connection", () => {
  it("offers the seven browser tools through the catalogue, with the rules in their descriptions, and never the key", async () => {
    const catalog = (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/catalog`)).json()).items as Array<{ toolName: string; riskLevel: string }>;
    expect(catalog.map((t) => t.toolName).sort()).toEqual(["browser_cancel", "browser_continue", "browser_end", "browser_profiles", "browser_sessions", "browser_start", "browser_status"]);
    // Closing a browser Flywheel runs deletes nothing outside it, so no rule holds it, the same as browser_cancel.
    expect(catalog.find((t) => t.toolName === "browser_end")!.riskLevel).toBe("read");
    const mine = (await (await ctx.request("GET", "/api/v1/agents/me/tools", undefined, key)).json()).items as Array<{ name: string; description: string }>;
    const start = mine.find((t) => t.name === "browser_use__browser_start")!;
    expect(start.description).toContain("Never ask for keys");
    expect(JSON.stringify(mine)).not.toContain("bu_test_key_1");
    expect(connection).toMatchObject({ transport: "rest_api", health: "healthy", config: { url: "https://api.browser-use.com/api/v4" } });
    // The key went to the provider, from the vault, once, to prove itself.
    expect(provider.calls[0]).toMatchObject({ method: "GET", path: "/profiles?pageSize=1&pageNumber=1", key: "bu_test_key_1" });
  });
});

describe("the agent", () => {
  it("starts a run and gets a session to poll; the same requestId never starts a second paid run", async () => {
    const started = await call("browser_start", { task: "Renew example.com at the registrar", requestId: "req-1" });
    expect(started.status, started.message).toBe("ok");
    expect(started.result).toMatchObject({ status: "running", runStatus: "queued", costCents: 0 });
    const sessionId = started.result!.sessionId as string;
    const post = provider.calls.find((c) => c.method === "POST" && c.path === "/runs")!;
    expect(post.key).toBe("bu_test_key_1");
    expect(post.body).toMatchObject({ task: "Renew example.com at the registrar", browserSettings: { record: false, allowResizing: true } });
    expect(post.body).not.toHaveProperty("maxCostUsd");
    const again = await call("browser_start", { task: "Renew example.com at the registrar", requestId: "req-1" });
    expect(again.result!.sessionId).toBe(sessionId);
    expect(provider.calls.filter((c) => c.method === "POST" && c.path === "/runs")).toHaveLength(1);
    expect((await call("browser_sessions")).result).toMatchObject({ sessions: [{ sessionId }] });
    // The answer names nothing of the provider's: no browser id, no address.
    expect(JSON.stringify(started.result)).not.toMatch(/brw-|live\.browser-use|sess-/);
  });

  it("sees progress, then the result and the cost, and the cost is on the task's ledger", async () => {
    const { sessionId } = (await call("browser_start", { task: "Find the renewal page" })).result as { sessionId: string };
    const runId = [...provider.runs.keys()][0]!;
    provider.progress(runId, "Opened https://live.browser-use.com/view/x?token=leak and the registrar's page");
    await sweep();
    let status = (await call("browser_status", { sessionId })).result as Record<string, unknown>;
    expect(status).toMatchObject({ status: "running", runStatus: "running" });
    expect(status.progress).toBe("Opened [browser address] and the registrar's page");
    provider.finish(runId, "Renewed for a year. Confirmation 4471.", 0.42);
    await sweep();
    status = (await call("browser_status", { sessionId })).result as Record<string, unknown>;
    expect(status).toMatchObject({ status: "idle", runStatus: "completed", result: "Renewed for a year. Confirmation 4471.", costCents: 42 });
    expect(status.idleDeadline).toBeTruthy();
    const cost = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/cost`)).json();
    expect(cost.costCents).toBe(42);
    const breakdown = await (await ctx.request("GET", `/api/v1/companies/${companyId}/costs/breakdown?by=provider`)).json();
    expect(JSON.stringify(breakdown)).toContain("browser_use_cloud");
    // A second sweep books nothing twice.
    await sweep();
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/cost`)).json()).costCents).toBe(42);
  });

  it("continues an idle session in the same browser, is refused while a run is going, and can cancel or end", async () => {
    const { sessionId } = (await call("browser_start", { task: "Sign in" })).result as { sessionId: string };
    const busy = await call("browser_continue", { sessionId, task: "Now renew" });
    expect(busy.status).toBe("failed");
    expect(busy.message).toContain("busy");
    const first = [...provider.runs.values()][0]!;
    provider.finish(first.id, "Signed in", 0.1);
    await sweep();
    const cont = await call("browser_continue", { sessionId, task: "Now renew" });
    expect(cont.status, cont.message).toBe("ok");
    expect(cont.result).toMatchObject({ sessionId, status: "running" });
    const second = [...provider.runs.values()][1]!;
    expect(second.sessionId).toBe(first.sessionId);
    expect(second.body).not.toHaveProperty("profileId");
    // Cancel keeps the browser; end closes it.
    const cancelled = await call("browser_cancel", { sessionId });
    expect(cancelled.result).toMatchObject({ status: "stopping" });
    expect(second.status).toBe("cancelled");
    await sweep();
    expect((await call("browser_status", { sessionId })).result).toMatchObject({ status: "idle", runStatus: "cancelled" });
    const ended = await call("browser_end", { sessionId });
    expect(ended.result).toMatchObject({ status: "closed" });
    expect([...provider.browsers.values()].every((b) => b.status === "stopped")).toBe(true);
    expect((await call("browser_continue", { sessionId, task: "More" })).status).toBe("failed");
  });

  it("may only open a profile the connection allows, and the smaller of the two caps travels to the provider", async () => {
    const settings = await ctx.request("PUT", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-settings`, { allowedProfileIds: ["profile-work"], maxCostUsd: 2 });
    expect(settings.status).toBe(200);
    expect(await settings.json()).toEqual({ allowedProfileIds: ["profile-work"], maxCostUsd: 2, view: "page" });
    expect((await call("browser_profiles")).result).toEqual({ profiles: [{ id: "profile-work", name: "Work" }] });
    const refused = await call("browser_start", { task: "x", profileId: "profile-personal" });
    expect(refused.status).toBe("failed");
    expect(refused.message).toContain("not one this connection allows");
    const ok = await call("browser_start", { task: "x", profileId: "profile-work", maxCostUsd: 5 });
    expect(ok.status, ok.message).toBe("ok");
    expect([...provider.runs.values()][0]!.body).toMatchObject({ maxCostUsd: 2, browserSettings: { profileId: "profile-work" } });
    const all = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-profiles`)).json();
    expect(all.items.map((p: { id: string }) => p.id)).toEqual(["profile-work", "profile-personal"]);
  });

  it("lists no hosted profile to a function that signs in apart, refuses one, and opens a browser of its own", async () => {
    await ctx.request("PUT", `/api/v1/companies/${companyId}/tool-connections/${connection.id}/browser-settings`, { allowedProfileIds: ["profile-work"], maxCostUsd: 2 });
    // The task names no function. The agent's team has one, and that function signs in apart.
    const team = await createTeam(ctx, companyId, { name: "Second channel", slug: "second-channel", agentIds: [agent.id] });
    const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Second channel", slug: "second-channel", deliverableTypes: [{ key: "video", label: "Video", isDeliverable: true, fields: [] }] });
    await ctx.db.update(businessFunctions).set({ signsInApart: true }).where(eq(businessFunctions.id, fn.id));
    expect((await call("browser_profiles")).result).toEqual({ profiles: [] });
    const refused = await call("browser_start", { task: "x", profileId: "profile-work" });
    expect(refused.status).toBe("failed");
    expect(refused.message).toContain("signs in apart");
    const ok = await call("browser_start", { task: "x" });
    expect(ok.status, ok.message).toBe("ok");
    expect([...provider.runs.values()][0]!.body).not.toHaveProperty("browserSettings.profileId");
    const [row] = await ctx.db.select().from(browserSessions).where(eq(browserSessions.id, (ok.result as { sessionId: string }).sessionId));
    expect(row!.businessFunctionId).toBe(fn.id);
  });

  it("another agent on the task cannot see or drive the session", async () => {
    const { sessionId } = (await call("browser_start", { task: "x" })).result as { sessionId: string };
    const other = (await hireAgent(ctx, companyId, { role: "engineer", name: "Other" })) as typeof agent;
    await ctx.request("PATCH", `/api/v1/companies/${companyId}/agents/${other.id}/trust`, { extraClaims: ["tools:read", "tools:use"] });
    await aProfile(ctx, companyId, { key: "browsing2", name: "Browsing 2", defaultAction: "allow" }, { bindTo: other.id });
    // Even after reassignment, the previous agent retains ownership of its session.
    await ctx.db.update(tasks).set({ assigneeId: other.id }).where(eq(tasks.id, task.id));
    const run = await startRun(ctx, companyId, other.id, task.id);
    const otherKey = boundAgent(other.apiKey.token, run.id);
    const res = (await (await ctx.request("POST", "/api/v1/agents/me/tools/browser_use__browser_end/call", { arguments: { sessionId } }, otherKey)).json()) as { status: string; message?: string };
    expect(res.status).toBe("failed");
    expect(res.message).toContain("No browser session of yours");
  });

  it("a refused key fails the session with a sentence and no provider text", async () => {
    const { sessionId } = (await call("browser_start", { task: "x" })).result as { sessionId: string };
    provider.refuseKey = true;
    await sweep();
    const row = (await list())[0]!;
    expect(row.status).toBe("failed");
    expect(row.error).toBe("Browser Use refused this connection's key. Connect it again with a current key.");
    expect(JSON.stringify(await call("browser_status", { sessionId }))).not.toContain("bad key");
  });
});

describe("the person", () => {
  it("sees the browser on the task, opens the live view, and the view is never stored", async () => {
    await call("browser_start", { task: "x" });
    let rows = await list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ provider: "browser_use_cloud", status: "running", agentId: agent.id, taskId: task.id, connectionId: connection.id, keepOpen: false });
    expect(rows[0]!.id).toBe(rows[0]!.sessionId); // no browser discovered yet
    await sweep();
    rows = await list();
    expect(rows[0]!.id).not.toBe(rows[0]!.sessionId);
    expect(rows[0]!.expiresAt).toBeTruthy();
    const viewer = await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${rows[0]!.id}/viewer?viewport=laptop`);
    expect(viewer.status).toBe(200);
    expect(viewer.headers.get("cache-control")).toBe("no-store");
    const body = await viewer.json();
    expect(body.url).toMatch(/^https:\/\/live\.browser-use\.com\/view\/brw-.*token=viewer-secret-/);
    expect(body.viewport).toBe("laptop");
    // Nothing of the viewer address is in the database, the list, or the activity.
    const dump = JSON.stringify(await ctx.db.query.browserInstances.findMany());
    expect(dump).not.toContain("viewer-secret");
    expect(JSON.stringify(rows)).not.toContain("viewer-secret");
    const activity = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/activity`)).json();
    expect(JSON.stringify(activity)).not.toContain("viewer-secret");
  });

  it("refuses a live view the provider minted somewhere else, and a browser that is closed", async () => {
    provider.setLiveUrl((b) => `https://evil.example.com/view/${b}`);
    await call("browser_start", { task: "x" });
    await sweep();
    const row = (await list())[0]!;
    const viewer = await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/viewer`);
    expect(viewer.status).toBe(502);
    expect((await viewer.json()).error.message).toContain("not one this server will open");
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/control`, { action: "end" });
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/viewer`)).status).toBe(409);
  });

  it("presence keeps an idle browser open; keep open waives the clock; an unwatched one closes after ten minutes", async () => {
    const { sessionId } = (await call("browser_start", { task: "x" })).result as { sessionId: string };
    const runId = [...provider.runs.keys()][0]!;
    await sweep();
    const row = (await list())[0]!;
    // Presence on a running browser is accepted and changes nothing.
    expect(await (await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/presence`)).json()).toEqual({ accepted: true });
    expect((await list())[0]!.idleDeadline).toBeNull();
    provider.finish(runId, "done", 0);
    const t0 = new Date();
    await due();
    await sweep(t0);
    const idle = (await list())[0]!;
    expect(idle.status).toBe("idle");
    expect(new Date(idle.idleDeadline!).getTime()).toBe(t0.getTime() + 10 * 60_000);
    // A ping with the clock still nearly full changes nothing; one with a minute left restarts it from now.
    expect(await (await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/presence`)).json()).toEqual({ accepted: true });
    expect((await list())[0]!.idleDeadline).toBe(idle.idleDeadline);
    await ctx.db.update(browserSessions).set({ idleDeadline: new Date(t0.getTime() + 60_000) }).where(eq(browserSessions.id, sessionId));
    expect(await (await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/presence`)).json()).toEqual({ accepted: true });
    const renewed = (await list())[0]!;
    expect(new Date(renewed.idleDeadline!).getTime()).toBeGreaterThan(t0.getTime() + 9 * 60_000);
    // Keep open: no deadline at all, and the sweep leaves it alone for hours.
    const kept = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/control`, { action: "keep_open" })).json();
    expect(kept).toMatchObject({ keepOpen: true, idleDeadline: null });
    await due();
    await sweep(new Date(t0.getTime() + 5 * 3600_000));
    expect((await list())[0]!.status).toBe("idle");
    // A second session nobody watches is closed on time, at the provider too.
    await call("browser_end", { sessionId });
    const second = (await call("browser_start", { task: "y" })).result as { sessionId: string };
    const runId2 = [...provider.runs.keys()].at(-1)!;
    provider.finish(runId2, "done", 0);
    const s0 = new Date();
    await due();
    await sweep(s0);
    expect((await list()).find((r) => r.sessionId === second.sessionId)).toMatchObject({ status: "idle" });
    await sweep(new Date(s0.getTime() + 9 * 60_000));
    expect((await list()).find((r) => r.sessionId === second.sessionId)).toMatchObject({ status: "idle" });
    await sweep(new Date(s0.getTime() + 11 * 60_000));
    const closed = (await list()).find((r) => r.sessionId === second.sessionId)!;
    expect(closed).toMatchObject({ status: "closed", error: "Closed after ten minutes idle" });
    expect(provider.calls.filter((c) => c.method === "PATCH")).toHaveLength(2);
  });

  it("can cancel the run, and resize the browser over its own CDP address only", async () => {
    await call("browser_start", { task: "x" });
    await sweep();
    const row = (await list())[0]!;
    const resized = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/viewport`, { preset: "phone" });
    expect(resized.status).toBe(200);
    expect(cdpCalls).toEqual([{ url: expect.stringMatching(/^wss:\/\/brw-.*\.cdp\.browser-use\.com\/$/), method: "Emulation.setDeviceMetricsOverride", params: { width: 390, height: 844, deviceScaleFactor: 1, mobile: true } }]);
    await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/viewport`, { preset: "fit" });
    expect(cdpCalls.at(-1)!.method).toBe("Emulation.clearDeviceMetricsOverride");
    // A CDP address that is not the provider's own is never dialled.
    for (const b of provider.browsers.values()) b.cdpUrl = "wss://attacker.example.com";
    const bad = await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/viewport`, { preset: "phone" });
    expect(bad.status).toBe(502);
    expect(cdpCalls).toHaveLength(2);
    const cancelled = await (await ctx.request("POST", `/api/v1/companies/${companyId}/tasks/${task.id}/browsers/${row.id}/control`, { action: "cancel" })).json();
    expect(cancelled.status).toBe("stopping");
    expect([...provider.runs.values()][0]!.status).toBe("cancelled");
  });

  it("removing the connection closes every browser on it first", async () => {
    await call("browser_start", { task: "x" });
    await sweep();
    const res = await ctx.request("DELETE", `/api/v1/companies/${companyId}/tool-connections/${connection.id}`);
    expect(res.status).toBe(204);
    expect([...provider.browsers.values()].every((b) => b.status === "stopped")).toBe(true);
    // The rows go with the connection they belonged to; the cost already booked stays on the ledger.
    expect(await list()).toEqual([]);
  });
});
