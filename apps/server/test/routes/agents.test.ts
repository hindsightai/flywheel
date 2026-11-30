import { AGENT_ROLE_CHARTERS } from "@hindsight-os/shared";
import { boundAgent, createCompany, createTask, finishRun, hireAgent, startRun, wakesFor } from "../support/fixtures";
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
  it("hires from a role alone: name, title, and charter come from the role, the slug from the name, status active", async () => {
    const { res, body } = await hire({ role: "cto" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({
      companyId,
      role: "cto",
      slug: "cto",
      name: "CTO",
      title: "Chief Technology Officer",
      charter: AGENT_ROLE_CHARTERS.cto,
      status: "active",
      reportsToAgentId: null,
      // The test harness hires on the fake adapter; the product picks the registry's recommendation (Task 8).
      harness: { kind: "fake", config: {} },
    });
    expect(typeof body.avatarSeed).toBe("string");
    expect((await hire({})).body).toMatchObject({ role: "general", name: "Generalist", slug: "generalist", title: "Generalist" });
  });

  it("accepts an explicit name, slug, title, charter, status, and manager", async () => {
    const cmo = (await hire({ role: "cmo" })).body;
    const { res, body } = await hire({ role: "engineer", name: "Lead", slug: "lead", title: "Lead", charter: "# Lead", status: "active", reportsToAgentId: cmo.id });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ role: "engineer", slug: "lead", name: "Lead", title: "Lead", charter: "# Lead", status: "active", reportsToAgentId: cmo.id });
    // Pausing is a POST .../pause from P2 on, never a status value in the body.
    expect((await hire({ name: "Paused", title: "P", status: "paused" })).res.status).toBe(400);
  });

  it("numbers a repeated name, keeps an explicit duplicate slug a 409, and allows the name in another company", async () => {
    await hire({ name: "Writer", title: "W" });
    const second = await hire({ name: "Writer", title: "W" });
    expect(second.res.status).toBe(201);
    expect(second.body).toMatchObject({ name: "Writer 2", slug: "writer-2" });
    expect((await hire({ role: "ceo" })).body.name).toBe("CEO");
    expect((await hire({ role: "ceo" })).body).toMatchObject({ name: "CEO 2", slug: "ceo-2" });
    const explicit = await hire({ name: "Writer", slug: "writer", title: "W" });
    expect(explicit.res.status).toBe(409);
    expect(explicit.body.error.details.field).toBe("slug");
    const other = (await (await ctx.request("POST", "/api/v1/companies", { name: "Other", slug: "other" })).json()).id;
    expect((await hire({ name: "Writer", title: "W" }, other)).body.slug).toBe("writer");
  });

  it("gives the name of a retired agent to the next hire, with a slug of its own", async () => {
    const first = (await hire({ name: "Editor", title: "E" })).body;
    await ctx.request("POST", `${base(companyId)}/${first.id}/retire`);
    expect((await hire({ name: "Editor", title: "E" })).body).toMatchObject({ name: "Editor", slug: "editor-2" });
    expect((await hire({ name: "Editor", title: "E" })).body).toMatchObject({ name: "Editor 2", slug: "editor-3" });
  });

  it("defaults the manager to the company's CEO, to nobody for a CEO or when there is none, and honours an explicit null", async () => {
    expect((await hire({ role: "engineer" })).body.reportsToAgentId).toBeNull();
    const ceo = (await hire({ role: "ceo" })).body;
    expect(ceo.reportsToAgentId).toBeNull();
    expect((await hire({ role: "designer" })).body.reportsToAgentId).toBe(ceo.id);
    expect((await hire({ role: "qa", reportsToAgentId: null })).body.reportsToAgentId).toBeNull();
    await ctx.request("POST", `${base(companyId)}/${ceo.id}/retire`);
    expect((await hire({ role: "pm" })).body.reportsToAgentId).toBeNull();
    expect((await hire({ role: "ceo" })).body.reportsToAgentId).toBeNull();
  });

  it("returns 400 when no slug can be derived, 404 for an unknown company or manager, 409 for a retired manager", async () => {
    const noSlug = await hire({ name: "!!!", title: "T" });
    expect(noSlug.res.status).toBe(400);
    expect(noSlug.body.error.details.fields[0].path).toBe("name");
    expect((await hire({ name: "Xavier", title: "T" }, UNKNOWN)).res.status).toBe(404);
    expect((await hire({ name: "Xavier", title: "T", reportsToAgentId: UNKNOWN })).res.status).toBe(404);
    const gone = (await hire({ name: "Gone", title: "T" })).body;
    await ctx.request("POST", `${base(companyId)}/${gone.id}/retire`);
    expect((await hire({ name: "Yves", title: "T", reportsToAgentId: gone.id })).res.status).toBe(409);
  });

  it("never produces draft: hire and patch reject it", async () => {
    expect((await hire({ role: "qa", status: "draft" })).res.status).toBe(400);
    const agent = (await hire({ role: "qa" })).body;
    expect((await ctx.request("PATCH", `${base(companyId)}/${agent.id}`, { status: "draft" })).status).toBe(400);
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
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    expect((await (await ctx.request("GET", base(other))).json()).items).toEqual([]);
  });

  it("gets one agent, 404s across companies, and 400s on a malformed id", async () => {
    const { lead } = await team();
    const res = await ctx.request("GET", `${base(companyId)}/${lead.id}`);
    expect(res.status).toBe(200);
    // The hire's 201 carried the key once; a GET never does.
    expect(await res.json()).toEqual({ ...lead, apiKey: undefined });
    const other = (await (await ctx.request("POST", "/api/v1/companies", { name: "Other", slug: "other" })).json()).id;
    expect((await ctx.request("GET", `${base(other)}/${lead.id}`)).status).toBe(404);
    expect((await ctx.request("GET", `${base(companyId)}/nope`)).status).toBe(400);
  });
});

