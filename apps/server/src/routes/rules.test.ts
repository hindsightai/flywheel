import { asAgent, createBusinessFunction, createCompany, createTeam, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

/**
 * Rules: one sentence from the person that every agent obeys until the person changes it.
 *
 * Only a person creates, changes, drops or accepts a rule. An agent can only propose one.
 * A change writes a new row, so the history of a rule is its rows.
 */
let ctx: TestContext;
let companyId: string;
let functionId: string;

beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const teamId = (await createTeam(ctx, companyId)).id;
  functionId = (await createBusinessFunction(ctx, companyId, { teamId, name: "Generated Genius AI", slug: "generated-genius-ai" })).id;
});
afterAll(() => ctx.close());

const base = () => `/api/v1/companies/${companyId}/rules`;

type RuleBody = { id: string; text: string; status: string; source: string; businessFunctionId: string | null; replacesRuleId: string | null; retiredAt: string | null; act: string | null };

async function created(body: Record<string, unknown>): Promise<RuleBody> {
  const res = await ctx.request("POST", base(), body);
  expect(res.status, await res.clone().text()).toBe(201);
  return res.json();
}

const listed = async (query = ""): Promise<RuleBody[]> => {
  const res = await ctx.request("GET", `${base()}${query}`);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()).items;
};

const history = async (id: string): Promise<RuleBody[]> => {
  const res = await ctx.request("GET", `${base()}/${id}/history`);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()).items;
};

async function anAgentKey(): Promise<string> {
  const agent = (await hireAgent(ctx, companyId, { role: "general", name: "Ada Vance" })) as { apiKey: { token: string } };
  return agent.apiKey.token;
}

describe("a person writes a rule", () => {
  it("lists it as active, from the person", async () => {
    const rule = await created({ businessFunctionId: functionId, text: "Hold every video for my approval before it goes out.", act: "send_out_deliverable" });
    expect(rule).toMatchObject({ status: "active", source: "person", businessFunctionId: functionId, act: "send_out_deliverable", replacesRuleId: null, retiredAt: null });
    expect((await listed()).map((row) => row.id)).toEqual([rule.id]);
  });

  it("lists the rules for every team beside the rules of one function", async () => {
    const everyTeam = await created({ text: "Ask me first before you spend more than $50 in a day.", act: "spend" });
    const one = await created({ businessFunctionId: functionId, text: "Never name a competing memory product in a post." });
    expect(everyTeam.businessFunctionId).toBeNull();
    expect((await listed(`?businessFunctionId=${functionId}`)).map((row) => row.id).sort()).toEqual([everyTeam.id, one.id].sort());
    expect((await listed(`?businessFunctionId=${UNKNOWN_ID}`)).map((row) => row.id)).toEqual([everyTeam.id]);
  });

  it("refuses a function that is not this organization's", async () => {
    const res = await ctx.request("POST", base(), { businessFunctionId: UNKNOWN_ID, text: "Never post on a Sunday." });
    expect(res.status).toBe(404);
  });
});

describe("a person changes a rule", () => {
  it("lists only the new sentence, and the history shows both, oldest first", async () => {
    const first = await created({ businessFunctionId: functionId, text: "Hold every video for my approval." });
    const res = await ctx.request("PATCH", `${base()}/${first.id}`, { text: "Hold every video for my approval before it goes out." });
    expect(res.status, await res.clone().text()).toBe(200);
    const second = (await res.json()) as RuleBody;
    expect(second).toMatchObject({ text: "Hold every video for my approval before it goes out.", status: "active", source: "person", replacesRuleId: first.id });

    expect((await listed()).map((row) => row.text)).toEqual(["Hold every video for my approval before it goes out."]);

    for (const id of [first.id, second.id]) {
      const rows = await history(id);
      expect(rows.map((row) => row.text)).toEqual(["Hold every video for my approval.", "Hold every video for my approval before it goes out."]);
      expect(rows[0]?.retiredAt).not.toBeNull();
      expect(rows[1]?.retiredAt).toBeNull();
    }
  });

  it("refuses a change to a rule that a later row replaced", async () => {
    const first = await created({ text: "Never post on a Sunday." });
    await ctx.request("PATCH", `${base()}/${first.id}`, { text: "Never post on a Saturday or a Sunday." });
    const again = await ctx.request("PATCH", `${base()}/${first.id}`, { text: "Never post on a Monday." });
    expect(again.status).toBe(409);
  });
});

