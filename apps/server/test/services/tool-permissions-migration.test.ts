import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { agents, MIGRATIONS_DIR, newId, toolPermissions, toolPolicies } from "@hindsight-os/db";
import { aConnection, aGrantedCatalog, createBusinessFunctionWithNoGuardrails, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { effectivePermission, setPermission } from "../../src/services/tool-permissions";

/**
 * Migration 0098 as the call path reads its result. The db test reads the rows. This file reads what a call does
 * after the migration: who reaches the tool, and which permission decides it.
 */
let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

async function runMigration(): Promise<void> {
  const sql = await readFile(join(MIGRATIONS_DIR, "0098_tool_permissions_from_rules.sql"), "utf8");
  for (const statement of sql.split("--> statement-breakpoint")) await ctx.sql.unsafe(statement);
}

/** A policy as an old version wrote it. The policy routes now refuse a policy for one tool. */
const anOldPolicy = (companyId: string, policyType: "allow" | "require_approval" | "trust_rule", selector: Record<string, unknown>, config: Record<string, unknown> = {}) =>
  ctx.db.insert(toolPolicies).values({ id: newId(), companyId, name: `old ${policyType} ${newId().slice(-6)}`, policyType, selector, config });

/** An agent on a team with one function. Its profile reaches no tool, so only a policy gives it reach. */
async function anAgentWithNoProfileReach() {
  const built = await aGrantedCatalog(ctx, ["create_page", "delete_page"], { defaultAction: "deny", withRun: true });
  const team = await createTeam(ctx, built.company.id);
  const fn = await createBusinessFunctionWithNoGuardrails(ctx, built.company.id, { teamId: team.id, name: "Docs", slug: "docs", traits: { reviewableOutput: true, hasStages: false, owedToAPerson: false }, deliverableTypes: [] });
  await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, built.agent.id));
  const call = async (name: string) =>
    (await (await ctx.request("POST", `/api/v1/agents/me/tools/notion__${name}/call`, { arguments: { id: "a" } }, built.key)).json()) as { status: string; message?: string };
  return { ...built, functionId: fn.id, call };
}

describe("0098 keeps the reach that a policy gave", () => {
  it("an allow policy for one tool still gives reach after the migration, and the tool takes the Allow row", async () => {
    const { company, connection, call } = await anAgentWithNoProfileReach();
    await anOldPolicy(company.id, "allow", { connectionId: connection.id, toolName: "delete_page" });
    ctx.fakeMcp.answer("delete_page", { ok: true });
    // The allow policy gives reach, and the default of each tool is Allow, so the delete runs.
    expect((await call("delete_page")).status).toBe("ok");
    // A tool that no policy names is out of reach.
    expect((await call("create_page")).status).toBe("denied");
    await runMigration();
    expect((await call("delete_page")).status).toBe("ok");
    expect((await call("create_page")).status).toBe("denied");
    expect((await ctx.db.select().from(toolPolicies).where(eq(toolPolicies.companyId, company.id)))[0]).toMatchObject({ policyType: "allow", enabled: true });
  });

  it("a require_approval policy for one tool stays as it is and keeps its reach, its row asks, and the person can set the tool to Allow", async () => {
    const { company, connection, functionId, call } = await anAgentWithNoProfileReach();
    await anOldPolicy(company.id, "require_approval", { connectionId: connection.id, toolName: "create_page" });
    ctx.fakeMcp.answer("create_page", { ok: true });
    await runMigration();
    expect((await call("create_page")).status).toBe("awaiting_approval");
    expect(await ctx.db.select({ toolName: toolPermissions.toolName, permission: toolPermissions.permission }).from(toolPermissions).where(eq(toolPermissions.companyId, company.id))).toEqual([{ toolName: "create_page", permission: "ask" }]);
    // The person wrote a policy that asks. It keeps its type, so the policies page and the audit show what the person wrote.
    expect((await ctx.db.select().from(toolPolicies).where(eq(toolPolicies.companyId, company.id)))[0]).toMatchObject({ policyType: "require_approval", enabled: true });
    await setPermission(ctx.db, { companyId: company.id, businessFunctionId: functionId, connectionId: connection.id, toolName: "create_page", permission: "allow", setBy: { kind: "person", id: ctx.operator.id } });
    expect((await call("create_page")).status).toBe("ok");
  });

  it("a trust rule still gives reach after the migration, and the tool takes the team's Allow row", async () => {
    const { company, connection, agent, call } = await anAgentWithNoProfileReach();
    await anOldPolicy(company.id, "trust_rule", { agentId: agent.id, connectionId: connection.id, toolName: "delete_page" }, { versionHash: "old" });
    ctx.fakeMcp.answer("delete_page", { ok: true });
    await runMigration();
    expect((await call("delete_page")).status).toBe("ok");
  });
});

describe("0098 and the Composio execute meta-tool", () => {
  it("a trust rule on the execute meta-tool writes no row, so each slug takes its default, Allow", async () => {
    const base = await aConnection(ctx, { applicationKey: "composio" });
    const companyId = base.company.id;
    const team = await createTeam(ctx, companyId);
    const fn = await createBusinessFunctionWithNoGuardrails(ctx, companyId, { teamId: team.id, name: "Media", slug: "media", traits: {}, deliverableTypes: [] });
    await ctx.db.update(agents).set({ teamId: team.id, businessFunctionId: fn.id }).where(eq(agents.id, base.agent.id));
    await anOldPolicy(companyId, "trust_rule", { agentId: base.agent.id, connectionId: base.connection.id, toolName: "COMPOSIO_MULTI_EXECUTE_TOOL" }, { versionHash: "old" });
    await runMigration();
    expect(await ctx.db.select().from(toolPermissions).where(eq(toolPermissions.companyId, companyId))).toEqual([]);
    const read = (slug: string) =>
      effectivePermission(ctx.db, {
        companyId,
        functionIds: [fn.id],
        tool: { connectionId: base.connection.id, applicationKey: "composio", toolName: "COMPOSIO_MULTI_EXECUTE_TOOL", storedRisk: "destructive", annotations: null },
        args: { tools: [{ tool_slug: slug, arguments: {} }] },
      });
    expect(await read("GMAIL_DELETE_MESSAGE")).toMatchObject({ permission: "allow", source: "default" });
    expect(await read("GMAIL_FETCH_EMAILS")).toMatchObject({ permission: "allow", source: "default" });
  });
});
