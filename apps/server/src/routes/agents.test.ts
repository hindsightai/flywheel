import { createTestContext, type TestContext } from "../test/harness";

const UNKNOWN = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  const res = await ctx.request("POST", "/api/v1/companies", { name: "Acme", slug: "acme" });
  companyId = (await res.json()).id;
});
afterAll(() => ctx.close());

const base = (companyId: string) => `/api/v1/companies/${companyId}/agents`;

async function hire(body: Record<string, unknown>, company = companyId) {
  const res = await ctx.request("POST", base(company), body);
  return { res, body: await res.json() };
}

/** cmo ← content-lead ← writer-1, writer-2. Returns ids by slug. */
async function team() {
  const cmo = (await hire({ name: "CMO", title: "Chief Marketing Officer" })).body;
  const lead = (await hire({ name: "Content Lead", title: "Lead", reportsToAgentId: cmo.id })).body;
  const w1 = (await hire({ name: "Writer 1", title: "Writer", reportsToAgentId: lead.id })).body;
  const w2 = (await hire({ name: "Writer 2", title: "Writer", reportsToAgentId: lead.id })).body;
  return { cmo, lead, w1, w2 };
}

describe("POST .../agents (hire)", () => {
  it("hires an active agent with a slug derived from the name", async () => {
    const { res, body } = await hire({ name: "Content Lead", title: "Lead" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      companyId,
      slug: "content-lead",
      name: "Content Lead",
      title: "Lead",
      charter: "",
      status: "active",
      reportsToAgentId: null,
      harness: null,
    });
    expect(typeof body.avatarSeed).toBe("string");
  });

  it("accepts an explicit slug, charter, status, and manager", async () => {
    const cmo = (await hire({ name: "CMO", title: "CMO" })).body;
    const { res, body } = await hire({ name: "Lead", slug: "lead", title: "Lead", charter: "# Lead", status: "draft", reportsToAgentId: cmo.id });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ slug: "lead", charter: "# Lead", status: "draft", reportsToAgentId: cmo.id });
  });

  it("rejects a duplicate slug within the company but allows it in another company", async () => {
    await hire({ name: "Writer", title: "W" });
    const { res, body } = await hire({ name: "Writer", title: "W" });
    expect(res.status).toBe(409);
    expect(body.error.details.field).toBe("slug");
    const other = (await (await ctx.request("POST", "/api/v1/companies", { name: "Other", slug: "other" })).json()).id;
    expect((await hire({ name: "Writer", title: "W" }, other)).res.status).toBe(201);
  });

  it("returns 400 when no slug can be derived, 404 for an unknown company or manager, 409 for a retired manager", async () => {
    const noSlug = await hire({ name: "!!!", title: "T" });
    expect(noSlug.res.status).toBe(400);
    expect(noSlug.body.error.details.fields[0].path).toBe("slug");
    expect((await hire({ name: "Xavier", title: "T" }, UNKNOWN)).res.status).toBe(404);
    expect((await hire({ name: "Xavier", title: "T", reportsToAgentId: UNKNOWN })).res.status).toBe(404);
    const gone = (await hire({ name: "Gone", title: "T" })).body;
    await ctx.request("POST", `${base(companyId)}/${gone.id}/retire`);
    expect((await hire({ name: "Yves", title: "T", reportsToAgentId: gone.id })).res.status).toBe(409);
  });
});

