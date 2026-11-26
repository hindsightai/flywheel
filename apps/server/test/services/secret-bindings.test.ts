import { and, eq } from "drizzle-orm";
import { companySecrets } from "@hindsight-os/db";
import { aConnection, bind } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

describe("secret bindings", () => {
  it("binds a key to a connection at a path, and refuses a second binding at the same path", async () => {
    const { company, connection } = await aConnection(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "n");
    const first = await ctx.request("POST", `/api/v1/companies/${company.id}/secret-bindings`, {
      key: "NOTION_TOKEN",
      targetType: "tool_connection",
      targetId: connection.id,
      configPath: "headers.Authorization",
    });
    expect(first.status).toBe(201);
    const second = await ctx.request("POST", `/api/v1/companies/${company.id}/secret-bindings`, {
      key: "NOTION_TOKEN",
      targetType: "tool_connection",
      targetId: connection.id,
      configPath: "headers.Authorization",
    });
    expect(second.status).toBe(409);
  });

  it("refuses a binding to a key the company does not have, naming the key and nothing else", async () => {
    const { company, connection } = await aConnection(ctx);
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/secret-bindings`, {
      key: "NOPE_TOKEN",
      targetType: "tool_connection",
      targetId: connection.id,
      configPath: "headers.Authorization",
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { details: { key: "NOPE_TOKEN" } } });
  });

  it("resolves the latest version by default and a pinned version when asked", async () => {
    const { company, connection } = await aConnection(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "v1-value");
    await ctx.services.secrets.rotate(company.id, "NOTION_TOKEN", "v2-value", null);
    await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    const latest = await ctx.services.secrets.resolveForTool({ companyId: company.id, connectionId: connection.id, agentId: null, runId: null, taskId: null });
    // `ResolvedCredentials` declares `missing` and `refused` as required arrays, so a `toEqual` that omits them
    // fails on the two empty ones. Name them, rather than loosening the assertion to toMatchObject: the point of
    // this test is that nothing was missing and nothing was refused.
    expect(latest).toEqual({ ok: true, values: { "headers.Authorization": "v2-value" }, versions: { NOTION_TOKEN: 2 }, missing: [], refused: [] });
    await ctx.services.secrets.unbind(company.id, { targetType: "tool_connection", targetId: connection.id });
    await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization", versionSelector: 1 });
    const pinned = await ctx.services.secrets.resolveForTool({ companyId: company.id, connectionId: connection.id, agentId: null, runId: null, taskId: null });
    expect(pinned.values["headers.Authorization"]).toBe("v1-value");
  });

  it("a required binding whose secret was deleted answers missing, and records one access event", async () => {
    const { company, connection } = await aConnection(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "n");
    await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    // The route would 409; the row can still vanish.
    await ctx.db.delete(companySecrets).where(and(eq(companySecrets.companyId, company.id), eq(companySecrets.key, "NOTION_TOKEN")));
    const resolved = await ctx.services.secrets.resolveForTool({ companyId: company.id, connectionId: connection.id, agentId: null, runId: null, taskId: null });
    expect(resolved).toMatchObject({ ok: false, missing: ["NOTION_TOKEN"] });
    expect((await ctx.services.secrets.accessEvents(company.id)).map((e) => e.outcome)).toContain("missing");
  });

  it("a reviewed agent reaches only the keys its boundary names, and the refusal says so in one sentence", async () => {
    const { company, connection, agent } = await aConnection(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "n");
    await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
      preset: "low_trust_review",
      boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] },
    });
    const refused = await ctx.services.secrets.resolveForTool({ companyId: company.id, connectionId: connection.id, agentId: agent.id, runId: null, taskId: null });
    expect(refused).toMatchObject({ ok: false, refused: ["NOTION_TOKEN"] });
    expect(refused.values).toEqual({});
    expect((await ctx.services.secrets.accessEvents(company.id)).map((e) => e.outcome)).toContain("refused");
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
      preset: "low_trust_review",
      boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: ["NOTION_TOKEN"] },
    });
    expect((await ctx.services.secrets.resolveForTool({ companyId: company.id, connectionId: connection.id, agentId: agent.id, runId: null, taskId: null })).ok).toBe(true);
  });

  it("binding a key a reviewed agent may not reach is refused at write time too, not only at resolve time", async () => {
    const { company, agent } = await aConnection(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "n");
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
      preset: "low_trust_review",
      boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] },
    });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/secret-bindings`, {
      key: "NOTION_TOKEN",
      targetType: "agent",
      targetId: agent.id,
      configPath: "env.NOTION_TOKEN",
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "secret_not_bound", message: expect.stringContaining("NOTION_TOKEN") } });
  });

  it("deleting a secret that a required binding needs is refused, and says which connection needs it", async () => {
    const { company, connection } = await aConnection(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "n");
    await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    const res = await ctx.request("DELETE", `/api/v1/companies/${company.id}/secrets/NOTION_TOKEN`);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { details: { targetType: "tool_connection" } } });
  });

  it("lists the bindings on a target and deletes one by id, and no response body anywhere carries a value", async () => {
    const { company, connection } = await aConnection(ctx);
    await ctx.services.secrets.put(company.id, "NOTION_TOKEN", "super-secret-value");
    const created = await bind(ctx, company.id, { key: "NOTION_TOKEN", targetType: "tool_connection", targetId: connection.id, configPath: "headers.Authorization" });
    const list = await ctx.request("GET", `/api/v1/companies/${company.id}/secret-bindings?targetType=tool_connection&targetId=${connection.id}`);
    expect(list.status).toBe(200);
    const listBody = await list.text();
    expect(listBody).not.toContain("super-secret-value");
    expect(JSON.parse(listBody)).toMatchObject({ items: [{ id: created.id, key: "NOTION_TOKEN", configPath: "headers.Authorization", versionSelector: "latest", required: true }] });
    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/secret-bindings/${created.id}`)).status).toBe(204);
    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/secret-bindings/${created.id}`)).status).toBe(404);
    expect((await (await ctx.request("GET", `/api/v1/companies/${company.id}/secret-bindings`)).json()).items).toEqual([]);
  });
});