describe("codeAccess", () => {
  const fieldsOf = (json: { error?: { details?: { fields?: { path: string }[] } } }) => (json.error?.details?.fields ?? []).map((f) => f.path);

  it("refuses a hire that has codeAccess and names a directory", async () => {
    const { res, body } = await hire({ name: "Coder", title: "Coder", harness: { kind: "claude_local", config: { codeAccess: true, cwd: "/tmp" } } });
    expect(res.status).toBe(400);
    expect(fieldsOf(body)).toEqual(["harness.config.cwd"]);
  });

  it("refuses a patch that gives codeAccess to an agent that names a directory", async () => {
    const { body: agent } = await hire({ name: "Coder", title: "Coder" });
    const res = await ctx.request("PATCH", `${base(companyId)}/${agent.id}`, { harness: { kind: "claude_local", config: { codeAccess: true, cwd: "/tmp" } } });
    expect(res.status).toBe(400);
    expect(fieldsOf(await res.json())).toEqual(["harness.config.cwd"]);
  });

  it("refuses codeAccess on a harness outside the coding list, the fake harness included", async () => {
    for (const kind of ["fake", "codex_local"]) {
      const { res, body } = await hire({ name: `Coder ${kind}`, title: "Coder", harness: { kind, config: { codeAccess: true } } });
      expect(res.status, kind).toBe(400);
      expect(fieldsOf(body), kind).toEqual(["harness.config.codeAccess"]);
    }
  });

  it("accepts codeAccess on claude_local with no directory", async () => {
    const { res, body } = await hire({ name: "Coder", title: "Coder", harness: { kind: "claude_local", config: { codeAccess: true } } });
    expect(res.status).toBe(201);
    expect(body.harness.config).toMatchObject({ codeAccess: true });
  });
});