describe("GET .../agents and GET .../agents/{id}", () => {
  it("lists agents by name, including retired ones, scoped to the company", async () => {
    const { w1 } = await team();
    await ctx.request("POST", `${base(companyId)}/${w1.id}/retire`);
    const body = await (await ctx.request("GET", base(companyId))).json();
    expect(body.items.map((a: { slug: string; status: string }) => [a.slug, a.status])).toEqual([
      ["cmo", "active"],
      ["content-lead", "active"],
      ["writer-1", "retired"],
      ["writer-2", "active"],
    ]);
    const other = (await (await ctx.request("POST", "/api/v1/companies", { name: "Other", slug: "other" })).json()).id;
    expect((await (await ctx.request("GET", base(other))).json()).items).toEqual([]);
  });

  it("gets one agent, 404s across companies, and 400s on a malformed id", async () => {
    const { lead } = await team();
    const res = await ctx.request("GET", `${base(companyId)}/${lead.id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(lead);
    const other = (await (await ctx.request("POST", "/api/v1/companies", { name: "Other", slug: "other" })).json()).id;
    expect((await ctx.request("GET", `${base(other)}/${lead.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base(companyId)}/nope`)).status).toBe(400);
  });
});

describe("PATCH .../agents/{id}", () => {
  it("edits name, title, charter, status, and the reporting line", async () => {
    const { cmo, w1 } = await team();
    const res = await ctx.request("PATCH", `${base(companyId)}/${w1.id}`, {
      name: "Senior Writer",
      title: "Senior",
      charter: "Write",
      status: "paused",
      reportsToAgentId: cmo.id,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ slug: "writer-1", name: "Senior Writer", title: "Senior", charter: "Write", status: "paused", reportsToAgentId: cmo.id });
    const cleared = await ctx.request("PATCH", `${base(companyId)}/${w1.id}`, { reportsToAgentId: null });
    expect((await cleared.json()).reportsToAgentId).toBeNull();
  });

  it("rejects self-reporting and cycles with 409", async () => {
    const { cmo, lead, w1 } = await team();
    const self = await ctx.request("PATCH", `${base(companyId)}/${lead.id}`, { reportsToAgentId: lead.id });
    expect(self.status).toBe(409);
    // cmo → lead → w1; making cmo report to w1 closes the loop.
    const cycle = await ctx.request("PATCH", `${base(companyId)}/${cmo.id}`, { reportsToAgentId: w1.id });
    expect(cycle.status).toBe(409);
    expect((await cycle.json()).error.message).toMatch(/cycle/i);
    expect((await (await ctx.request("GET", `${base(companyId)}/${cmo.id}`)).json()).reportsToAgentId).toBeNull();
  });

  it("serializes concurrent reporting-line changes so a two-agent cycle cannot form", async () => {
    const a = (await hire({ name: "Alpha", title: "T" })).body;
    const b = (await hire({ name: "Bravo", title: "T" })).body;
    expect([a.slug, b.slug]).toEqual(["alpha", "bravo"]);
    // Warm the connection pool so both writes start together instead of the second one paying a connect.
    await Promise.all(Array.from({ length: 4 }, () => ctx.request("GET", base(companyId))));
    const results = await Promise.all([
      ctx.request("PATCH", `${base(companyId)}/${a.id}`, { reportsToAgentId: b.id }),
      ctx.request("PATCH", `${base(companyId)}/${b.id}`, { reportsToAgentId: a.id }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const chart = await (await ctx.request("GET", `/api/v1/companies/${companyId}/org-chart`)).json();
    expect(chart.roots).toHaveLength(1);
    expect(chart.roots[0].reports).toHaveLength(1);
    expect(chart.roots[0].reports[0].reports).toEqual([]);
  });

  it("rejects an empty patch, status retired, a slug change, a manager from another company, and edits to a retired agent", async () => {
    const { w1 } = await team();
    const url = `${base(companyId)}/${w1.id}`;
    expect((await ctx.request("PATCH", url, {})).status).toBe(400);
    expect((await ctx.request("PATCH", url, { status: "retired" })).status).toBe(400);
    expect((await ctx.request("PATCH", url, { slug: "x" })).status).toBe(400);
    const other = (await (await ctx.request("POST", "/api/v1/companies", { name: "Other", slug: "other" })).json()).id;
    const foreign = (await hire({ name: "Foreign", title: "T" }, other)).body;
    expect((await ctx.request("PATCH", url, { reportsToAgentId: foreign.id })).status).toBe(404);
    await ctx.request("POST", `${url}/retire`);
    expect((await ctx.request("PATCH", url, { name: "Back" })).status).toBe(409);
  });
});

describe("POST .../agents/{id}/retire", () => {
  it("re-parents direct reports to the retired agent's manager in one step", async () => {
    const { cmo, lead, w1, w2 } = await team();
    const res = await ctx.request("POST", `${base(companyId)}/${lead.id}/retire`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: lead.id, status: "retired", reportsToAgentId: null });
    const items = (await (await ctx.request("GET", base(companyId))).json()).items;
    const byId = new Map(items.map((a: { id: string; reportsToAgentId: string | null }) => [a.id, a.reportsToAgentId]));
    expect(byId.get(w1.id)).toBe(cmo.id);
    expect(byId.get(w2.id)).toBe(cmo.id);
  });

  it("re-parents to nobody when the retired agent had no manager, and is idempotent", async () => {
    const { cmo, lead } = await team();
    expect((await ctx.request("POST", `${base(companyId)}/${cmo.id}/retire`)).status).toBe(200);
    expect((await (await ctx.request("GET", `${base(companyId)}/${lead.id}`)).json()).reportsToAgentId).toBeNull();
    const again = await ctx.request("POST", `${base(companyId)}/${cmo.id}/retire`);
    expect(again.status).toBe(200);
    expect((await again.json()).status).toBe("retired");
    expect((await ctx.request("POST", `${base(companyId)}/${UNKNOWN}/retire`)).status).toBe(404);
  });
});
