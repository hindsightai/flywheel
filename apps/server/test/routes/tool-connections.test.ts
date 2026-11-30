import { aConnection, createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

describe("applications and connections", () => {
  it("creates an application and refuses a second with the same key", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-applications`, { key: "notion", name: "Notion", type: "mcp_http" })).status).toBe(201);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-applications`, { key: "notion", name: "Notion again", type: "mcp_http" })).status).toBe(409);
  });

  it("deleting an application with a connection is refused, and names what still uses it", async () => {
    const { company, application } = await aConnection(ctx);
    const res = await ctx.request("DELETE", `/api/v1/companies/${company.id}/tool-applications/${application.id}`);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { details: { connections: 1 } } });
  });

  it("a connection names its credential keys and never carries a value in or out", async () => {
    const { company, application } = await aConnection(ctx);
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections`, {
      applicationId: application.id,
      name: "Notion (second)",
      transport: "mcp_http",
      config: { url: "https://mcp.example.com" },
      credentialKeys: ["NOTION_TOKEN"],
      credentialValue: "leaked",
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain("leaked");
    expect(body).toMatchObject({ credentialKeys: ["NOTION_TOKEN"], status: "draft", enabled: false });
  });

  it("a local stdio connection must name a template, because there is nothing to start without one", async () => {
    const { company, application } = await aConnection(ctx);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections`, { applicationId: application.id, name: "Local", transport: "local_stdio", config: {} })).status).toBe(400);
  });

  it("grants are per organization or per agent, and the same agent cannot be granted twice", async () => {
    const { company, connection, agent } = await aConnection(ctx);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "organization" })).status).toBe(201);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "agent", agentId: agent.id })).status).toBe(201);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "agent", agentId: agent.id })).status).toBe(409);
  });

  it("a grant may be delegated to one more agent, and revoking the grant takes the delegation with it", async () => {
    const { company, connection, agent, otherAgent } = await aConnection(ctx);
    const grant = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "agent", agentId: agent.id })).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants/${grant.id}/delegations`, { agentId: otherAgent.id })).status).toBe(201);
    await ctx.request("DELETE", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants/${grant.id}`);
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`)).json()) as { items: unknown[] };
    expect(list.items).toHaveLength(0);
  });

  it("granting a write connection to a reviewed agent is refused with one plain sentence", async () => {
    const { company, connection, agent } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [{ name: "create_page", description: "", inputSchema: {} }]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
      preset: "low_trust_review",
      boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] },
    });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "agent", agentId: agent.id });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      error: { code: "low_trust_write_tool", message: "An agent under review cannot be given a tool that writes: Notion (team) can change things outside this organization." },
    });
  });

  it("the same connection with only read tools may be granted to a reviewed agent", async () => {
    const { company, connection, agent } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [{ name: "search_pages", description: "", inputSchema: {} }]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
      preset: "low_trust_review",
      boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] },
    });
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "agent", agentId: agent.id })).status).toBe(201);
  });
});

describe("the catalog patch", () => {
  it("refuses a risk label, because the label is derived, and still takes a status and a quarantine reason", async () => {
    const { company, connection } = await aConnection(ctx, { applicationKey: "notion" });
    ctx.fakeMcp.serve(connection.id, [{ name: "create_page", description: "", inputSchema: {} }]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog`)).json()) as { items: Array<{ id: string }> };
    const path = `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/${list.items[0]!.id}`;
    expect((await ctx.request("PATCH", path, { riskLevel: "read" })).status).toBe(400);
    const res = await ctx.request("PATCH", path, { status: "quarantined", quarantineReason: "It sends mail." });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ riskLevel: "write", status: "quarantined", quarantineReason: "It sends mail." });
  });
});
