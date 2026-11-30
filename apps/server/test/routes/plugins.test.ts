import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { newId, pluginConfig, pluginJobSchedules, pluginLogs, plugins } from "@hindsight-os/db";
import type { Plugin, PluginConfigValues, PluginDashboard, PluginJobRun, PluginWebhookDelivery } from "@hindsight-os/shared";
import { beforeAll, beforeEach, afterAll, describe, expect, it } from "vitest";
import { aWorkProduct, createBusinessFunction, createCompany, createTask, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * The plugin host, end to end: the shipped examples installed from their directories, each isolation rule
 * broken on purpose by a fixture plugin written for the test, and the host shown to stay standing.
 */
const here = dirname(fileURLToPath(import.meta.url));
const SDK = resolve(here, "../../../../packages/plugin-sdk/src/index.ts");

/** A plugin written to a temp directory. Its worker imports the SDK by absolute path, since no node_modules is beside it. */
function fixturePlugin(name: string, manifest: Record<string, unknown>, workerBody: string): string {
  const dir = mkdtempSync(join(tmpdir(), `hos-plugin-${name}-`));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ id: `test.${name}`, apiVersion: 1, version: "1.0.0", displayName: name, entrypoints: { worker: "./worker.mjs" }, ...manifest }));
  writeFileSync(join(dir, "worker.mjs"), `import { definePlugin, runWorker } from ${JSON.stringify(SDK)};\nrunWorker(definePlugin({ async setup(ctx) {\n${workerBody}\n} }));\n`);
  return dir;
}

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "plugins" });
}, 120_000);
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});

const api = {
  install: async (body: Record<string, unknown>): Promise<Plugin> => {
    const res = await ctx.request("POST", "/api/v1/plugins", body);
    if (res.status !== 201) throw new Error(`install failed ${res.status}: ${await res.text()}`);
    return res.json();
  },
  post: async (path: string, body?: unknown) => ctx.request("POST", path, body),
  json: async <T>(res: Response): Promise<T> => res.json() as Promise<T>,
};

async function installedAndOn(example: string): Promise<Plugin> {
  const plugin = await api.install({ example });
  const enabled = await api.post(`/api/v1/plugins/${plugin.id}/enable`);
  expect(enabled.status, await enabled.clone().text()).toBe(200);
  const forCompany = await api.post(`/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/enable`);
  expect(forCompany.status, await forCompany.clone().text()).toBe(200);
  return api.json<Plugin>(forCompany);
}

