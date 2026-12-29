import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createAgentMcpServer } from "@hindsightai/agent-mcp";
import { businessFunctions, facts, kpis, measures, northStars, teams, newId } from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { RUN_A_YOUTUBE_CHANNEL, type DashboardLayout, type DashboardWidget } from "@hindsightai/shared";
import { initializeDashboardLayout } from "../../src/services/dashboard-layout";
import { boundAgent, startRun } from "../support/fixtures";
import { setUpArticleStages } from "../support/article-stages";

import { createLegacyWorkflowContext } from "../support/harness";

// The saved channel dashboard and metric definitions predate assignment delivery.
const t = setUpArticleStages(createLegacyWorkflowContext);
const route = (id: string) => `/api/v1/companies/${t.companyId}/business-functions/${id}/dashboard-layout`;
const read = async (id: string): Promise<DashboardLayout> => {
  const response = await t.ctx.request("GET", route(id));
  expect(response.status).toBe(200);
  return response.json();
};
const install = async (key: string) => {
  const r = await t.ctx.request("POST", `/api/v1/companies/${t.companyId}/solutions/${key}/instantiate`, {});
  expect(r.status).toBe(201);
  return (await r.json()).businessFunctionId as string;
};

it("follows the active goal when its measure was added after the original proposal", async () => {
  const scope = { companyId: t.companyId, businessFunctionId: t.functionId };
  for (const key of ["processed", "retained"]) {
    await t.ctx.db.insert(measures).values({ ...scope, id: newId(), key, name: key, source: "agent", unit: "count" });
  }
  await t.ctx.db.insert(northStars).values({
    ...scope, id: newId(), statement: "Keep more customers", measureKey: "retained", status: "active",
  });
  const layout = await read(t.functionId);
  expect(layout.available.metrics.filter((m) => m.primary).map((m) => m.key)).toEqual(["retained"]);
  expect(layout.definition.widgets.find((w) => w.id === "primary")).toMatchObject({ title: "retained" });
});

it("installs and restores catalog suggestions, keeps edits after a rename, and scopes unavailable references", async () => {
  const video = await install("run-a-youtube-channel");
  const finance = await install("order-to-cash");
  const layout = await read(video);
  expect(layout.definition.sections[0]).toMatchObject({ kind: "tabs", defaultTab: "overview" });
  expect(layout.definition.widgets.find((w) => w.id === "daily")).toMatchObject({ kind: "trend", chart: "bar" });
  expect(layout.definition.widgets.find((w) => w.id === "published")).toMatchObject({
    columns: Array(4).fill({ kind: "metric", series: expect.any(Object) }),
  });
  expect(layout.issues).toEqual([]);
  const other = await read(finance);
  expect(other.definition.widgets[0]).toMatchObject({ kind: "inventory", filter: "all" });
  const [fn] = await t.ctx.db
    .update(businessFunctions)
    .set({ dashboardDefinition: null, dashboardRevision: 0 })
    .where(eq(businessFunctions.id, video))
    .returning();
  await t.ctx.db.update(teams).set({ name: "Custom production" }).where(eq(teams.id, fn!.teamId));
  expect((await read(video)).definition).toEqual(layout.definition);
  const invalid = await t.ctx.request("PUT", route(finance), {
    reason: "Review cross-function references",
    expectedRevision: other.revision,
    definition: layout.definition,
  });
  expect(invalid.status).toBe(400);
  const definition = {
    ...layout.definition,
    widgets: layout.definition.widgets.map((w) => (w.kind === "trend" ? { ...w, chart: "line" as const } : w)),
  };
  const edited = await t.ctx.request("PUT", route(video), {
    reason: "Compare the daily trend",
    expectedRevision: layout.revision,
    definition,
  });
  expect(edited.status).toBe(200);
  await t.ctx.db.transaction((tx) => initializeDashboardLayout(tx, t.companyId, video, RUN_A_YOUTUBE_CHANNEL.dashboard!));
  expect(await read(video)).toMatchObject({ revision: layout.revision + 1, definition });
  expect(await read(finance)).toEqual(other);
});

