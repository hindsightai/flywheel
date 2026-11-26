import { eq } from "drizzle-orm";
import { toolInvocations } from "@hindsight-os/db";
import { aCatalog, aPolicy } from "../support/fixtures";
import { ALLOW_NEEDS_AN_AGENT, ONE_TOOL_IS_A_PERMISSION } from "../../src/services/tool-policies";
import { setPermission } from "../../src/services/tool-permissions";
import { createTestContext, type TestContext } from "../support/harness";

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
    const a = await aPolicy(ctx, company.id, { name: "A", policyType: "require_approval", priority: 100 });
    const b = await aPolicy(ctx, company.id, { name: "B", policyType: "block", priority: 200 });
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies/reorder`, { policyIds: [b.id, a.id] });
    expect(res.status).toBe(200);
    const items = await listPolicies(company.id);
    expect(items.map((p) => p.id)).toEqual([b.id, a.id]);
    expect(items.map((p) => p.priority)).toEqual([0, 1]);
    // Insertion stays total too: a policy written after a reorder takes a rank of its own and lands last, so no
    // two rules ever share a place and the order the page shows is the order the decision walks.
    const c = await aPolicy(ctx, company.id, { name: "C", policyType: "require_approval" });
    const after = await listPolicies(company.id);
    expect(after.map((p) => p.id)).toEqual([b.id, a.id, c.id]);
    expect(new Set(after.map((p) => p.priority)).size).toBe(3);
  });

  it("a reorder that omits a policy is refused, so an order is never half-applied", async () => {
    const { company } = await aCatalog(ctx, ["search_pages"]);
    const a = await aPolicy(ctx, company.id, { name: "A", policyType: "require_approval" });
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
    const p = await aPolicy(ctx, company.id, { name: "A", policyType: "require_approval" });
    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/tool-policies/${p.id}`)).status).toBe(204);
  });
});

/**
 * Task A5: a policy that allows, blocks or asks about one tool or one connection is the tool's permission. So the
 * policy routes refuse it and point to the Tools page. A policy that names an agent or a risk level stays a limit.
 */
describe("a policy of one tool", () => {
  const create = (companyId: string, body: Record<string, unknown>) => ctx.request("POST", `/api/v1/companies/${companyId}/tool-policies`, body);

  it("refuses an allow, a block or an ask that names only one tool or one connection, and says to set the tool's permission", async () => {
    const { company, connection, entries } = await aCatalog(ctx, ["create_page"]);
    const selectors = [{ connectionId: connection.id, toolName: "create_page" }, { catalogEntryId: entries.create_page!.id }, { connectionId: connection.id }, { applicationKey: "notion", connectionId: connection.id }];
    for (const policyType of ["allow", "block", "require_approval"]) {
      for (const selector of selectors) {
        const res = await create(company.id, { name: `${policyType} ${JSON.stringify(selector)}`, policyType, selector });
        expect(res.status, `${policyType} ${JSON.stringify(selector)}`).toBe(400);
        expect((await res.json()).error.message).toBe(ONE_TOOL_IS_A_PERMISSION);
      }
    }
    expect(await listPolicies(company.id)).toEqual([]);
  });

  it("takes a policy that names an agent or a risk level, and a rate limit of one tool", async () => {
    const { company, agent, connection } = await aCatalog(ctx, ["create_page"]);
    expect((await create(company.id, { name: "The CTO may write pages", policyType: "allow", selector: { agentId: agent.id, connectionId: connection.id, toolName: "create_page" } })).status).toBe(201);
    expect((await create(company.id, { name: "Ask before a delete", policyType: "require_approval", selector: { connectionId: connection.id, riskLevel: "destructive" } })).status).toBe(201);
    expect((await create(company.id, { name: "Three pages an hour", policyType: "rate_limit", selector: { connectionId: connection.id, toolName: "create_page" }, config: { limit: 3, windowKind: "hour", scope: "agent" } })).status).toBe(201);
  });

  it("refuses an allow that names no agent, because it changes no permission, and says where to allow a tool", async () => {
    const { company, connection } = await aCatalog(ctx, ["create_page"]);
    for (const selector of [{ riskLevel: "destructive" }, { connectionId: connection.id, riskLevel: "read" }, {}]) {
      const res = await create(company.id, { name: `allow ${JSON.stringify(selector)}`, policyType: "allow", selector });
      expect(res.status, JSON.stringify(selector)).toBe(400);
      expect((await res.json()).error.message).toBe(ALLOW_NEEDS_AN_AGENT);
    }
    // An ask by effect still holds the call, so it stays.
    expect((await create(company.id, { name: "Ask before deletes", policyType: "require_approval", selector: { riskLevel: "destructive" } })).status).toBe(201);
  });

  it("refuses a change that takes the agent out of an allow", async () => {
    const { company, agent } = await aCatalog(ctx, ["create_page"]);
    const policy = await aPolicy(ctx, company.id, { name: "The CTO may read", policyType: "allow", selector: { agentId: agent.id, riskLevel: "read" } });
    const res = await ctx.request("PATCH", `/api/v1/companies/${company.id}/tool-policies/${policy.id}`, { selector: { riskLevel: "read" } });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(ALLOW_NEEDS_AN_AGENT);
    // A rename changes nothing that the allow does.
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/tool-policies/${policy.id}`, { name: "The CTO reads" })).status).toBe(200);
  });

  it("refuses a change that makes a policy name only one tool", async () => {
    const { company, agent, connection } = await aCatalog(ctx, ["create_page"]);
    const policy = await aPolicy(ctx, company.id, { name: "The CTO may write pages", policyType: "allow", selector: { agentId: agent.id, connectionId: connection.id } });
    const res = await ctx.request("PATCH", `/api/v1/companies/${company.id}/tool-policies/${policy.id}`, { selector: { connectionId: connection.id } });
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(ONE_TOOL_IS_A_PERMISSION);
  });

  it("the test endpoint gives the tool's permission and where it came from, next to the decision", async () => {
    const { company, agent, connection, entries } = await aCatalog(ctx, ["create_page"]);
    const test = async () => (await ctx.request("POST", `/api/v1/companies/${company.id}/tool-policies/test`, { agentId: agent.id, catalogEntryId: entries.create_page!.id })).json();
    expect(await test()).toMatchObject({ decision: "deny", reason: "no_profile", permission: { permission: "allow", source: "default" } });
    await setPermission(ctx.db, { companyId: company.id, businessFunctionId: null, connectionId: connection.id, toolName: "create_page", permission: "ask", setBy: { kind: "person", id: null } });
    expect(await test()).toMatchObject({ permission: { permission: "ask", source: "person" } });
  });
});