describe("the shipped examples", () => {
  it("installs, enables, runs a job, keeps state and answers the bridge", async () => {
    const examples = await api.json<{ items: { key: string }[] }>(await ctx.request("GET", "/api/v1/plugins/examples"));
    expect(examples.items.map((e) => e.key)).toEqual(["hello-dashboard", "webhook-echo"]);

    const plugin = await installedAndOn("hello-dashboard");
    expect(plugin).toMatchObject({ pluginKey: "hindsight.hello-dashboard", status: "enabled", enabledForCompany: true, workerRunning: true, hasUi: true });
    expect(plugin.jobs[0]).toMatchObject({ key: "tick", scheduled: true, describes: "Every hour" });
    expect(plugin.ui[0]?.url).toBe("/_plugins/hindsight.hello-dashboard/ui/index.html");

    // Every hook so far was acknowledged, in order, and nothing failed.
    const acks = await api.json<{ items: { event: string; companyId: string | null; ok: boolean }[] }>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}/acknowledgments`));
    expect(acks.items.map((a) => [a.event, a.companyId === companyId, a.ok])).toEqual([
      ["enable", true, true],
      ["install", false, true],
    ]);

    // Pressed twice: the state the job keeps survives between runs.
    const first = await api.json<PluginJobRun>(await api.post(`/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/jobs/tick/run`));
    expect(first).toMatchObject({ status: "succeeded", result: { n: 1 }, triggeredBy: "manual" });
    const second = await api.json<PluginJobRun>(await api.post(`/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/jobs/tick/run`));
    expect(second.result).toEqual({ n: 2 });
    const runs = await api.json<{ items: PluginJobRun[] }>(await ctx.request("GET", `/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/jobs/tick/runs`));
    expect(runs.items.map((r) => r.id)).toEqual([second.id, first.id]);

    // The bridge: data reads the state and the config; an action resets it.
    const summary = await api.json<{ result: { greeting: string; ticks: number } }>(await api.post(`/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/bridge/data`, { key: "summary", params: {} }));
    expect(summary.result).toEqual({ greeting: "Hello", ticks: 2 });
    const config = await api.json<PluginConfigValues>(await ctx.request("PUT", `/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/config`, { values: { greeting: "Hi there" } }));
    expect(config.values).toEqual({ greeting: "Hi there" });
    await ctx.request("PUT", `/api/v1/plugins/${plugin.id}/config`, { values: { shout: true } });
    const shouted = await api.json<{ result: { greeting: string } }>(await api.post(`/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/bridge/data`, { key: "summary", params: {} }));
    expect(shouted.result.greeting).toBe("HI THERE");
    await api.post(`/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/bridge/action`, { key: "reset", params: {} });
    const after = await api.json<{ result: { ticks: number } }>(await api.post(`/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/bridge/data`, { key: "summary", params: {} }));
    expect(after.result.ticks).toBe(0);

    // The health check reaches the worker; the dashboard shows the lot.
    expect(await api.json<{ status: string; message: string }>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}/health`))).toMatchObject({ status: "ok", message: "ticking", workerRunning: true });
    const dashboard = await api.json<PluginDashboard>(await ctx.request("GET", `/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/dashboard`));
    expect(dashboard.recentRuns).toHaveLength(2);
    expect(dashboard.recentLogs.some((l) => l.message === "Hello dashboard was reset." && l.data?.activity === true)).toBe(true);
  });

  it("serves the page from the plugin's own directory with a self-only policy, and nothing outside it", async () => {
    const plugin = await installedAndOn("hello-dashboard");
    const page = await ctx.app.request(`/_plugins/${plugin.pluginKey}/ui/index.html`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(await page.text()).toContain("Hello dashboard");
    expect((await ctx.app.request(`/_plugins/${plugin.pluginKey}/ui/app.js`)).headers.get("content-type")).toContain("javascript");
    expect((await ctx.app.request(`/_plugins/${plugin.pluginKey}/ui/../manifest.json`)).status).toBe(404);
    expect((await ctx.app.request(`/_plugins/${plugin.pluginKey}/ui/..%2fmanifest.json`)).status).toBe(404);
    expect((await ctx.app.request(`/_plugins/${plugin.pluginKey}/ui/nope.html`)).status).toBe(404);
    // Disabled, the page is gone too.
    await api.post(`/api/v1/plugins/${plugin.id}/disable`);
    expect((await ctx.app.request(`/_plugins/${plugin.pluginKey}/ui/index.html`)).status).toBe(404);
  });

  it("the job clock runs a due schedule once per enabled company and advances it from when it was due", async () => {
    const plugin = await installedAndOn("hello-dashboard");
    const other = (await createCompany(ctx, { name: "Beta", slug: "beta" })).id;
    await api.post(`/api/v1/companies/${other}/plugins/${plugin.pluginKey}/enable`);
    const [schedule] = await ctx.db.select().from(pluginJobSchedules).where(eq(pluginJobSchedules.pluginId, plugin.id));
    expect(schedule?.nextDueAt!.getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
    // Not due: nothing runs.
    expect(await ctx.services.plugins.sweep(new Date())).toBe(0);
    // Due an hour and a half ago: it runs once per company, and the next due time is the first future slot.
    const due = new Date(Date.now() - 90 * 60_000);
    await ctx.db.update(pluginJobSchedules).set({ nextDueAt: due }).where(eq(pluginJobSchedules.pluginId, plugin.id));
    const now = new Date();
    expect(await ctx.services.plugins.sweep(now)).toBe(2);
    const [advanced] = await ctx.db.select().from(pluginJobSchedules).where(eq(pluginJobSchedules.pluginId, plugin.id));
    expect(advanced?.nextDueAt!.getTime()).toBe(due.getTime() + 120 * 60_000);
    expect(advanced?.lastRunAt).not.toBeNull();
    const runs = await api.json<{ items: PluginJobRun[] }>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}/jobs/tick/runs`));
    expect(runs.items.map((r) => [r.triggeredBy, r.status, r.companyId])).toEqual(expect.arrayContaining([["schedule", "succeeded", companyId], ["schedule", "succeeded", other]]));
    // The sweep is a phase on the runtime tick; a tick with nothing due is harmless.
    await ctx.runtime.tick();
  });

  it("the job clock runs a schedule due with microseconds, which a Date does not keep", async () => {
    const plugin = await installedAndOn("hello-dashboard");
    await ctx.db.update(pluginJobSchedules).set({ nextDueAt: sql`now() - interval '5 minutes' + interval '0.000437 seconds'` }).where(eq(pluginJobSchedules.pluginId, plugin.id));
    const now = new Date();
    expect(await ctx.services.plugins.sweep(now)).toBe(1);
    const [advanced] = await ctx.db.select().from(pluginJobSchedules).where(eq(pluginJobSchedules.pluginId, plugin.id));
    expect(advanced?.nextDueAt!.getTime()).toBeGreaterThan(now.getTime());
  });

  it("a webhook is recorded once with how it went, reaches the plugin's own table, and the tool reads it back", async () => {
    const plugin = await installedAndOn("webhook-echo");
    expect(plugin.webhooks[0]?.url).toBe("/api/v1/plugin-webhooks/hindsight.webhook-echo/inbound");
    // The migration ran in the plugin's own schema, and nowhere else.
    const schemas = await ctx.sql<{ nspname: string }[]>`select nspname from pg_namespace where nspname like 'plugin_%'`;
    expect(schemas.map((s) => s.nspname)).toEqual([expect.stringMatching(/^plugin_hindsight_webhook_echo_[0-9a-f]{8}$/)]);
    const tables = await ctx.sql<{ table_schema: string }[]>`select table_schema from information_schema.tables where table_name = 'events'`;
    expect(tables.map((t) => t.table_schema)).toEqual([schemas[0]!.nspname]);

    // No secret set: anything posted is recorded. No bearer, no session: the door authenticates itself.
    const res = await ctx.app.request(`/api/v1/plugin-webhooks/${plugin.pluginKey}/inbound?companyId=${companyId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ hello: "world" }) });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true });

    // The secret is set per company and lands in the vault: the row keeps the key, the listing says only "set".
    const config = await api.json<PluginConfigValues>(await ctx.request("PUT", `/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/config`, { values: { "shared-secret": "hunter2" } }));
    expect(config).toEqual({ values: {}, secrets: { "shared-secret": { set: true, vaultKey: "PLUGIN_HINDSIGHT_WEBHOOK_ECHO_SHARED_SECRET" } } });
    const [row] = await ctx.db.select().from(pluginConfig).where(eq(pluginConfig.pluginId, plugin.id));
    expect(row).toMatchObject({ key: "shared-secret", value: null, secretKey: "PLUGIN_HINDSIGHT_WEBHOOK_ECHO_SHARED_SECRET" });
    expect(await ctx.services.secrets.readValue(companyId, "PLUGIN_HINDSIGHT_WEBHOOK_ECHO_SHARED_SECRET")).toBe("hunter2");
    expect(JSON.stringify(await api.json(await ctx.request("GET", `/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/config`)))).not.toContain("hunter2");
    expect(JSON.stringify(await api.json(await ctx.request("GET", `/api/v1/plugins/${plugin.id}/logs`)))).not.toContain("hunter2");

    // Signed wrong: the plugin says 401 and the delivery is `rejected`. Signed right: 202, `handled`.
    const { createHmac } = await import("node:crypto");
    const body = JSON.stringify({ hello: "again" });
    const bad = await ctx.app.request(`/api/v1/plugin-webhooks/${plugin.pluginKey}/inbound?companyId=${companyId}`, { method: "POST", headers: { "x-echo-signature": "nope" }, body });
    expect(bad.status).toBe(401);
    const good = await ctx.app.request(`/api/v1/plugin-webhooks/${plugin.pluginKey}/inbound?companyId=${companyId}`, { method: "POST", headers: { "x-echo-signature": createHmac("sha256", "hunter2").update(body).digest("hex") }, body });
    expect(good.status).toBe(202);
    const deliveries = await api.json<{ items: PluginWebhookDelivery[] }>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}/deliveries`));
    expect(deliveries.items.map((d) => [d.status, d.responseStatus, d.signatureHeaderPresent])).toEqual([
      ["handled", 202, true],
      ["rejected", 401, true],
      ["handled", 202, false],
    ]);
    // Rule 5: the rejected one stays rejected. A tick later there are still three deliveries, not four.
    await ctx.runtime.tick();
    expect((await api.json<{ items: unknown[] }>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}/deliveries`))).items).toHaveLength(3);

    // The tool, through a session the way the policy opens one: the manifest's tools, executed on the worker.
    const session = await ctx.services.plugins.openSession(companyId, plugin.pluginKey, { agentId: null, runId: null, taskId: null });
    expect(await session.listTools()).toEqual([expect.objectContaining({ name: "recent", annotations: { readOnlyHint: true, destructiveHint: false } })]);
    const rows = (await session.callTool("recent", { limit: 5 })) as { body: string }[];
    expect(rows.map((r) => r.body)).toEqual([body, JSON.stringify({ hello: "world" })]);
    // A plugin that is not on for the company is not a tool source for it.
    const other = (await createCompany(ctx, { name: "Beta", slug: "beta" })).id;
    await expect(ctx.services.plugins.openSession(other, plugin.pluginKey, { agentId: null, runId: null, taskId: null })).rejects.toThrow(/not enabled/);
    // Nor a webhook target: the public door says nothing about which.
    expect((await ctx.app.request(`/api/v1/plugin-webhooks/${plugin.pluginKey}/inbound?companyId=${other}`, { method: "POST", body: "{}" })).status).toBe(404);
    expect((await ctx.app.request(`/api/v1/plugin-webhooks/${plugin.pluginKey}/nothing?companyId=${companyId}`, { method: "POST", body: "{}" })).status).toBe(404);
  });

  it("uninstall drops the schema, removes the vault entries and the rows, and leaves the host standing", async () => {
    const plugin = await installedAndOn("webhook-echo");
    await ctx.request("PUT", `/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/config`, { values: { "shared-secret": "hunter2" } });
    expect((await ctx.request("DELETE", `/api/v1/plugins/${plugin.id}`)).status).toBe(204);
    expect(await ctx.sql`select nspname from pg_namespace where nspname like 'plugin_%'`).toHaveLength(0);
    expect(await ctx.services.secrets.readValue(companyId, "PLUGIN_HINDSIGHT_WEBHOOK_ECHO_SHARED_SECRET")).toBeNull();
    expect(await ctx.db.select().from(plugins)).toHaveLength(0);
    expect(ctx.services.plugins.runningCount()).toBe(0);
    // Installing it again starts from nothing, including its migrations.
    const again = await installedAndOn("webhook-echo");
    expect(again.status).toBe("enabled");
  });

  it("refuses a second install of the same id, a path with no manifest, and a manifest that is wrong, naming why", async () => {
    await api.install({ example: "hello-dashboard" });
    const twice = await api.post("/api/v1/plugins", { example: "hello-dashboard" });
    expect(twice.status).toBe(409);
    expect((await twice.json()).error.message).toContain("already installed");
    const empty = mkdtempSync(join(tmpdir(), "hos-empty-"));
    const nothing = await api.post("/api/v1/plugins", { path: empty });
    expect(nothing.status).toBe(400);
    expect((await nothing.json()).error.message).toContain("manifest.json");
    const bad = fixturePlugin("bad", { capabilities: ["db:own-schema"], config: [{ key: "token", label: "Token", kind: "secret" }] }, "");
    const refused = await api.post("/api/v1/plugins", { path: bad });
    expect(refused.status).toBe(400);
    expect((await refused.json()).error.message).toContain("`config.0.perCompany` a secret field is set per company");
    expect((await api.post("/api/v1/plugins", { path: "/nowhere/at/all" })).status).toBe(400);
    expect((await api.post("/api/v1/plugins", { example: "nothing" })).status).toBe(404);
  });
});

