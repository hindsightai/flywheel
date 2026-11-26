import { aCatalog, aProfile } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

/** The one question the profile layer answers, asked the way every caller asks it. */
const effectiveNames = async (companyId: string, agentId: string): Promise<string[]> => {
  const res = await ctx.request("GET", `/api/v1/companies/${companyId}/tool-profiles/effective/agents/${agentId}`);
  if (res.status !== 200) throw new Error(`effective answered ${res.status}: ${await res.text()}`);
  return ((await res.json()) as { items: Array<{ name: string }> }).items.map((t) => t.name);
};

describe("tool profiles", () => {
  it("a profile denies by default and an include opens exactly what it names", async () => {
    const { company, agent } = await aCatalog(ctx, ["search_pages", "create_page"]);
    const profile = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles`, { key: "readers", name: "Readers" })).json()) as { id: string; defaultAction: string };
    expect(profile.defaultAction).toBe("deny");
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { toolName: "search_pages" } });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/bindings`, { targetType: "agent", targetId: agent.id });
    expect(await effectiveNames(company.id, agent.id)).toEqual(["notion__search_pages"]);
  });

  it("an entry names exactly one thing, so a row reads as one rule", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const profile = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles`, { key: "readers", name: "Readers" })).json()) as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { toolName: "a", riskLevel: "read" } })).status).toBe(400);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: {} })).status).toBe(400);
  });

  it("an exclude beats an include in the same profile and across two bound profiles", async () => {
    const { company, agent } = await aCatalog(ctx, ["search_pages", "create_page"]);
    await aProfile(ctx, company.id, { key: "open", name: "Open", defaultAction: "allow" }, { bindTo: agent.id });
    const fenced = await aProfile(ctx, company.id, { key: "fenced", name: "Fenced" }, { bindTo: agent.id });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${fenced.id}/entries`, { effect: "exclude", selector: { riskLevel: "write" } });
    expect(await effectiveNames(company.id, agent.id)).toEqual(["notion__search_pages"]);
  });

  it("the company binding applies to every agent, and an agent binding adds to it rather than replacing it", async () => {
    const { company, agent, otherAgent } = await aCatalog(ctx, ["search_pages", "create_page"]);
    const base = await aProfile(ctx, company.id, { key: "base", name: "Base" }, { bindTo: "company" });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${base.id}/entries`, { effect: "include", selector: { toolName: "search_pages" } });
    const extra = await aProfile(ctx, company.id, { key: "extra", name: "Extra" }, { bindTo: agent.id });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${extra.id}/entries`, { effect: "include", selector: { toolName: "create_page" } });
    expect((await effectiveNames(company.id, agent.id)).sort()).toEqual(["notion__create_page", "notion__search_pages"]);
    // The agent binding added to the company's; it did not replace it, and it did not leak to the other agent.
    expect(await effectiveNames(company.id, otherAgent.id)).toEqual(["notion__search_pages"]);
  });

  it("a disabled profile is not effective, and neither is a removed tool it includes", async () => {
    const { company, connection, agent } = await aCatalog(ctx, ["search_pages"]);
    const profile = await aProfile(ctx, company.id, { key: "readers", name: "Readers" }, { bindTo: agent.id });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { connectionId: connection.id } });
    expect(await effectiveNames(company.id, agent.id)).toEqual(["notion__search_pages"]);
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}`, { status: "disabled" })).status).toBe(200);
    expect(await effectiveNames(company.id, agent.id)).toEqual([]);
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}`, { status: "active" });
    ctx.fakeMcp.serve(connection.id, []);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});
    expect(await effectiveNames(company.id, agent.id)).toEqual([]);
  });

  it("new tools since the last review are one list and one Accept, not a diff done by hand", async () => {
    const { company, connection, agent } = await aCatalog(ctx, ["search_pages"]);
    const profile = await aProfile(ctx, company.id, { key: "readers", name: "Readers" }, { bindTo: agent.id });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { connectionId: connection.id } });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/new-tools/review`, {});
    const pending = async () =>
      ((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/new-tools`)).json()) as { items: Array<{ toolName: string }> }).items.map((e) => e.toolName);
    const refresh = () => ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/catalog/refresh`, {});

    // The connector grows a tool under an operator who already approved the connection: exactly that tool is
    // pending, and the one that was merely seen again is not.
    ctx.fakeMcp.serve(connection.id, [{ name: "search_pages" }, { name: "create_page" }]);
    await refresh();
    expect(await pending()).toEqual(["create_page"]);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/new-tools/review`, {});
    expect(await pending()).toEqual([]);

    // And a tool that changed shape is a tool that arrived again: it goes back into the review.
    ctx.fakeMcp.serve(connection.id, [{ name: "search_pages", inputSchema: { type: "object", properties: { query: { type: "string" } } } }, { name: "create_page" }]);
    await refresh();
    expect(await pending()).toEqual(["search_pages"]);
  });

  it("binding a profile that reaches a write tool to a reviewed agent is refused with the same one sentence", async () => {
    const { company, connection, agent } = await aCatalog(ctx, ["create_page"]);
    const profile = await aProfile(ctx, company.id, { key: "writers", name: "Writers" });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { connectionId: connection.id } });
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
      preset: "low_trust_review",
      boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] },
    });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/bindings`, { targetType: "agent", targetId: agent.id });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "low_trust_write_tool" } });
  });

  it("an entry that reaches a write tool is refused on a profile a reviewed agent is already bound to", async () => {
    const { company, connection, agent } = await aCatalog(ctx, ["create_page"]);
    const profile = await aProfile(ctx, company.id, { key: "writers", name: "Writers" }, { bindTo: agent.id });
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, {
      preset: "low_trust_review",
      boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] },
    });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { connectionId: connection.id } });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "low_trust_write_tool" } });
    // And the fence holds at the call site too: the entry that was refused is not in the agent's tool list.
    expect(await effectiveNames(company.id, agent.id)).toEqual([]);
  });

  it("duplicating a profile copies its entries and none of its bindings", async () => {
    const { company, agent } = await aCatalog(ctx, ["search_pages"]);
    const profile = await aProfile(ctx, company.id, { key: "readers", name: "Readers" }, { bindTo: agent.id });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { toolName: "search_pages" } });
    const copy = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/duplicate`, {})).json()) as { id: string; key: string };
    expect(copy.key).toBe("readers-copy");
    const detail = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-profiles/${copy.id}`)).json()) as { entries: unknown[]; bindings: unknown[] };
    expect(detail.entries).toHaveLength(1);
    expect(detail.bindings).toHaveLength(0);
  });
});