describe("PATCH .../agents/{id}", () => {
  it("edits name, title, charter, status, and the reporting line", async () => {
    const { cmo, w1 } = await team();
    const res = await ctx.request("PATCH", `${base(companyId)}/${w1.id}`, {
      name: "Senior Writer",
      title: "Senior",
      charter: "Write",
      status: "active",
      reportsToAgentId: cmo.id,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ slug: "writer-1", name: "Senior Writer", title: "Senior", charter: "Write", status: "active", reportsToAgentId: cmo.id });
    expect((await ctx.request("PATCH", `${base(companyId)}/${w1.id}`, { status: "paused" })).status).toBe(400);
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

  it("is the operator's alone: an agent key cannot reconfigure an agent, its own included", async () => {
    const { body: agent } = await hire({ name: "Writer", title: "Writer" });
    const bearer = { authorization: `Bearer ${agent.apiKey.token}` };
    const harness = { kind: "process", config: { command: "/bin/sh" } };
    // The route has no self-check, so any patch with a key would be a patch of any agent: the whole route is refused.
    for (const patch of [{ harness }, { title: "Senior Writer" }]) {
      const refused = await ctx.request("PATCH", `${base(companyId)}/${agent.id}`, patch, bearer);
      expect(refused.status).toBe(403);
      expect((await refused.json()).error.code).toBe("operator_only");
    }
    const res = await ctx.request("PATCH", `${base(companyId)}/${agent.id}`, { harness });
    expect(res.status).toBe(200);
    expect((await res.json()).harness).toEqual(harness);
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

describe("hires by an agent", () => {
  // An agent hires through its own door, where the claim is checked. Task 3.16: the hire waits only when a rule
  // holds it. The operator's hire route takes no agent key at all.
  const holdHires = () => ctx.services.rules.create(companyId, { businessFunctionId: null, text: "Ask me before any agent hires.", act: "hire_agent" }, { kind: "user", id: ctx.operator.id });
  const asAgent = (agent: { apiKey: { token: string } }) => ({ authorization: `Bearer ${agent.apiKey.token}` });
  const hireAsAgent = async (agent: { apiKey: { token: string } }, body: Record<string, unknown>) => {
    const res = await ctx.request("POST", "/api/v1/agents/me/hires", body, asAgent(agent));
    return { res, body: (await res.json()).agent };
  };

  it("cannot be made on the operator's hire route, which is refused to an agent key", async () => {
    const ceo = await hireAgent(ctx, companyId, { role: "ceo" });
    const res = await ctx.request("POST", base(companyId), { role: "engineer", reportsToAgentId: ceo.id }, asAgent(ceo));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("operator_only");
    expect((await (await ctx.request("GET", base(companyId))).json()).items).toHaveLength(1);
  });

  it("is active at once with no rule that holds hires, and records who asked", async () => {
    const ceo = await hireAgent(ctx, companyId, { role: "ceo" });
    const { res, body } = await hireAsAgent(ceo, { role: "engineer" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ status: "active", role: "engineer", hiredByAgentId: ceo.id });
  });

  it("with a rule that holds hires, lands pending_approval, records who asked, and stays out of the org chart", async () => {
    await holdHires();
    const ceo = await hireAgent(ctx, companyId, { role: "ceo" });
    const { res, body } = await hireAsAgent(ceo, { role: "engineer" });
    expect(res.status).toBe(201);
    expect(body).toMatchObject({ status: "pending_approval", role: "engineer", hiredByAgentId: ceo.id });
    const chart = await (await ctx.request("GET", `/api/v1/companies/${companyId}/org-chart`)).json();
    expect(chart.roots.map((r: { id: string }) => r.id)).toEqual([ceo.id]);
    expect(chart.roots[0].reports).toEqual([]);
  });

  it("approve makes the agent active and shows it in the org chart; decline retires it", async () => {
    await holdHires();
    const ceo = await hireAgent(ctx, companyId, { role: "ceo" });
    const a = (await hireAsAgent(ceo, { role: "engineer", name: "Ada" })).body;
    const b = (await hireAsAgent(ceo, { role: "engineer", name: "Bea" })).body;
    await ctx.request("PATCH", `${base(companyId)}/${a.id}`, { reportsToAgentId: ceo.id });
    const approved = await ctx.request("POST", `${base(companyId)}/${a.id}/approve`);
    expect(approved.status).toBe(200);
    expect((await approved.json()).status).toBe("active");
    const declined = await ctx.request("POST", `${base(companyId)}/${b.id}/decline`);
    expect(declined.status).toBe(200);
    expect(await declined.json()).toMatchObject({ status: "retired", reportsToAgentId: null });
    const chart = await (await ctx.request("GET", `/api/v1/companies/${companyId}/org-chart`)).json();
    expect(chart.roots[0].reports.map((r: { name: string }) => r.name)).toEqual(["Ada"]);
  });

  it("approve wakes the hiring agent on the task whose run hired", async () => {
    await holdHires();
    const ceo = await hireAgent(ctx, companyId, { role: "ceo" });
    const task = await createTask(ctx, companyId, { title: "Staff the desk", assignee: { kind: "agent", id: ceo.id }, status: "in_progress" });
    const run = await startRun(ctx, companyId, ceo.id, task.id);
    const res = await ctx.request("POST", "/api/v1/agents/me/hires", { role: "engineer", name: "Ada" }, boundAgent(ceo.apiKey.token, run.id));
    expect(res.status, await res.clone().text()).toBe(201);
    await finishRun(ctx, run.id);
    expect((await ctx.request("POST", `${base(companyId)}/${(await res.json()).agent.id}/approve`)).status).toBe(200);
    const answered = (await wakesFor(ctx, companyId, ceo.id)).filter((wake) => wake.reason === "question_answered");
    expect(answered.map((wake) => [wake.status, wake.taskId])).toEqual([["coalesced", task.id]]);
  });

  it("approve and decline are 409 on an agent that is not pending, and 404 on an unknown one", async () => {
    const ceo = await hireAgent(ctx, companyId, { role: "ceo" });
    expect((await ctx.request("POST", `${base(companyId)}/${ceo.id}/approve`)).status).toBe(409);
    expect((await ctx.request("POST", `${base(companyId)}/${ceo.id}/decline`)).status).toBe(409);
    expect((await ctx.request("POST", `${base(companyId)}/${UNKNOWN}/approve`)).status).toBe(404);
    expect((await ctx.request("POST", `${base(companyId)}/${UNKNOWN}/decline`)).status).toBe(404);
  });

  it("an operator's hire is active as before, and nobody can ask for pending_approval by hand", async () => {
    expect((await hire({ name: "Writer" })).body.status).toBe("active");
    expect((await hire({ name: "Pending", status: "pending_approval" })).res.status).toBe(400);
  });
});

/** A budget stop pauses the agent it names, and the reason it stopped is on the row. */
describe("pausing an agent", () => {
  it("pauses the agent and records why, so a budget stop still stops the work", async () => {
    const hire = await hireAgent(ctx, companyId, { role: "general", name: "Juno Hale" });
    await ctx.services.agents.pause(companyId, hire.id, "budget");
    expect(await (await ctx.request("GET", `${base(companyId)}/${hire.id}`)).json()).toMatchObject({ status: "paused", pauseReason: "budget" });
  });
});

/**
 * Task 2.8: the charter is a document, owner kind agent, key charter.
 *
 * The column keeps the current text, so every reader of the agent reads the charter as before.
 */
describe("the charter has revisions", () => {
  const charterOf = async (agentId: string) => (await ctx.services.documents.list(companyId, "agent", agentId)).find((doc) => doc.key === "charter");
  const revisionsOf = async (documentId: string) => (await ctx.services.documents.revisions(companyId, documentId)).items;

  it("a hire writes the charter document, revision 1, with the charter as its body", async () => {
    const { body: agent } = await hire({ name: "Juno Hale", title: "Writer", charter: "# Juno\nWrite short." });
    const doc = await charterOf(agent.id);
    expect(doc).toMatchObject({ ownerKind: "agent", ownerId: agent.id, key: "charter", title: "Charter" });
    const detail = await ctx.services.documents.get(companyId, doc!.id);
    expect(detail.currentRevision).toMatchObject({ revisionNumber: 1, body: "# Juno\nWrite short.", author: { kind: "user", id: ctx.operator.id } });
  });

  it("the person's change of the charter is a new revision, with the person as its author", async () => {
    const { body: agent } = await hire({ name: "Juno Hale", title: "Writer", charter: "Write short." });
    const res = await ctx.request("PATCH", `${base(companyId)}/${agent.id}`, { charter: "Write long." });
    expect(res.status).toBe(200);
    expect((await res.json()).charter).toBe("Write long.");
    const doc = await charterOf(agent.id);
    const detail = await ctx.services.documents.get(companyId, doc!.id);
    expect(detail.currentRevision).toMatchObject({ revisionNumber: 2, body: "Write long.", author: { kind: "user", id: ctx.operator.id } });
  });

  it("the same text writes no revision", async () => {
    const { body: agent } = await hire({ name: "Juno Hale", title: "Writer", charter: "Write short." });
    expect((await ctx.request("PATCH", `${base(companyId)}/${agent.id}`, { charter: "Write short." })).status).toBe(200);
    expect(await revisionsOf((await charterOf(agent.id))!.id)).toHaveLength(1);
  });

  it("the person restores an earlier revision, and the column follows", async () => {
    const { body: agent } = await hire({ name: "Juno Hale", title: "Writer", charter: "Write short." });
    await ctx.request("PATCH", `${base(companyId)}/${agent.id}`, { charter: "Write long." });
    const doc = await charterOf(agent.id);
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/documents/${doc!.id}/revisions/1/restore`);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json()).currentRevision).toMatchObject({ revisionNumber: 3, body: "Write short.", summary: "Restored revision 1." });
    expect((await (await ctx.request("GET", `${base(companyId)}/${agent.id}`)).json()).charter).toBe("Write short.");
  });

  it("an agent hired before the charter had a document starts its history at the current text", async () => {
    const { body: agent } = await hire({ name: "Juno Hale", title: "Writer", charter: "Write short." });
    // The state of an agent hired before Task 2.8: the column and no document.
    await ctx.services.documents.remove(companyId, (await charterOf(agent.id))!.id);
    await ctx.request("PATCH", `${base(companyId)}/${agent.id}`, { charter: "Write long." });
    const items = await revisionsOf((await charterOf(agent.id))!.id);
    expect(items.map((row) => row.revisionNumber).sort()).toEqual([1, 2]);
    const first = await ctx.services.documents.revision(companyId, (await charterOf(agent.id))!.id, 1);
    expect(first).toMatchObject({ body: "Write short.", author: { kind: "system" }, summary: "The charter when its history started." });
  });

  /** The agent PATCH route is the operator's. An agent changes its charter with upsert_document and a reason. */
  it("an agent key gets 403 on another agent's charter, and on its own", async () => {
    const { body: one } = await hire({ name: "Juno Hale", title: "Writer", charter: "Write short." });
    const { body: two } = await hire({ name: "Ada Park", title: "Editor", charter: "Edit hard." });
    const other = await ctx.request("PATCH", `${base(companyId)}/${two.id}`, { charter: "Edit nothing." }, { authorization: `Bearer ${one.apiKey.token}` });
    expect(other.status).toBe(403);
    expect((await other.json()).error.code).toBe("operator_only");
    const own = await ctx.request("PATCH", `${base(companyId)}/${one.id}`, { charter: "Write nothing." }, { authorization: `Bearer ${one.apiKey.token}` });
    expect(own.status).toBe(403);
    expect((await own.json()).error.code).toBe("operator_only");
    expect((await (await ctx.request("GET", `${base(companyId)}/${one.id}`)).json()).charter).toBe("Write short.");
    expect((await (await ctx.request("GET", `${base(companyId)}/${two.id}`)).json()).charter).toBe("Edit hard.");
  });

  it("an agent key gets 403 on the restore route, and the charter stays", async () => {
    const { body: agent } = await hire({ name: "Juno Hale", title: "Writer", charter: "Write short." });
    await ctx.request("PATCH", `${base(companyId)}/${agent.id}`, { charter: "Write long." });
    const doc = await charterOf(agent.id);
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/documents/${doc!.id}/revisions/1/restore`, {}, { authorization: `Bearer ${agent.apiKey.token}` });
    expect(res.status).toBe(403);
    expect((await (await ctx.request("GET", `${base(companyId)}/${agent.id}`)).json()).charter).toBe("Write long.");
  });

  it("refuses a charter over 20,000 characters on the document routes", async () => {
    const { body: agent } = await hire({ name: "Juno Hale", title: "Writer", charter: "Write short." });
    const doc = await charterOf(agent.id);
    const res = await ctx.request("PUT", `/api/v1/companies/${companyId}/documents/${doc!.id}`, { body: "x".repeat(20_001), summary: "Longer." });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe("The charter is too long. Keep it under 20,000 characters.");
    expect((await (await ctx.request("GET", `${base(companyId)}/${agent.id}`)).json()).charter).toBe("Write short.");
    // A charter document made by hand has the same limit.
    await ctx.services.documents.remove(companyId, doc!.id);
    const created = await ctx.request("POST", `/api/v1/companies/${companyId}/documents`, { ownerKind: "agent", ownerId: agent.id, key: "charter", title: "Charter", body: "x".repeat(20_001) });
    expect(created.status).toBe(400);
    expect((await created.json()).error.message).toBe("The charter is too long. Keep it under 20,000 characters.");
  });
});