it("reads, edits and reloads a custom dashboard through the lead's MCP session", async () => {
  await t.ctx.db.update(businessFunctions).set({ leadAgentId: t.writer.id }).where(eq(businessFunctions.id, t.functionId));
  await t.ctx.db.insert(measures).values({
    id: newId(),
    companyId: t.companyId,
    businessFunctionId: t.functionId,
    key: "daily-tickets",
    name: "Daily tickets",
    source: "agent",
    unit: "count",
  });
  await t.articleStages();
  const { openedTask } = await t.anArticle();
  const run = await startRun(t.ctx, t.companyId, t.writer.id, openedTask!.id);
  const token = (a: { id: string }) => (a as { apiKey?: { token: string } }).apiKey!.token;
  const server = createAgentMcpServer(
    {
      apiUrl: "http://flywheel.test",
      companyId: t.companyId,
      apiKey: token(t.writer),
      agentId: t.writer.id,
      runId: run.id,
      taskId: openedTask!.id,
    },
    async (input, init) => t.ctx.app.request(String(input), init),
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "dashboard-test", version: "1" });
  await server.connect(b);
  await client.connect(a);
  const call = async (name: string, args: Record<string, unknown>) => {
    const reply = await client.callTool({ name: "flywheel_" + name, arguments: { businessFunctionId: t.functionId, ...args } });
    const result = JSON.parse((reply.content as { text: string }[])[0]!.text);
    expect(reply.isError, JSON.stringify(result)).not.toBe(true);
    return result as DashboardLayout;
  };
  try {
    const before = await call("read_dashboard_layout", {});
    const inventory = before.definition.widgets.find((w) => w.kind === "inventory" && w.typeId === t.articleTypeId)!;
    const widgets: DashboardWidget[] = before.definition.widgets.map((w) => (w.kind === "trend" ? { ...w, chart: "bar" } : w));
    const definition = {
      ...before.definition,
      widgets,
      sections: [{ kind: "widgets" as const, id: "results", widgetIds: widgets.map((w) => w.id) }],
    };
    const bars = await call("update_dashboard_layout", { definition, reason: "Show daily volume", expectedRevision: before.revision });
    const changed = {
      ...definition,
      widgets: widgets.map((w) =>
        w.kind === "trend"
          ? { ...w, chart: "line" as const }
          : w.kind === "inventory" && w.id === inventory.id
            ? { ...w, view: "cards" as const, cardLink: "published_work" as const, columns: [{ kind: "field" as const, key: "term" }] }
            : w,
      ),
      sections: [{ ...definition.sections[0]!, widgetIds: [...definition.sections[0]!.widgetIds].reverse() }],
    };
    const other = await install("order-to-cash");
    const otherLayout = await read(other);
    const factsBefore = await t.ctx.db.select().from(facts);
    const kpisBefore = await t.ctx.db.select().from(kpis);
    await call("update_dashboard_layout", { definition: changed, expectedRevision: bars.revision, reason: "Put work first" });
    expect((await call("read_dashboard_layout", {})).definition).toEqual(changed);
    expect(await t.ctx.db.select().from(facts)).toEqual(factsBefore);
    expect(await t.ctx.db.select().from(kpis)).toEqual(kpisBefore);
    const input = { definition: changed, expectedRevision: bars.revision + 1, reason: "Review chart" };
    const concurrent = await Promise.all(
      [1, 2].map(() => t.ctx.request("PUT", route(t.functionId), input, boundAgent(token(t.writer), run.id))),
    );
    expect(concurrent.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await t.ctx.request("PUT", route(other), input, boundAgent(token(t.writer), run.id))).status).toBe(403);
    expect(await read(other)).toEqual(otherLayout);
    const editorRun = await startRun(t.ctx, t.companyId, t.editor.id, null);
    expect((await t.ctx.request("PUT", route(t.functionId), input, boundAgent(token(t.editor), editorRun.id))).status).toBe(403);
  } finally {
    await client.close();
    await server.close();
  }
});

