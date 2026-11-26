import { asAgent, createBusinessFunction, createCompany, createTeam, hireAgent, UNKNOWN_ID } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}/teams`;

const post = async (body: Record<string, unknown>, company = companyId) => {
  const res = await ctx.request("POST", `/api/v1/companies/${company}/teams`, body);
  return { res, body: await res.json() };
};

describe("POST .../teams", () => {
  it("makes a team with nobody in it, and takes a lead and a roster", async () => {
    const plain = await post({ name: "Media Network", slug: "media-network" });
    expect(plain.res.status).toBe(201);
    expect(plain.body).toMatchObject({ companyId, name: "Media Network", slug: "media-network", leadAgentId: null, leadAgentName: null, agentIds: [] });

    const lead = await hireAgent(ctx, companyId, { name: "Network Director", title: "Network Director" });
    const producer = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const full = await post({ name: "Second Network", slug: "second-network", leadAgentId: lead.id, agentIds: [lead.id, producer.id] });
    expect(full.res.status).toBe(201);
    expect(full.body).toMatchObject({ leadAgentId: lead.id, leadAgentName: "Network Director" });
    expect(full.body.agentIds.sort()).toEqual([lead.id, producer.id].sort());
  });

  it("refuses a duplicate slug, a malformed slug, an unknown company and a foreign agent", async () => {
    await post({ name: "Media Network", slug: "media-network" });
    const dupe = await post({ name: "Again", slug: "media-network" });
    expect(dupe.res.status).toBe(409);
    expect(dupe.body.error.details.field).toBe("slug");
    expect((await post({ name: "x", slug: "Media Network" })).res.status).toBe(400);
    expect((await post({ name: "x", slug: "ok-slug" }, UNKNOWN_ID)).res.status).toBe(404);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const foreign = await hireAgent(ctx, other.id, { name: "Foreign", title: "T" });
    const across = await post({ name: "x", slug: "across", agentIds: [foreign.id] });
    expect(across.res.status).toBe(404);
    expect(across.body.error.details.field).toBe("agentIds");
    // The same slug in another company is another team.
    expect((await post({ name: "Media Network", slug: "media-network" }, other.id)).res.status).toBe(201);
  });
});

describe("GET and PATCH .../teams", () => {
  it("lists by name, gets one, and scopes both to the company", async () => {
    await createTeam(ctx, companyId, { name: "Media Network", slug: "media-network" });
    const second = await createTeam(ctx, companyId, { name: "Growth", slug: "growth" });
    const list = await (await ctx.request("GET", base())).json();
    expect(list.items.map((team: { slug: string }) => team.slug)).toEqual(["growth", "media-network"]);
    expect((await ctx.request("GET", `${base()}/${second.id}`)).status).toBe(200);
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/teams/${second.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
  });

  it("renames, sets and clears the lead, and replaces the membership", async () => {
    const team = await createTeam(ctx, companyId);
    const producer = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const editor = await hireAgent(ctx, companyId, { name: "Editor", title: "Editor" });
    const url = `${base()}/${team.id}`;

    const named = await (await ctx.request("PATCH", url, { name: "The Network", leadAgentId: producer.id, agentIds: [producer.id, editor.id] })).json();
    expect(named).toMatchObject({ name: "The Network", slug: "media-network", leadAgentId: producer.id });
    expect(named.agentIds.sort()).toEqual([producer.id, editor.id].sort());

    // An agent the new roster leaves out keeps its job and loses its team.
    const trimmed = await (await ctx.request("PATCH", url, { agentIds: [producer.id] })).json();
    expect(trimmed.agentIds).toEqual([producer.id]);
    expect((await (await ctx.request("GET", `/api/v1/companies/${companyId}/agents/${editor.id}`)).json()).status).toBe("active");

    expect(await (await ctx.request("PATCH", url, { leadAgentId: null })).json()).toMatchObject({ leadAgentId: null, leadAgentName: null });
    expect((await ctx.request("PATCH", url, {})).status).toBe(400);
    expect((await ctx.request("PATCH", url, { slug: "new-slug" })).status).toBe(400);
    expect((await ctx.request("PATCH", `${base()}/${UNKNOWN_ID}`, { name: "x" })).status).toBe(404);
  });
});

describe("the delete of a team", () => {
  it("previews the counts, deletes the team with its function, and then answers 404 for it", async () => {
    const team = await createTeam(ctx, companyId);
    const fn = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Media", slug: "media", traits: {}, deliverableTypes: [] });
    const preview = await ctx.request("GET", `${base()}/${team.id}/removal`);
    expect(preview.status).toBe(200);
    expect(await preview.json()).toMatchObject({ name: "Media Network", agents: 0, openTasks: 0, toolsToOrganization: [] });
    expect((await ctx.request("DELETE", `${base()}/${team.id}`)).status).toBe(204);
    expect((await ctx.request("GET", `${base()}/${team.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/business-functions/${fn.id}`)).status).toBe(404);
    expect((await ctx.request("DELETE", `${base()}/${team.id}`)).status).toBe(404);
  });

  it("refuses an agent key with 403 on the preview and on the delete", async () => {
    const team = await createTeam(ctx, companyId);
    const agent = (await hireAgent(ctx, companyId, { role: "engineer", name: "Writer" })) as { apiKey: { token: string } };
    expect((await ctx.request("GET", `${base()}/${team.id}/removal`, undefined, asAgent(agent.apiKey.token))).status).toBe(403);
    expect((await ctx.request("DELETE", `${base()}/${team.id}`, undefined, asAgent(agent.apiKey.token))).status).toBe(403);
    expect((await ctx.request("GET", `${base()}/${team.id}`)).status).toBe(200);
  });

  it("answers 404 for an unknown team", async () => {
    expect((await ctx.request("GET", `${base()}/${UNKNOWN_ID}/removal`)).status).toBe(404);
    expect((await ctx.request("DELETE", `${base()}/${UNKNOWN_ID}`)).status).toBe(404);
  });
});
