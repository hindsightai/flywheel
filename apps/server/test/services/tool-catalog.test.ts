import { eq } from "drizzle-orm";
import { agents, taskInteractions, toolAuditEvents, toolCatalogEntries, toolConnections, toolPermissions } from "@hindsight-os/db";
import { aConnection, aGrantedCatalog, aPolicy, createBusinessFunctionWithNoGuardrails, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { setPermission } from "../../src/services/tool-permissions";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

describe("the catalog", () => {
  it("refreshes from the connection and names each tool for the harness", async () => {
    const { company, connection } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [
      { name: "search_pages", description: "Search pages", inputSchema: { type: "object", properties: { q: { type: "string" } } } },
      { name: "create_page", description: "Create a page", inputSchema: { type: "object" }, annotations: { readOnlyHint: false, destructiveHint: false } },
    ]);
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    expect(await res.json()).toEqual({ added: 2, changed: 0, removed: 0, total: 2 });
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog`)).json()) as {
      items: Array<{ name: string; toolName: string; riskLevel: string; versionHash: string }>;
    };
    expect(list.items.map((e) => e.name).sort()).toEqual(["notion__create_page", "notion__search_pages"]);
    expect(list.items.find((e) => e.toolName === "search_pages")!.riskLevel).toBe("read");
    expect(list.items.find((e) => e.toolName === "create_page")!.riskLevel).toBe("write");
    expect(list.items.every((e) => /^[0-9a-f]{64}$/.test(e.versionHash))).toBe(true);
  });

  it("classifies a destructive tool from its own annotation, and a write from its name when there is none", async () => {
    const { company, connection } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [
      { name: "delete_page", description: "", inputSchema: {}, annotations: { destructiveHint: true } },
      { name: "update_page", description: "", inputSchema: {} },
      { name: "get_page", description: "", inputSchema: {} },
    ]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    const byName = Object.fromEntries(
      (
        (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog`)).json()) as {
          items: Array<{ toolName: string; riskLevel: string }>;
        }
      ).items.map((e) => [e.toolName, e.riskLevel]),
    );
    expect(byName).toEqual({ delete_page: "destructive", update_page: "write", get_page: "read" });
  });

  it("a second refresh reports what changed and what went away, and a removed tool is kept as removed, not deleted", async () => {
    const { company, connection } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [
      { name: "a", description: "one", inputSchema: {} },
      { name: "b", description: "", inputSchema: {} },
    ]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    ctx.fakeMcp.serve(connection.id, [{ name: "a", description: "one, changed", inputSchema: {} }]);
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    expect(await res.json()).toEqual({ added: 0, changed: 1, removed: 1, total: 1 });
    const all = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog?status=all`)).json()) as {
      items: Array<{ toolName: string; status: string }>;
    };
    expect(all.items.find((e) => e.toolName === "b")!.status).toBe("removed");
  });

  it("a connection that cannot be reached is degraded with the reason, and refuses to pretend its catalog is current", async () => {
    const { company, connection } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.failConnect(connection.id, "ECONNREFUSED");
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    expect(res.status).toBe(502);
    const read = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections/${connection.id}`)).json()) as {
      health: string;
      healthMessage: string;
      catalogRefreshedAt: string | null;
    };
    expect(read.health).toBe("failed");
    expect(read.healthMessage).toContain("ECONNREFUSED");
    expect(read.catalogRefreshedAt).toBeNull();
  });

  it("a connection whose required credential is missing says missing_secret rather than failing a call later", async () => {
    const { company, connection } = await aConnection(ctx, { credentialKeys: ["NOTION_TOKEN"] });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/health-check`, {});
    expect((await res.json()).health).toBe("missing_secret");
  });
});

const catalogOf = async (connectionId: string) => Object.fromEntries((await ctx.db.select().from(toolCatalogEntries).where(eq(toolCatalogEntries.connectionId, connectionId))).map((row) => [row.toolName, row]));
const refresh = (companyId: string, connectionId: string) => ctx.request("POST", `/api/v1/companies/${companyId}/tool-connections/${connectionId}/catalog/refresh`, {});

describe("a refresh derives the label of each tool", () => {
  it("gives a row stored as destructive its derived label when the tool now says it does not delete, with the same version hash", async () => {
    const { company, connection } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [{ name: "update_page", description: "", inputSchema: {}, annotations: { destructiveHint: true } }]);
    await refresh(company.id, connection.id);
    const before = (await catalogOf(connection.id)).update_page!;
    expect(before.riskLevel).toBe("destructive");
    ctx.fakeMcp.serve(connection.id, [{ name: "update_page", description: "", inputSchema: {}, annotations: { destructiveHint: false } }]);
    expect(await (await refresh(company.id, connection.id)).json()).toEqual({ added: 0, changed: 0, removed: 0, total: 1 });
    expect((await catalogOf(connection.id)).update_page).toMatchObject({ riskLevel: "write", versionHash: before.versionHash, annotations: { destructiveHint: false } });
  });

  it("writes the annotations of each tool, and an empty object for a tool that has none", async () => {
    const { company, connection } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [
      { name: "search_pages", description: "", inputSchema: {}, annotations: { readOnlyHint: true } },
      { name: "create_page", description: "", inputSchema: {} },
    ]);
    await refresh(company.id, connection.id);
    const rows = await catalogOf(connection.id);
    expect(rows.search_pages!.annotations).toEqual({ readOnlyHint: true });
    expect(rows.create_page!.annotations).toEqual({});
  });

  it("writes no permission row when a refresh changes a label", async () => {
    const { company, connection } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [{ name: "update_page", description: "", inputSchema: {} }]);
    await refresh(company.id, connection.id);
    await ctx.db.update(toolCatalogEntries).set({ riskLevel: "destructive" }).where(eq(toolCatalogEntries.connectionId, connection.id));
    await refresh(company.id, connection.id);
    expect((await catalogOf(connection.id)).update_page!.riskLevel).toBe("write");
    expect(await ctx.db.select().from(toolPermissions).where(eq(toolPermissions.companyId, company.id))).toHaveLength(0);
  });

  it("writes one audit event with the tool, the old label and the new label when a refresh changes a label", async () => {
    const { company, connection } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [{ name: "update_page", description: "", inputSchema: {} }]);
    await refresh(company.id, connection.id);
    await ctx.db.update(toolCatalogEntries).set({ riskLevel: "destructive" }).where(eq(toolCatalogEntries.connectionId, connection.id));
    await refresh(company.id, connection.id);
    // A refresh that changes no label writes no event.
    await refresh(company.id, connection.id);
    const events = (await ctx.db.select().from(toolAuditEvents).where(eq(toolAuditEvents.companyId, company.id))).filter((row) => row.type === "label_changed");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ connectionId: connection.id, toolName: "update_page", outcome: "success", details: { from: "destructive", to: "write" } });
  });
});

describe("the start phase of the catalog", () => {
  /**
   * A catalog as an old version stored it: no annotations, and update_sheet labelled destructive. The connection now
   * says that update_sheet does not delete. The default of each tool is Allow, so a test that needs a waiting call
   * sets the tool to Ask me first.
   */
  async function anOldCatalog() {
    const built = await aGrantedCatalog(ctx, ["update_sheet", "list_rows"], { defaultAction: "allow", withRun: true });
    const team = await createTeam(ctx, built.company.id);
    await createBusinessFunctionWithNoGuardrails(ctx, built.company.id, { teamId: team.id, name: "docs", slug: "docs", traits: { reviewableOutput: true, hasStages: false, owedToAPerson: false }, deliverableTypes: [] });
    await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, built.agent.id));
    await ctx.db.update(toolCatalogEntries).set({ annotations: null }).where(eq(toolCatalogEntries.connectionId, built.connection.id));
    await ctx.db.update(toolCatalogEntries).set({ riskLevel: "destructive" }).where(eq(toolCatalogEntries.name, "notion__update_sheet"));
    serveNow(built.connection.id, false);
    ctx.fakeMcp.answer("update_sheet", { ok: true });
    const call = (name: string, args: Record<string, unknown> = {}) => ctx.request("POST", `/api/v1/agents/me/tools/notion__${name}/call`, { arguments: args }, built.key);
    return { ...built, call };
  }
  /** What the connection says now. list_rows has no annotations: the refresh stores {}, so the next start does not read it again. */
  const serveNow = (connectionId: string, deletes: boolean) =>
    ctx.fakeMcp.serve(connectionId, [
      { name: "update_sheet", description: "", inputSchema: { type: "object" }, annotations: { destructiveHint: deletes } },
      { name: "list_rows", description: "", inputSchema: { type: "object" } },
    ]);
  const requestsOf = async (companyId: string) => (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => row.kind === "approve");

  /** The person sets the tool to Allow for every team while the call waits. Writing the row lets nothing go. */
  const personAllows = (companyId: string, connectionId: string, toolName: string) => setPermission(ctx.db, { companyId, businessFunctionId: null, connectionId, toolName, permission: "allow", setBy: { kind: "person", id: null } });
  /** The person sets the tool to Ask me first for every team, so a call of it waits. */
  const personAsks = (companyId: string, connectionId: string, toolName: string) => setPermission(ctx.db, { companyId, businessFunctionId: null, connectionId, toolName, permission: "ask", setBy: { kind: "person", id: null } });

  it("refreshes a connection whose rows have no annotations, and lets go a call that waits though its default is Allow now", async () => {
    const { company, connection, call } = await anOldCatalog();
    // An old version held the call by a default that asked first. This test holds it by a row, then deletes the row.
    await personAsks(company.id, connection.id, "update_sheet");
    expect(await (await call("update_sheet", { id: "s-1" })).json()).toMatchObject({ status: "awaiting_approval" });
    await ctx.db.delete(toolPermissions).where(eq(toolPermissions.companyId, company.id));
    const opened = ctx.fakeMcp.opened.length;

    // The default of update_sheet is Allow. The person connected the tool, so the call runs.
    expect(await ctx.services.toolCatalogStart.run()).toEqual({ refreshed: 1, failed: 0, released: 1 });
    // One session for the refresh, and one for the call.
    expect(ctx.fakeMcp.opened.length - opened).toBeGreaterThanOrEqual(1);
    const rows = await catalogOf(connection.id);
    expect(rows.update_sheet).toMatchObject({ riskLevel: "write", annotations: { destructiveHint: false } });
    expect(rows.list_rows!.annotations).toEqual({});
    expect(ctx.fakeMcp.calls.map((one) => one.name)).toEqual(["update_sheet"]);
    expect((await requestsOf(company.id)).map((row) => row.status)).toEqual(["accepted"]);
  });

  it("lets go a waiting call when the Ask me first row that held it is gone, and keeps a call that a row still holds", async () => {
    const { company, connection, call } = await anOldCatalog();
    await ctx.services.toolCatalogStart.run();
    ctx.fakeMcp.answer("list_rows", { ok: true });
    // An old migration wrote Ask me first for both tools. Both calls wait on a card that names the migration.
    for (const toolName of ["update_sheet", "list_rows"]) {
      await setPermission(ctx.db, { companyId: company.id, businessFunctionId: null, connectionId: connection.id, toolName, permission: "ask", setBy: { kind: "migration", id: null } });
    }
    expect(await (await call("update_sheet", { id: "s-1" })).json()).toMatchObject({ status: "awaiting_approval" });
    expect(await (await call("list_rows")).json()).toMatchObject({ status: "awaiting_approval" });
    const held = await requestsOf(company.id);
    expect(held.map((row) => (row.payload as { call?: { permission?: { source?: string } } }).call?.permission?.source)).toEqual(["migration", "migration"]);

    // 0111 deletes the row of update_sheet. The row of list_rows stays in this test, so its call still asks.
    await ctx.db.delete(toolPermissions).where(eq(toolPermissions.toolName, "update_sheet"));
    expect(await ctx.services.toolCatalogStart.run()).toEqual({ refreshed: 0, failed: 0, released: 1 });
    expect(ctx.fakeMcp.calls.map((one) => one.name)).toEqual(["update_sheet"]);
    expect((await requestsOf(company.id)).map((row) => row.status).sort()).toEqual(["accepted", "pending"]);

    // A second start lets go nothing new.
    expect(await ctx.services.toolCatalogStart.run()).toEqual({ refreshed: 0, failed: 0, released: 0 });
    expect(ctx.fakeMcp.calls).toHaveLength(1);
  });

  it("lets go a waiting call whose tool the person set to Allow while it waited", async () => {
    const { company, connection, call } = await anOldCatalog();
    await personAsks(company.id, connection.id, "update_sheet");
    expect(await (await call("update_sheet", { id: "s-1" })).json()).toMatchObject({ status: "awaiting_approval" });
    await personAllows(company.id, connection.id, "update_sheet");

    expect(await ctx.services.toolCatalogStart.run()).toEqual({ refreshed: 1, failed: 0, released: 1 });
    expect(ctx.fakeMcp.calls.map((one) => one.name)).toEqual(["update_sheet"]);
    expect((await requestsOf(company.id)).map((row) => row.status)).toEqual(["accepted"]);
  });

  it("keeps a call waiting that the person allowed when its rate limit is used up", async () => {
    const { company, connection, call } = await anOldCatalog();
    ctx.fakeMcp.answer("list_rows", { ok: true });
    await aPolicy(ctx, company.id, { name: "One call a day", policyType: "rate_limit", selector: {}, config: { limit: 1, windowKind: "day", scope: "agent" } });
    await personAsks(company.id, connection.id, "update_sheet");
    expect(await (await call("update_sheet", { id: "s-1" })).json()).toMatchObject({ status: "awaiting_approval" });
    // The call of another tool uses up the limit after the first call waits.
    expect(await (await call("list_rows")).json()).toMatchObject({ status: "ok" });
    await personAllows(company.id, connection.id, "update_sheet");

    expect(await ctx.services.toolCatalogStart.run()).toMatchObject({ released: 0 });
    expect(ctx.fakeMcp.calls.map((one) => one.name)).toEqual(["list_rows"]);
    expect((await requestsOf(company.id)).map((row) => row.status)).toEqual(["pending"]);
  });

  it("a second start refreshes nothing and lets go nothing new", async () => {
    const { company, connection, call } = await anOldCatalog();
    await personAsks(company.id, connection.id, "update_sheet");
    expect(await (await call("update_sheet", { id: "s-1" })).json()).toMatchObject({ status: "awaiting_approval" });
    await personAllows(company.id, connection.id, "update_sheet");
    await ctx.services.toolCatalogStart.run();
    const opened = ctx.fakeMcp.opened.length;
    const calls = ctx.fakeMcp.calls.length;

    expect(await ctx.services.toolCatalogStart.run()).toEqual({ refreshed: 0, failed: 0, released: 0 });
    expect(ctx.fakeMcp.opened.length).toBe(opened);
    expect(ctx.fakeMcp.calls.length).toBe(calls);
    expect((await requestsOf(company.id)).map((row) => row.status)).toEqual(["accepted"]);
  });

  it("keeps a call waiting that its permission still asks about", async () => {
    const { company, connection, call } = await anOldCatalog();
    await personAsks(company.id, connection.id, "update_sheet");
    expect(await (await call("update_sheet", { id: "s-1" })).json()).toMatchObject({ status: "awaiting_approval" });
    expect(await ctx.services.toolCatalogStart.run()).toEqual({ refreshed: 1, failed: 0, released: 0 });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect((await requestsOf(company.id)).map((row) => row.status)).toEqual(["pending"]);
  });

  it("logs a refresh that fails and goes on to the waiting calls", async () => {
    const { company, connection, call } = await anOldCatalog();
    await personAsks(company.id, connection.id, "update_sheet");
    expect(await (await call("update_sheet", { id: "s-1" })).json()).toMatchObject({ status: "awaiting_approval" });
    ctx.fakeMcp.failConnect(connection.id, "ECONNREFUSED");
    expect(await ctx.services.toolCatalogStart.run()).toEqual({ refreshed: 0, failed: 1, released: 0 });
    expect((await requestsOf(company.id)).map((row) => row.status)).toEqual(["pending"]);
  });

  it("does not open a connection that is turned off, or one whose only rows with no annotations are removed tools", async () => {
    const off = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(off.connection.id, [{ name: "a", description: "", inputSchema: {} }]);
    await refresh(off.company.id, off.connection.id);
    await ctx.db.update(toolCatalogEntries).set({ annotations: null }).where(eq(toolCatalogEntries.connectionId, off.connection.id));
    await ctx.db.update(toolConnections).set({ enabled: false }).where(eq(toolConnections.id, off.connection.id));
    const gone = await aConnection(ctx, { companyId: off.company.id, applicationKey: "linear", connectionName: "Linear" });
    ctx.fakeMcp.serve(gone.connection.id, [{ name: "a", description: "", inputSchema: {} }, { name: "b", description: "", inputSchema: {} }]);
    await refresh(gone.company.id, gone.connection.id);
    await ctx.db.update(toolCatalogEntries).set({ annotations: null }).where(eq(toolCatalogEntries.connectionId, gone.connection.id));
    ctx.fakeMcp.serve(gone.connection.id, [{ name: "a", description: "", inputSchema: {} }]);
    await refresh(gone.company.id, gone.connection.id);
    const opened = ctx.fakeMcp.opened.length;
    expect(await ctx.services.toolCatalogStart.run()).toEqual({ refreshed: 0, failed: 0, released: 0 });
    expect(ctx.fakeMcp.opened.length).toBe(opened);
  });
});