describe("a person drops a rule", () => {
  it("no longer lists it, and the history keeps it as dropped", async () => {
    const rule = await created({ text: "Never post on a Sunday." });
    const res = await ctx.request("POST", `${base()}/${rule.id}/drop`);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ status: "dropped", replacesRuleId: rule.id });

    expect(await listed()).toEqual([]);
    expect((await history(rule.id)).map((row) => row.status)).toEqual(["active", "dropped"]);
  });
});

describe("an agent proposes a rule", () => {
  it("lists it as proposed, and a person accepts it", async () => {
    const token = await anAgentKey();
    const res = await ctx.request("POST", "/api/v1/agents/me/rules", { businessFunctionId: functionId, text: "When two functions want the same slot, my own function keeps it." }, asAgent(token));
    expect(res.status, await res.clone().text()).toBe(201);
    const proposal = (await res.json()) as RuleBody;
    expect(proposal).toMatchObject({ status: "proposed", source: "proposed", businessFunctionId: functionId });
    expect((await listed()).map((row) => [row.id, row.status])).toEqual([[proposal.id, "proposed"]]);

    const accepted = await ctx.request("POST", `${base()}/${proposal.id}/accept`);
    expect(accepted.status, await accepted.clone().text()).toBe(200);
    const rule = (await accepted.json()) as RuleBody;
    expect(rule).toMatchObject({ status: "active", source: "proposed", replacesRuleId: proposal.id });
    expect((await listed()).map((row) => [row.id, row.status])).toEqual([[rule.id, "active"]]);
  });

  it("lets a person drop a proposal", async () => {
    const token = await anAgentKey();
    const proposal = (await (await ctx.request("POST", "/api/v1/agents/me/rules", { text: "Post twice a day." }, asAgent(token))).json()) as RuleBody;
    const res = await ctx.request("POST", `${base()}/${proposal.id}/drop`);
    expect(res.status).toBe(200);
    expect(await listed()).toEqual([]);
  });

  it("refuses to accept a rule that is not a proposal", async () => {
    const rule = await created({ text: "Never post on a Sunday." });
    expect((await ctx.request("POST", `${base()}/${rule.id}/accept`)).status).toBe(409);
  });

  it("refuses a proposal from a person", async () => {
    expect((await ctx.request("POST", "/api/v1/agents/me/rules", { text: "Post twice a day." })).status).toBe(401);
  });
});

describe("an agent cannot change a rule", () => {
  it("gets 403 on create, change and drop", async () => {
    const rule = await created({ text: "Never post on a Sunday." });
    const token = await anAgentKey();
    expect((await ctx.request("POST", base(), { text: "Post on Sundays." }, asAgent(token))).status).toBe(403);
    expect((await ctx.request("PATCH", `${base()}/${rule.id}`, { text: "Post on Sundays." }, asAgent(token))).status).toBe(403);
    expect((await ctx.request("POST", `${base()}/${rule.id}/drop`, undefined, asAgent(token))).status).toBe(403);
    expect((await ctx.request("POST", `${base()}/${rule.id}/accept`, undefined, asAgent(token))).status).toBe(403);
    expect((await history(rule.id)).map((row) => row.text)).toEqual(["Never post on a Sunday."]);
  });
});

describe("another organization's rule", () => {
  it("is not found", async () => {
    const rule = await created({ text: "Never post on a Sunday." });
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })).id;
    const elsewhere = `/api/v1/companies/${other}/rules/${rule.id}`;
    expect((await ctx.request("GET", `${elsewhere}/history`)).status).toBe(404);
    expect((await ctx.request("PATCH", elsewhere, { text: "Post on Sundays." })).status).toBe(404);
    expect((await ctx.request("POST", `${elsewhere}/drop`)).status).toBe(404);
    expect((await ctx.request("POST", `${elsewhere}/accept`)).status).toBe(404);
    expect((await (await ctx.request("GET", `/api/v1/companies/${other}/rules`)).json()).items).toEqual([]);
  });
});