it("rejects incompatible chart axes and item subjects, and isolates a retired inventory column on read", async () => {
  const installed = await install("run-a-youtube-channel");
  const layout = await read(installed);
  const metric = (key: string) => layout.available.metrics.find((m) => m.key === key)!.ref;
  const trend = layout.definition.widgets.find((w): w is Extract<DashboardWidget, { kind: "trend" }> => w.kind === "trend")!;
  const send = (widget: DashboardWidget) =>
    t.ctx.request("PUT", route(installed), {
      expectedRevision: layout.revision,
      reason: "Check bindings",
      definition: { ...layout.definition, widgets: layout.definition.widgets.map((w) => (w.id === widget.id ? widget : w)) },
    });
  expect((await send({ ...trend, series: [metric("video-views")] })).status).toBe(400);
  expect((await send({ ...trend, series: [metric("first-week-video-views"), metric("channel-daily-views")] })).status).toBe(400);
  const inventory = layout.definition.widgets.find((w): w is Extract<DashboardWidget, { kind: "inventory" }> => w.kind === "inventory")!;
  expect((await send({ ...inventory, columns: [{ kind: "field", key: "uninstalled" }] })).status).toBe(400);
  expect((await send({ ...inventory, columns: [{ kind: "metric", series: metric("channel-daily-views") }] })).status).toBe(400);

  // Remove a KPI referenced only by the second column. A lead can inspect and repair that cell independently.
  const removed = inventory.columns[1]!;
  if (removed.kind !== "metric") throw Error("Expected a declared metric");
  await t.ctx.db.delete(kpis).where(eq(kpis.id, removed.series.id));
  const after = await read(installed);
  expect(after.definition).toEqual(layout.definition);
  expect(after.issues).toEqual([{ widgetId: inventory.id, column: 1, message: expect.stringContaining(removed.series.id) }]);
});

it("validates currency and reporting windows before sharing an axis across custom metrics", async () => {
  const createMetric = async (key: string, currency: string, windowDays: number) => {
    const measureId = newId();
    const id = newId();
    await t.ctx.db.insert(measures).values({
      id: measureId,
      companyId: t.companyId,
      businessFunctionId: t.functionId,
      key,
      name: key,
      unit: "money_cents",
      source: "agent",
      meaning: { question: key, subject: "function", reading: "period_total" },
    });
    await t.ctx.db.insert(kpis).values({
      id,
      companyId: t.companyId,
      businessFunctionId: t.functionId,
      measureId,
      key,
      name: key,
      windowDays,
      calculation: { kind: "period_sum", timezone: "UTC", currency, unit: "money_cents" },
    });
    return { kind: "kpi" as const, id };
  };
  const usd = await createMetric("usd-week", "USD", 7);
  const eur = await createMetric("eur-week", "EUR", 7);
  const month = await createMetric("usd-month", "USD", 30);
  const compatible = await createMetric("usd-renewals", "USD", 7);
  const layout = await read(t.functionId);
  const put = (series: (typeof usd)[]) =>
    t.ctx.request("PUT", route(t.functionId), {
      reason: "Compare revenue sources",
      expectedRevision: layout.revision,
      definition: {
        width: "reading",
        sections: [{ kind: "widgets", id: "results", widgetIds: ["revenue"] }],
        widgets: [{ kind: "trend", id: "revenue", title: "Weekly revenue", chart: "line", periodDays: 30, periodOptions: [30], series }],
      },
    });
  expect((await put([usd, eur])).status).toBe(400);
  expect((await put([usd, month])).status).toBe(400);
  expect((await put([usd, compatible])).status).toBe(200);
});

it("uses the current definition of the default series and keeps its history selectable", async () => {
  const scope = { companyId: t.companyId, businessFunctionId: t.functionId, source: "agent" as const, unit: "count" as const };
  const original = newId();
  const second = newId();
  for (const [key, id, predecessorMeasureId] of [
    ["original", original, null], ["other", newId(), null],
    ["second", second, original], ["current", newId(), second],
  ] as const) {
    await t.ctx.db.insert(measures).values({ ...scope, id, key, name: key, predecessorMeasureId });
  }
  const layout = await read(t.functionId);
  expect(layout.available.metrics.filter(m => m.primary).map(m => m.key)).toEqual(["current"]);
  expect(layout.available.metrics.map(m => m.key)).toContain("original");
  expect(layout.definition.widgets.find(w => w.id === "primary")).toMatchObject({ title: "current" });
});
