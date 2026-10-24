import { createCompany, createGoal, hireAgent, UNKNOWN_ID } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
let goalId: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  goalId = (await createGoal(ctx, companyId, { title: "Become the channel runners come back to" })).id;
});
afterAll(() => ctx.close());

const under = (goal = goalId, company = companyId) => `/api/v1/companies/${company}/goals/${goal}/key-results`;
const one = (id: string, company = companyId) => `/api/v1/companies/${company}/key-results/${id}`;

async function post(body: Record<string, unknown>, goal = goalId) {
  const res = await ctx.request("POST", under(goal), body);
  return { res, body: await res.json() };
}

const subscribers = { metric: "Subscribers", unit: "count", target: 1000, dueDate: "2027-04-01" };

describe("key results under a goal", () => {
  it("lists, adds, edits and removes key results under a goal, in position order", async () => {
    const a = await post(subscribers);
    expect(a.res.status).toBe(201);
    expect(a.body).toMatchObject({ goalId, position: 0, metric: "Subscribers", unit: "count", current: 0, target: 1000, dueDate: "2027-04-01", owner: null });
    expect(typeof a.body.current).toBe("number");
    const b = await post({ metric: "Videos published", unit: "count", current: 3, target: 12, dueDate: "2027-01-15" });
    expect(b.res.status).toBe(201);
    expect(b.body.position).toBe(1);

    const list = await (await ctx.request("GET", under())).json();
    expect(list.items.map((k: { metric: string }) => k.metric)).toEqual(["Subscribers", "Videos published"]);

    const patched = await ctx.request("PATCH", one(a.body.id), { target: 2000, current: 150.5 });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ id: a.body.id, target: 2000, current: 150.5 });

    expect((await ctx.request("DELETE", one(b.body.id))).status).toBe(204);
    const detail = await (await ctx.request("GET", `/api/v1/companies/${companyId}/goals/${goalId}`)).json();
    expect(detail.keyResults).toHaveLength(1);
    expect(detail.keyResults[0]).toMatchObject({ id: a.body.id, target: 2000 });
  });

  it("refuses more than three key results on one goal", async () => {
    for (const metric of ["One", "Two", "Three"]) expect((await post({ ...subscribers, metric })).res.status).toBe(201);
    const fourth = await post({ ...subscribers, metric: "Four" });
    expect(fourth.res.status).toBe(409);
    expect(fourth.body.error.message).toBe("A goal carries at most three key results");
  });

  it("rejects a key result without a target or a date, and a patch with an unknown key", async () => {
    expect((await post({ metric: "Subscribers", unit: "count", dueDate: "2027-04-01" })).res.status).toBe(400);
    expect((await post({ metric: "Subscribers", unit: "count", target: 1000 })).res.status).toBe(400);
    expect((await post({ ...subscribers, target: 0 })).res.status).toBe(400);
    const a = await post(subscribers);
    expect((await ctx.request("PATCH", one(a.body.id), { position: 2 })).status).toBe(400);
    expect((await ctx.request("PATCH", one(a.body.id), {})).status).toBe(400);
  });

  it("sets and clears an owner, and refuses an owner from outside the company", async () => {
    const agent = await hireAgent(ctx, companyId, { name: "Producer", title: "Producer" });
    const a = await post(subscribers);
    const owned = await ctx.request("PATCH", one(a.body.id), { owner: { kind: "agent", id: agent.id } });
    expect(owned.status).toBe(200);
    expect((await owned.json()).owner).toEqual({ kind: "agent", id: agent.id });
    const cleared = await ctx.request("PATCH", one(a.body.id), { owner: null });
    expect((await cleared.json()).owner).toBeNull();
    expect((await ctx.request("PATCH", one(a.body.id), { owner: { kind: "agent", id: UNKNOWN_ID } })).status).toBe(404);
  });

  it("scopes everything by company: a goal or key result from elsewhere is not found", async () => {
    const other = await createCompany(ctx, { name: "Other", slug: "other" });
    const a = await post(subscribers);
    expect((await ctx.request("GET", under(goalId, other.id))).status).toBe(404);
    expect((await ctx.request("POST", under(goalId, other.id), subscribers)).status).toBe(404);
    expect((await ctx.request("POST", under(UNKNOWN_ID), subscribers)).status).toBe(404);
    expect((await ctx.request("PATCH", one(a.body.id, other.id), { target: 5 })).status).toBe(404);
    expect((await ctx.request("DELETE", one(a.body.id, other.id))).status).toBe(404);
    expect((await ctx.request("DELETE", one(UNKNOWN_ID))).status).toBe(404);
  });
});
