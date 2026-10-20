import { aConnection } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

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
