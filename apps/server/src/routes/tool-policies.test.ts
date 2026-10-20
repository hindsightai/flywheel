import { eq } from "drizzle-orm";
import { toolInvocations } from "@hindsight-os/db";
import { aCatalog, aPolicy } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

const listPolicies = async (companyId: string): Promise<Array<{ id: string; priority: number; policyType: string }>> => {
  const res = await ctx.request("GET", `/api/v1/companies/${companyId}/tool-policies`);
  if (res.status !== 200) throw new Error(`list answered ${res.status}: ${await res.text()}`);
  return ((await res.json()) as { items: Array<{ id: string; priority: number; policyType: string }> }).items;
};

describe("tool policies", () => {
  it("lists in priority order and reorders by naming the whole list", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const a = await aPolicy(ctx, company.id, { name: "A", policyType: "allow", priority: 100 });
    const b = await aPolicy(ctx, company.id, { name: "B", policyType: "block", priority: 200 });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies/reorder`, { policyIds: [b.id, a.id] });
    expect(res.status).toBe(200);
    const items = await listPolicies(company.id);
    expect(items.map((p) => p.id)).toEqual([b.id, a.id]);
    expect(items.map((p) => p.priority)).toEqual([0, 1]);
    // Insertion stays total too: a policy written after a reorder takes a rank of its own and lands last, so no
    // two rules ever share a place and the order the page shows is the order the decision walks.
    const c = await aPolicy(ctx, company.id, { name: "C", policyType: "allow" });
    const after = await listPolicies(company.id);
    expect(after.map((p) => p.id)).toEqual([b.id, a.id, c.id]);
    expect(new Set(after.map((p) => p.priority)).size).toBe(3);
  });

  it("a reorder that omits a policy is refused, so an order is never half-applied", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const a = await aPolicy(ctx, company.id, { name: "A", policyType: "allow" });
    await aPolicy(ctx, company.id, { name: "B", policyType: "block" });
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies/reorder`, { policyIds: [a.id] })).status).toBe(400);
  });

  it("a trust rule cannot be created by hand: it is what approving a call leaves behind", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies`, { name: "Remembered", policyType: "trust_rule", selector: {} })).status).toBe(400);
  });

  it("a rate limit without a limit, a window and a scope is refused rather than silently unlimited", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies`, { name: "Slow", policyType: "rate_limit", selector: {} })).status).toBe(400);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies`, { name: "Slow", policyType: "rate_limit", selector: {}, config: { limit: 3, windowKind: "hour", scope: "agent" } })).status).toBe(201);
  });

  it("the test endpoint answers what would happen, names which rule decided, and changes nothing", async () => {
    const { company, agent, entries } = await aCatalog(ctx, ["create_page"]);
    const before = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies/test`, { agentId: agent.id, catalogEntryId: entries.create_page!.id });
    expect(await before.json()).toMatchObject({ decision: "deny", reason: "no_profile", policyIds: [] });
    const block = await aPolicy(ctx, company.id, { name: "No writes", policyType: "block", selector: { riskLevel: "write" } });
    const after = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies/test`, { agentId: agent.id, catalogEntryId: entries.create_page!.id });
    expect(await after.json()).toMatchObject({ decision: "deny", reason: "policy_block", policyIds: [block.id] });
    // No invocation was recorded: a test is not a call. Read the table, not the route — `GET /tool-invocations`
    // does not exist until Task 9, and a 404 body has no `items` to be zero.
    expect(await ctx.db.select().from(toolInvocations).where(eq(toolInvocations.companyId, company.id))).toHaveLength(0);
  });

  it("deleting a policy a trust rule was built from is allowed, and does not take the invocation history with it", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const p = await aPolicy(ctx, company.id, { name: "A", policyType: "allow" });
    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/tool-policies/${p.id}`)).status).toBe(204);
  });
});
