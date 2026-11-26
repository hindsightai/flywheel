import { createCompany, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

const UNKNOWN = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  // The fixture, not the route: these tests count the agents in a company and mean one with none in it.
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}`;

async function hire(body: Record<string, unknown>) {
  return (await ctx.request("POST", `${base()}/agents`, body)).json();
}

/** The bank of the team "Content". Part A: one bank for each team. */
const bank = "hos-acme-content";

/** cmo ← content-lead ← writer-1, writer-2, all in the team "Content"; plus solo with no manager, no reports and no team. */
async function team() {
  const cmo = await hire({ name: "CMO", title: "CMO" });
  const lead = await hire({ name: "Content Lead", title: "Lead", reportsToAgentId: cmo.id });
  const w1 = await hire({ name: "Writer 1", title: "Writer", reportsToAgentId: lead.id });
  const w2 = await hire({ name: "Writer 2", title: "Writer", reportsToAgentId: lead.id });
  const solo = await hire({ name: "Solo", title: "Analyst" });
  await createTeam(ctx, companyId, { name: "Content", slug: "content", agentIds: [cmo.id, lead.id, w1.id, w2.id] });
  return { cmo, lead, w1, w2, solo };
}

type Node = { slug: string; reports: Node[] };
const shape = (n: Node): unknown => ({ [n.slug]: n.reports.map(shape) });

describe("GET .../org-chart", () => {
  it("returns the tree of active agents, roots and reports ordered by name", async () => {
    await team();
    const res = await ctx.request("GET", `${base()}/org-chart`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.roots.map(shape)).toEqual([{ cmo: [{ "content-lead": [{ "writer-1": [] }, { "writer-2": [] }] }] }, { solo: [] }]);
    expect(body.roots[0]).toMatchObject({ slug: "cmo", name: "CMO", title: "CMO", status: "active" });
  });

  it("drops retired agents and shows their re-parented reports under the new manager", async () => {
    const { lead } = await team();
    await ctx.request("POST", `${base()}/agents/${lead.id}/retire`);
    const body = await (await ctx.request("GET", `${base()}/org-chart`)).json();
    expect(body.roots.map(shape)).toEqual([{ cmo: [{ "writer-1": [] }, { "writer-2": [] }] }, { solo: [] }]);
  });

  it("is empty for a company with no agents and 404 for an unknown company", async () => {
    expect(await (await ctx.request("GET", `${base()}/org-chart`)).json()).toEqual({ roots: [] });
    expect((await ctx.request("GET", `/api/v1/companies/${UNKNOWN}/org-chart`)).status).toBe(404);
  });
});

describe("GET .../agents/{id}/memory", () => {
  it("derives the scope for nested teams from the org chart", async () => {
    const { cmo, lead, w1, solo } = await team();
    const memory = async (id: string) => (await ctx.request("GET", `${base()}/agents/${id}/memory`)).json();
    expect(await memory(w1.id)).toEqual({
      bankId: bank,
      scope: {
        readTags: ["agent:writer-1", "team:content-lead", "team:cmo", "company"],
        writeTargets: ["agent:writer-1", "team:content-lead", "team:cmo", "company"],
        defaultWriteTag: "agent:writer-1",
      },
      documents: 0,
    });
    expect((await memory(lead.id)).scope.readTags).toEqual(["agent:content-lead", "team:content-lead", "team:cmo", "company"]);
    expect((await memory(cmo.id)).scope.readTags).toEqual(["agent:cmo", "team:cmo", "company"]);
    expect((await memory(solo.id)).scope.readTags).toEqual(["agent:solo", "company"]);
    // An agent on no team has no bank, and no memory.
    expect(await memory(solo.id)).toMatchObject({ bankId: "", documents: 0 });
  });

  it("counts the bank's documents tagged agent:<slug>", async () => {
    const { w1 } = await team();
    ctx.hindsight.addDocument(bank, ["agent:writer-1", "team:content-lead", "company"]);
    ctx.hindsight.addDocument(bank, ["agent:writer-1", "kind:work"]);
    ctx.hindsight.addDocument(bank, ["agent:writer-2"]);
    const body = await (await ctx.request("GET", `${base()}/agents/${w1.id}/memory`)).json();
    expect(body.documents).toBe(2);
    expect(ctx.hindsight.calls.at(-1)).toEqual({ operation: "countDocuments", bankId: bank });
  });

  it("maps Hindsight failures to 502 and unknown agents to 404", async () => {
    const { w1 } = await team();
    ctx.hindsight.setUnreachable("down");
    const res = await ctx.request("GET", `${base()}/agents/${w1.id}/memory`);
    expect(res.status).toBe(502);
    expect((await res.json()).error.details).toEqual({ operation: "countDocuments", bankId: bank });
    ctx.hindsight.setUnreachable(null);
    expect((await ctx.request("GET", `${base()}/agents/${UNKNOWN}/memory`)).status).toBe(404);
  });

  it("adds the Hindsight link when HOS_HINDSIGHT_UI_URL is configured", async () => {
    const linked = await createTestContext({ hindsightUiUrl: "http://localhost:3001" });
    try {
      const company = await (await linked.request("POST", "/api/v1/companies", { name: "Acme", slug: "acme" })).json();
      const agent = await (await linked.request("POST", `/api/v1/companies/${company.id}/agents`, { name: "Solo", title: "T" })).json();
      await createTeam(linked, company.id, { name: "Content", slug: "content", agentIds: [agent.id] });
      const body = await (await linked.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}/memory`)).json();
      expect(body.hindsightUrl).toBe(`http://localhost:3001/banks/${bank}`);
    } finally {
      await linked.close();
    }
  });
});

describe("OpenAPI document", () => {
  it("names every phase 2 response schema as a component, references OrgChartNode recursively, and keeps every phase 2 path", async () => {
    const doc = await (await ctx.request("GET", "/openapi.json")).json();
    for (const name of ["MeResponse", "User", "Company", "CompanyList", "CompanyMemory", "Agent", "AgentList", "OrgChart", "OrgChartNode", "AgentMemory", "AgentScope"]) {
      expect(doc.components.schemas[name], name).toBeDefined();
    }
    expect(doc.components.schemas.OrgChartNode.properties.reports.items).toEqual({ $ref: "#/components/schemas/OrgChartNode" });
    expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining([
      "/api/v1/companies",
      "/api/v1/companies/by-slug/{slug}",
      "/api/v1/companies/{companyId}/agents",
      "/api/v1/companies/{companyId}/agents/{id}",
      "/api/v1/companies/{companyId}/agents/{id}/memory",
      "/api/v1/companies/{companyId}/agents/{id}/retire",
      "/api/v1/companies/{companyId}/memory",
      "/api/v1/companies/{companyId}/org-chart",
      "/api/v1/companies/{id}",
      "/api/v1/health",
      "/api/v1/me",
    ]));
  });
});