describe("isolation", () => {
  it("rule 1 through the worker: a plugin's SQL that names another schema is refused and the job says so", async () => {
    const dir = fixturePlugin(
      "reach",
      { capabilities: ["db:own-schema"], jobs: [{ key: "peek", displayName: "Peek", scope: "instance" }, { key: "own", displayName: "Own", scope: "instance" }], migrations: [{ key: "0001", sql: "create table notes (id serial primary key, body text)" }] },
      `ctx.jobs.register("peek", async () => ctx.db.query("select name from hindsight_os.companies"));
       ctx.jobs.register("own", async () => { await ctx.db.query("insert into notes (body) values ($1)", ["kept"]); return ctx.db.query("select body from notes"); });`,
    );
    const plugin = await api.install({ path: dir });
    await api.post(`/api/v1/plugins/${plugin.id}/enable`);
    const own = await api.json<PluginJobRun>(await api.post(`/api/v1/plugins/${plugin.id}/jobs/own/run`, { companyId: null }));
    expect(own).toMatchObject({ status: "succeeded", result: [{ body: "kept" }] });
    const peek = await api.json<PluginJobRun>(await api.post(`/api/v1/plugins/${plugin.id}/jobs/peek/run`, { companyId: null }));
    expect(peek.status).toBe("failed");
    expect(peek.error).toContain("may only reach its own schema; it named hindsight_os.companies");
    // The worker is still up and the plugin is not in error: a refused query is the plugin's problem, not an outage.
    expect((await api.json<Plugin>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}`))).status).toBe("enabled");
  });

  it("a host call the manifest did not declare the capability for is refused at the wire", async () => {
    const dir = fixturePlugin("greedy", { capabilities: ["config:read"], jobs: [{ key: "save", displayName: "Save", scope: "instance" }] }, `ctx.jobs.register("save", async () => ctx.state.set("x", 1, null));`);
    const plugin = await api.install({ path: dir });
    await api.post(`/api/v1/plugins/${plugin.id}/enable`);
    const run = await api.json<PluginJobRun>(await api.post(`/api/v1/plugins/${plugin.id}/jobs/save/run`, { companyId: null }));
    expect(run.status).toBe("failed");
    expect(run.error).toBe("state.set needs the state:read-write capability, which test.greedy did not declare");
  });

  /** Part 3, Task 3.6: a case is a task now. A plugin reads the tasks of a type's work products through `tasks.list`. */
  it("tasks.list filters by deliverable type and by function, and the host has no cases.list", async () => {
    const team = await createTeam(ctx, companyId);
    const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Watch competitors", slug: "watch-competitors", deliverableTypes: [{ key: "battlecard", label: "Battlecard" }] });
    await aWorkProduct(ctx, companyId, { functionId: fn.id, typeId: fn.deliverableTypes[0]!.id, title: "Mem0 card", task: {} });
    await createTask(ctx, companyId, { title: "Loose task" });
    const dir = fixturePlugin(
      "reader",
      { capabilities: ["tasks:read"], jobs: [{ key: "cards", displayName: "Cards", scope: "company" }, { key: "work", displayName: "Work", scope: "company" }, { key: "all", displayName: "All", scope: "company" }, { key: "old", displayName: "Old", scope: "company" }] },
      `ctx.jobs.register("cards", async (job) => (await ctx.host.call("tasks.list", { companyId: job.companyId, deliverableTypeId: ${JSON.stringify(fn.deliverableTypes[0]!.id)} })).items.map((t) => t.title));
ctx.jobs.register("work", async (job) => (await ctx.host.call("tasks.list", { companyId: job.companyId, businessFunctionId: ${JSON.stringify(fn.id)} })).items.map((t) => t.title));
ctx.jobs.register("all", async (job) => (await ctx.host.call("tasks.list", { companyId: job.companyId })).items.length);
ctx.jobs.register("old", async (job) => ctx.host.call("cases.list", { companyId: job.companyId }));`,
    );
    const plugin = await api.install({ path: dir });
    await api.post(`/api/v1/plugins/${plugin.id}/enable`);
    await api.post(`/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/enable`);
    const run = async (job: string) => api.json<PluginJobRun>(await api.post(`/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/jobs/${job}/run`));
    expect(await run("cards")).toMatchObject({ status: "succeeded", result: ["Mem0 card"] });
    expect(await run("work")).toMatchObject({ status: "succeeded", result: ["Mem0 card"] });
    expect(await run("all")).toMatchObject({ status: "succeeded", result: 2 });
    const old = await run("old");
    expect(old.status).toBe("failed");
    expect(old.error).toBe("The host has no method cases.list");
  });

  it("rule 3: a hook that throws marks that plugin error, in its own words, and no other plugin notices", async () => {
    const steady = await installedAndOn("hello-dashboard");
    const dir = fixturePlugin("grumpy", {}, `ctx.lifecycle.on("enable", async ({ companyId }) => { if (companyId) throw new Error("I do not like this company"); });`);
    const plugin = await api.install({ path: dir });
    expect((await api.post(`/api/v1/plugins/${plugin.id}/enable`)).status).toBe(200);
    const refused = await api.post(`/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/enable`);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.message).toBe("grumpy's enable hook failed: I do not like this company");
    const after = await api.json<Plugin>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}`));
    expect(after).toMatchObject({ status: "error", lastError: "The enable hook failed: I do not like this company" });
    const acks = await api.json<{ items: { event: string; ok: boolean; error: string | null }[] }>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}/acknowledgments`));
    expect(acks.items[0]).toMatchObject({ event: "enable", ok: false, error: "I do not like this company" });
    // The other plugin is untouched and still answers.
    const other = await api.json<Plugin>(await ctx.request("GET", `/api/v1/plugins/${steady.id}`));
    expect(other).toMatchObject({ status: "enabled", workerRunning: true });
    expect((await api.post(`/api/v1/companies/${companyId}/plugins/${steady.pluginKey}/jobs/tick/run`)).status).toBe(201);
    // Restart brings it back: the error clears when the worker comes up.
    const restarted = await api.json<Plugin>(await api.post(`/api/v1/plugins/${plugin.id}/restart`));
    expect(restarted).toMatchObject({ status: "enabled", lastError: null, workerRunning: true });
  });

  it("rule 3: a worker that dies takes only itself down; the job fails, the plugin is marked, the host answers", async () => {
    const steady = await installedAndOn("hello-dashboard");
    const dir = fixturePlugin("fragile", { jobs: [{ key: "die", displayName: "Die", scope: "instance" }] }, `ctx.jobs.register("die", async () => { process.exit(3); });`);
    const plugin = await api.install({ path: dir });
    await api.post(`/api/v1/plugins/${plugin.id}/enable`);
    const run = await api.json<PluginJobRun>(await api.post(`/api/v1/plugins/${plugin.id}/jobs/die/run`, { companyId: null }));
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/The worker exited/);
    // The exit is noticed asynchronously; give it a moment.
    await new Promise((r) => setTimeout(r, 200));
    const after = await api.json<Plugin>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}`));
    expect(after).toMatchObject({ status: "error", workerRunning: false });
    expect(after.lastError).toMatch(/exited unexpectedly \(code 3\)/);
    expect((await api.json<{ status: string }>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}/health`))).status).toBe("error");
    expect((await api.json<Plugin>(await ctx.request("GET", `/api/v1/plugins/${steady.id}`))).workerRunning).toBe(true);
  });

  it("rule 5: a delivery the handler fails is `failed` once and never tried again", async () => {
    const dir = fixturePlugin("flaky", { webhooks: [{ key: "in", displayName: "In" }] }, `ctx.webhooks.register("in", async () => { throw new Error("not today"); });`);
    const plugin = await api.install({ path: dir });
    await api.post(`/api/v1/plugins/${plugin.id}/enable`);
    await api.post(`/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/enable`);
    const res = await ctx.app.request(`/api/v1/plugin-webhooks/${plugin.pluginKey}/in`, { method: "POST", body: "x" });
    expect(res.status).toBe(500);
    await ctx.runtime.tick();
    await ctx.services.plugins.sweep(new Date());
    const deliveries = await api.json<{ items: PluginWebhookDelivery[] }>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}/deliveries`));
    expect(deliveries.items.map((d) => [d.status, d.error])).toEqual([["failed", "not today"]]);
    // Too large is refused before the worker sees it, and not recorded as a delivery.
    const big = await ctx.app.request(`/api/v1/plugin-webhooks/${plugin.pluginKey}/in`, { method: "POST", headers: { "content-length": String(2_000_000) }, body: "x" });
    expect(big.status).toBe(413);
  });

  it("rule 4: instance-scope config refuses a secret, and an unknown field, each by name", async () => {
    const plugin = await installedAndOn("webhook-echo");
    const wrongScope = await ctx.request("PUT", `/api/v1/plugins/${plugin.id}/config`, { values: { "shared-secret": "x" } });
    expect(wrongScope.status).toBe(400);
    expect((await wrongScope.json()).error.message).toBe("Shared secret is set per organization, not here");
    const unknown = await ctx.request("PUT", `/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/config`, { values: { nope: "x" } });
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).error.message).toBe("Webhook echo has no config field nope");
    // Clearing a secret removes the vault entry and the row.
    await ctx.request("PUT", `/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/config`, { values: { "shared-secret": "x" } });
    const cleared = await api.json<PluginConfigValues>(await ctx.request("PUT", `/api/v1/companies/${companyId}/plugins/${plugin.pluginKey}/config`, { values: { "shared-secret": null } }));
    expect(cleared.secrets["shared-secret"]).toEqual({ set: false, vaultKey: null });
    expect(await ctx.services.secrets.readValue(companyId, "PLUGIN_HINDSIGHT_WEBHOOK_ECHO_SHARED_SECRET")).toBeNull();
  });

  it("upgrade re-reads the manifest: a new version runs the new migration and the upgrade hook, same version is a reload", async () => {
    const dir = fixturePlugin("grows", { capabilities: ["db:own-schema"], migrations: [{ key: "0001", sql: "create table a (id int)" }] }, `ctx.lifecycle.on("upgrade", async ({ fromVersion }) => ctx.logger.info("upgraded from " + fromVersion));`);
    const plugin = await api.install({ path: dir });
    await api.post(`/api/v1/plugins/${plugin.id}/enable`);
    // Same version: a reload, no hook.
    expect((await api.json<Plugin>(await api.post(`/api/v1/plugins/${plugin.id}/upgrade`))).version).toBe("1.0.0");
    const manifest = JSON.parse((await import("node:fs")).readFileSync(join(dir, "manifest.json"), "utf8"));
    manifest.version = "1.1.0";
    manifest.migrations.push({ key: "0002", sql: "create table b (id int)" });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
    const upgraded = await api.json<Plugin>(await api.post(`/api/v1/plugins/${plugin.id}/upgrade`));
    expect(upgraded).toMatchObject({ version: "1.1.0", status: "enabled", workerRunning: true });
    const tables = await ctx.sql<{ table_name: string }[]>`select table_name from information_schema.tables where table_schema like 'plugin_test_grows%' order by table_name`;
    expect(tables.map((t) => t.table_name)).toEqual(["a", "b"]);
    const acks = await api.json<{ items: { event: string; ok: boolean }[] }>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}/acknowledgments`));
    expect(acks.items.map((a) => a.event)).toEqual(["upgrade", "install"]);
    const logs = await api.json<{ items: { message: string }[] }>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}/logs`));
    expect(logs.items.some((l) => l.message === "upgraded from 1.0.0")).toBe(true);
  });

  it("the log is capped per plugin by the sweep, and clearable", async () => {
    const dir = fixturePlugin("chatty", { jobs: [{ key: "talk", displayName: "Talk", scope: "instance" }] }, `ctx.jobs.register("talk", async () => { for (let i = 0; i < 30; i++) ctx.logger.info("line " + i); });`);
    const plugin = await api.install({ path: dir });
    await api.post(`/api/v1/plugins/${plugin.id}/enable`);
    await api.post(`/api/v1/plugins/${plugin.id}/jobs/talk/run`, { companyId: null });
    await new Promise((r) => setTimeout(r, 100));
    const before = await api.json<{ items: unknown[] }>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}/logs`));
    expect(before.items.length).toBeGreaterThanOrEqual(30);
    // 2010 lines, 2000 kept: the oldest ten go.
    await ctx.db.delete(pluginLogs).where(eq(pluginLogs.pluginId, plugin.id));
    const base = Date.now() - 100_000;
    await ctx.db.insert(pluginLogs).values(Array.from({ length: 2010 }, (_, i) => ({ id: newId(), pluginId: plugin.id, level: "info" as const, message: `line ${i}`, createdAt: new Date(base + i * 10) })));
    expect(await ctx.services.plugins.pruneLogs()).toBe(10);
    const kept = await ctx.db.select({ message: pluginLogs.message }).from(pluginLogs).where(eq(pluginLogs.pluginId, plugin.id)).orderBy(pluginLogs.createdAt);
    expect(kept).toHaveLength(2000);
    expect(kept[0]?.message).toBe("line 10");
    expect((await ctx.request("DELETE", `/api/v1/plugins/${plugin.id}/logs`)).status).toBe(204);
    expect((await api.json<{ items: unknown[] }>(await ctx.request("GET", `/api/v1/plugins/${plugin.id}/logs`))).items).toHaveLength(0);
  });
});
