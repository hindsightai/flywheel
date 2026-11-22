import { and, asc, eq, isNull } from "drizzle-orm";
import { agents, newId, connectorScopes, rules, taskInteractions, toolAuditEvents, toolCatalogEntries, toolConnections, toolInvocations, toolPermissions } from "@hindsight-os/db";
import { ALLOW_EVERY_OTHER_TOOL_NEEDS_CONFIRM, EVERY_OTHER_TOOL_INCLUDES_RISKY } from "@hindsight-os/shared";
import { aGrantedCatalog, asAgent, createBusinessFunction, createBusinessFunctionWithNoGuardrails, createCompany, createTeam } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { LOCAL_BROWSER_URL } from "../services/browsers";
import { toolsOfConnection } from "../services/connection-reach";
import { setPermission } from "../services/tool-permissions";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const person = { kind: "person" as const, id: null };

interface Setting {
  toolName: string;
  phrase: string;
  effect: string | null;
  permission: string | null;
  source: string;
  scope: string | null;
  defaultPermission: string | null;
}
interface Listed {
  businessFunctionId: string | null;
  items: Array<{ connectionId: string; name: string; applicationKey: string; tools: Setting[] }>;
}

/** One agent on a team with one function, and a catalog the agent's profile reaches in full. */
async function aTeam(toolNames: string[], over: { applicationKey?: string } = {}) {
  const built = await aGrantedCatalog(ctx, toolNames, { defaultAction: "allow", withRun: true, ...(over.applicationKey ? { applicationKey: over.applicationKey } : {}) });
  const team = await createTeam(ctx, built.company.id);
  const fn = await createBusinessFunctionWithNoGuardrails(ctx, built.company.id, { teamId: team.id, name: "docs", slug: "docs", traits: { reviewableOutput: true, hasStages: false, owedToAPerson: false }, deliverableTypes: [] });
  await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, built.agent.id));
  const set = (toolName: string, permission: "allow" | "ask" | "off", businessFunctionId: string | null = fn.id) =>
    setPermission(ctx.db, { companyId: built.company.id, businessFunctionId, connectionId: built.connection.id, toolName, permission, setBy: person });
  const prefix = over.applicationKey ?? "notion";
  const call = (name: string, args: Record<string, unknown> = {}) => ctx.request("POST", `/api/v1/agents/me/tools/${prefix}__${name}/call`, { arguments: args }, built.key);
  const base = `/api/v1/companies/${built.company.id}/tool-permissions`;
  const list = async (functionId: string | null = fn.id): Promise<Listed> => {
    const res = await ctx.request("GET", functionId ? `${base}?businessFunctionId=${functionId}` : base);
    expect(res.status, await res.clone().text()).toBe(200);
    return (await res.json()) as Listed;
  };
  const toolsOf = async (functionId: string | null = fn.id, connectionId = built.connection.id) => (await list(functionId)).items.find((item) => item.connectionId === connectionId)?.tools ?? [];
  return { ...built, teamId: team.id, functionId: fn.id, set, call, base, list, toolsOf };
}

const rowsOf = async (companyId: string) => ctx.db.select().from(toolPermissions).where(eq(toolPermissions.companyId, companyId));
// The rows come back in no fixed order. A uuid v7 id keeps the order of the writes.
const auditOf = async (companyId: string) => (await ctx.db.select().from(toolAuditEvents).where(eq(toolAuditEvents.companyId, companyId)).orderBy(asc(toolAuditEvents.createdAt), asc(toolAuditEvents.id))).filter((event) => event.type === "permission_set");

describe("GET /tool-permissions", () => {
  it("lists each tool of a connection with its phrase, effect, setting, source, scope and default", async () => {
    const { toolsOf, set } = await aTeam(["delete_file", "update_page"]);
    await set("update_page", "ask");
    expect(await toolsOf()).toEqual([
      { toolName: "delete_file", phrase: "delete file", note: null, effect: "delete", permission: "ask", source: "default", scope: null, defaultPermission: "ask" },
      { toolName: "update_page", phrase: "update page", note: null, effect: "other", permission: "ask", source: "person", scope: "team", defaultPermission: "allow" },
    ]);
  });

  it("gives a built-in browser tool its phrase from the browser phrases", async () => {
    const { connection, toolsOf } = await aTeam(["browser_end"], { applicationKey: "hindsight_browser" });
    await ctx.db.update(toolConnections).set({ config: { url: LOCAL_BROWSER_URL } }).where(eq(toolConnections.id, connection.id));
    await ctx.db.update(toolCatalogEntries).set({ riskLevel: "destructive", annotations: null }).where(eq(toolCatalogEntries.connectionId, connection.id));
    expect(await toolsOf()).toEqual([
      expect.objectContaining({ toolName: "browser_end", phrase: "close a browser window", permission: "allow", source: "default", defaultPermission: "allow" }),
    ]);
  });

  it("shows a row for every team as the team's setting, with the scope everyTeam, and Off for every team wins over the team's Allow", async () => {
    const { set, toolsOf } = await aTeam(["update_page"]);
    await set("update_page", "off", null);
    await set("update_page", "allow");
    expect(await toolsOf()).toEqual([expect.objectContaining({ toolName: "update_page", permission: "off", source: "person", scope: "everyTeam" })]);
  });

  it("with no team, lists only the rows for every team", async () => {
    const { set, toolsOf } = await aTeam(["update_page", "create_page"]);
    await set("update_page", "ask");
    await set("create_page", "off", null);
    expect(await toolsOf(null)).toEqual([
      expect.objectContaining({ toolName: "create_page", permission: "off", source: "person", scope: "everyTeam" }),
      expect.objectContaining({ toolName: "update_page", permission: "allow", source: "default", scope: null }),
    ]);
  });

  it("leaves out a connection that the team cannot reach", async () => {
    const { company, connection, list } = await aTeam(["update_page"]);
    const tools = await toolsOfConnection(ctx.db, company.id, connection.id);
    for (const tool of tools!) await ctx.db.insert(connectorScopes).values({ companyId: company.id, connectionId: connection.id, identity: tool.identity, scope: "teams" });
    expect((await list()).items).toHaveLength(0);
    // The list for every team still holds it.
    expect((await list(null)).items.map((item) => item.connectionId)).toEqual([connection.id]);
  });

  it("refuses a team of another organization with 404", async () => {
    const { functionId } = await aTeam(["update_page"]);
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })) as { id: string };
    expect((await ctx.request("GET", `/api/v1/companies/${other.id}/tool-permissions?businessFunctionId=${functionId}`)).status).toBe(404);
  });

  it("lists for Composio each slug with a row or a past call, and one row for every other tool", async () => {
    const { connection, set, call, toolsOf } = await aTeam(["COMPOSIO_MULTI_EXECUTE_TOOL", "COMPOSIO_MANAGE_CONNECTIONS"], { applicationKey: "composio" });
    ctx.fakeMcp.answer("COMPOSIO_MULTI_EXECUTE_TOOL", { ok: true });
    await call("COMPOSIO_MULTI_EXECUTE_TOOL", { tools: [{ tool_slug: "GMAIL_FETCH_EMAILS", arguments: {} }] });
    await set("SLACK_DELETE_MESSAGE", "off");
    const tools = await toolsOf(undefined, connection.id);
    expect(tools.map((tool) => tool.toolName)).toEqual(["COMPOSIO_MANAGE_CONNECTIONS", "GMAIL_FETCH_EMAILS", "SLACK_DELETE_MESSAGE", "*"]);
    expect(tools.find((tool) => tool.toolName === "COMPOSIO_MANAGE_CONNECTIONS")).toMatchObject({ permission: "ask", source: "default", defaultPermission: "ask" });
    expect(tools.find((tool) => tool.toolName === "GMAIL_FETCH_EMAILS")).toMatchObject({ phrase: "Gmail: fetch emails", effect: "other", permission: "allow", source: "default" });
    expect(tools.find((tool) => tool.toolName === "SLACK_DELETE_MESSAGE")).toMatchObject({ effect: "delete", permission: "off", source: "person", scope: "team", defaultPermission: "ask" });
    // The `*` row also holds each slug that deletes, spends or publishes. Each slug keeps its own default.
    expect(tools.find((tool) => tool.toolName === "*")).toEqual({ toolName: "*", phrase: "Every other tool", note: EVERY_OTHER_TOOL_INCLUDES_RISKY, effect: "includesRisky", permission: null, source: "default", scope: null, defaultPermission: "eachTool" });
    expect(tools.find((tool) => tool.toolName === "GMAIL_FETCH_EMAILS")).toMatchObject({ note: null });
    await set("*", "ask", null);
    expect((await toolsOf(undefined, connection.id)).find((tool) => tool.toolName === "*")).toMatchObject({ permission: "ask", source: "person", scope: "everyTeam" });
  });
});

describe("PUT and DELETE /tool-permissions", () => {
  it("sets the choice for one team, writes an audit event with the old and the new value, and clears it", async () => {
    const { company, connection, functionId, base, toolsOf } = await aTeam(["update_page"]);
    const put = await ctx.request("PUT", base, { businessFunctionId: functionId, connectionId: connection.id, toolName: "update_page", permission: "ask" });
    expect(put.status, await put.clone().text()).toBe(200);
    expect(await put.json()).toEqual({ businessFunctionId: functionId, connectionId: connection.id, toolName: "update_page", scope: "team", permission: "ask", previous: null, released: 0, overriddenBy: [] });
    expect(await toolsOf()).toEqual([expect.objectContaining({ permission: "ask", source: "person", scope: "team" })]);
    expect((await ctx.request("PUT", base, { businessFunctionId: functionId, connectionId: connection.id, toolName: "update_page", permission: "off" })).status).toBe(200);

    const del = await ctx.request("DELETE", `${base}?businessFunctionId=${functionId}&connectionId=${connection.id}&toolName=update_page`);
    expect(del.status, await del.clone().text()).toBe(200);
    expect(await del.json()).toMatchObject({ scope: "team", permission: null, previous: "off" });
    expect(await rowsOf(company.id)).toHaveLength(0);
    expect(await toolsOf()).toEqual([expect.objectContaining({ permission: "allow", source: "default" })]);

    const events = await auditOf(company.id);
    expect(events.map((event) => event.details)).toEqual([
      expect.objectContaining({ permission: "ask", previous: null, businessFunctionId: functionId, toolName: "update_page" }),
      expect.objectContaining({ permission: "off", previous: "ask" }),
      expect.objectContaining({ permission: null, previous: "off" }),
    ]);
    expect(events.every((event) => event.actorKind === "user" && event.actorId === ctx.operator.id && event.connectionId === connection.id)).toBe(true);
  });

  it("with a null team sets the choice for every team, and the response says so", async () => {
    const { company, connection, base } = await aTeam(["update_page"]);
    const put = await ctx.request("PUT", base, { businessFunctionId: null, connectionId: connection.id, toolName: "update_page", permission: "off" });
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ businessFunctionId: null, scope: "everyTeam", permission: "off" });
    expect(await rowsOf(company.id)).toEqual([expect.objectContaining({ businessFunctionId: null, toolName: "update_page", permission: "off", setByKind: "person", setById: ctx.operator.id })]);
    const del = await ctx.request("DELETE", `${base}?connectionId=${connection.id}&toolName=update_page`);
    expect(await del.json()).toMatchObject({ businessFunctionId: null, scope: "everyTeam", permission: null, previous: "off" });
  });

  it("writes a Composio slug in upper case", async () => {
    const { company, connection, functionId, base } = await aTeam(["COMPOSIO_MULTI_EXECUTE_TOOL"], { applicationKey: "composio" });
    expect((await ctx.request("PUT", base, { businessFunctionId: functionId, connectionId: connection.id, toolName: "gmail_delete_message", permission: "allow" })).status).toBe(200);
    expect(await rowsOf(company.id)).toEqual([expect.objectContaining({ toolName: "GMAIL_DELETE_MESSAGE" })]);
  });

  it("refuses an agent's token with 403 and writes nothing", async () => {
    const { company, connection, functionId, base, agent } = await aTeam(["update_page"]);
    const body = { businessFunctionId: functionId, connectionId: connection.id, toolName: "update_page", permission: "allow" };
    expect((await ctx.request("PUT", base, body, asAgent(agent.apiKey.token))).status).toBe(403);
    expect((await ctx.request("DELETE", `${base}?businessFunctionId=${functionId}&connectionId=${connection.id}&toolName=update_page`, undefined, asAgent(agent.apiKey.token))).status).toBe(403);
    expect(await rowsOf(company.id)).toHaveLength(0);
    expect(await auditOf(company.id)).toHaveLength(0);
  });

  it("refuses a member without tools:configure with 403 and writes nothing", async () => {
    const { company, connection, functionId, base } = await aTeam(["update_page"]);
    const role = vi.spyOn(ctx.slots.TENANCY, "role").mockResolvedValue("operator");
    try {
      const put = await ctx.request("PUT", base, { businessFunctionId: functionId, connectionId: connection.id, toolName: "update_page", permission: "allow" });
      expect(put.status).toBe(403);
      expect((await put.json()).error.details).toMatchObject({ capability: "tools:configure" });
      expect((await ctx.request("DELETE", `${base}?businessFunctionId=${functionId}&connectionId=${connection.id}&toolName=update_page`)).status).toBe(403);
    } finally {
      role.mockRestore();
    }
    expect(await rowsOf(company.id)).toHaveLength(0);
  });

  it("refuses a connection or a team of another organization with 404", async () => {
    const mine = await aTeam(["update_page"]);
    const other = (await createCompany(ctx, { name: "Other", slug: "other" })) as { id: string };
    const otherTeam = await createTeam(ctx, other.id);
    const otherFn = await createBusinessFunctionWithNoGuardrails(ctx, other.id, { teamId: otherTeam.id, name: "ops", slug: "ops", traits: { reviewableOutput: true, hasStages: false, owedToAPerson: false }, deliverableTypes: [] });
    // The connection of this organization, written through the route of another organization.
    expect((await ctx.request("PUT", `/api/v1/companies/${other.id}/tool-permissions`, { businessFunctionId: null, connectionId: mine.connection.id, toolName: "update_page", permission: "allow" })).status).toBe(404);
    // A team of another organization, with the connection of this organization.
    expect((await ctx.request("PUT", mine.base, { businessFunctionId: otherFn.id, connectionId: mine.connection.id, toolName: "update_page", permission: "allow" })).status).toBe(404);
    expect((await ctx.request("DELETE", `${mine.base}?businessFunctionId=${otherFn.id}&connectionId=${mine.connection.id}&toolName=update_page`)).status).toBe(404);
    // A tool that the connection does not hold.
    expect((await ctx.request("PUT", mine.base, { businessFunctionId: null, connectionId: mine.connection.id, toolName: "no_such_tool", permission: "allow" })).status).toBe(404);
    expect(await rowsOf(mine.company.id)).toHaveLength(0);
    expect(await rowsOf(other.id)).toHaveLength(0);
  });

  it("a PUT to Allow lets go a call that waits for that tool, and leaves a call of another tool waiting", async () => {
    const { company, connection, functionId, base, set, call } = await aTeam(["update_page", "create_page"]);
    ctx.fakeMcp.answer("update_page", { ok: true });
    await set("update_page", "ask");
    await set("create_page", "ask");
    expect(await (await call("update_page", { id: "p-1" })).json()).toMatchObject({ status: "awaiting_approval" });
    expect(await (await call("create_page", { title: "one" })).json()).toMatchObject({ status: "awaiting_approval" });

    const put = await ctx.request("PUT", base, { businessFunctionId: functionId, connectionId: connection.id, toolName: "update_page", permission: "allow" });
    expect(put.status, await put.clone().text()).toBe(200);
    expect(await put.json()).toMatchObject({ permission: "allow", previous: "ask", released: 1 });
    expect(ctx.fakeMcp.calls.map((one) => one.name)).toEqual(["update_page"]);
    const held = (await ctx.db.select().from(taskInteractions).where(and(eq(taskInteractions.companyId, company.id), eq(taskInteractions.kind, "approve")))).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    expect(held.map((row) => row.status)).toEqual(["accepted", "pending"]);
  });

  it("a PUT to Off lets go nothing", async () => {
    const { connection, base, set, call } = await aTeam(["update_page"]);
    await set("update_page", "ask");
    expect(await (await call("update_page", { id: "p-1" })).json()).toMatchObject({ status: "awaiting_approval" });
    const put = await ctx.request("PUT", base, { businessFunctionId: null, connectionId: connection.id, toolName: "update_page", permission: "off" });
    expect(await put.json()).toMatchObject({ released: 0 });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  it("a DELETE that leaves the tool at a default that allows the call lets the waiting call go", async () => {
    const { company, connection, functionId, base, set, call } = await aTeam(["update_page", "delete_page"]);
    ctx.fakeMcp.answer("update_page", { ok: true });
    await set("update_page", "ask");
    expect(await (await call("update_page", { id: "p-1" })).json()).toMatchObject({ status: "awaiting_approval" });
    // delete_page asks by its default, so a clear of a row on another tool leaves it waiting.
    expect(await (await call("delete_page", { id: "p-2" })).json()).toMatchObject({ status: "awaiting_approval" });
    const del = await ctx.request("DELETE", `${base}?businessFunctionId=${functionId}&connectionId=${connection.id}&toolName=update_page`);
    expect(del.status, await del.clone().text()).toBe(200);
    expect(await del.json()).toMatchObject({ permission: null, previous: "ask", released: 1 });
    expect(ctx.fakeMcp.calls.map((one) => one.name)).toEqual(["update_page"]);
    const held = (await ctx.db.select().from(taskInteractions).where(and(eq(taskInteractions.companyId, company.id), eq(taskInteractions.kind, "approve")))).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    expect(held.map((row) => row.status)).toEqual(["accepted", "pending"]);
  });

  it("refuses a PUT on a Composio execute meta-tool with 400, because the call path reads the slugs it runs", async () => {
    const { company, connection, base } = await aTeam(["COMPOSIO_MULTI_EXECUTE_TOOL"], { applicationKey: "composio" });
    for (const toolName of ["COMPOSIO_MULTI_EXECUTE_TOOL", "composio_execute_tool"]) {
      expect((await ctx.request("PUT", base, { businessFunctionId: null, connectionId: connection.id, toolName, permission: "off" })).status).toBe(400);
    }
    expect(await rowsOf(company.id)).toHaveLength(0);
  });

  it("lists the teams whose own rows still decide after a PUT for every team", async () => {
    const { connection, functionId, base, set } = await aTeam(["update_page"]);
    await set("update_page", "ask");
    const put = await ctx.request("PUT", base, { businessFunctionId: null, connectionId: connection.id, toolName: "update_page", permission: "allow" });
    expect(await put.json()).toMatchObject({ scope: "everyTeam", overriddenBy: [{ businessFunctionId: functionId, permission: "ask" }] });
    // Off for every team wins over each team row, so no team row still decides.
    const off = await ctx.request("PUT", base, { businessFunctionId: null, connectionId: connection.id, toolName: "update_page", permission: "off" });
    expect(await off.json()).toMatchObject({ overriddenBy: [] });
  });
});

describe("Allow on every other tool of Composio", () => {
  it("needs confirmAllowsRisky, and Ask me first and Off need no confirm", async () => {
    const { company, connection, base } = await aTeam(["COMPOSIO_MULTI_EXECUTE_TOOL"], { applicationKey: "composio" });
    const body = { businessFunctionId: null, connectionId: connection.id, toolName: "*" };
    const refused = await ctx.request("PUT", base, { ...body, permission: "allow" });
    expect(refused.status).toBe(400);
    expect((await refused.json()).error.message).toBe(ALLOW_EVERY_OTHER_TOOL_NEEDS_CONFIRM);
    expect(await rowsOf(company.id)).toHaveLength(0);
    expect((await ctx.request("PUT", base, { ...body, permission: "ask" })).status).toBe(200);
    expect((await ctx.request("PUT", base, { ...body, permission: "off" })).status).toBe(200);
    const confirmed = await ctx.request("PUT", base, { ...body, permission: "allow", confirmAllowsRisky: true });
    expect(confirmed.status, await confirmed.clone().text()).toBe(200);
    expect(await rowsOf(company.id)).toEqual([expect.objectContaining({ toolName: "*", permission: "allow" })]);
    const events = await auditOf(company.id);
    expect(events.at(-1)!.details).toMatchObject({ permission: "allow", confirmAllowsRisky: true });
    expect(events[0]!.details).toMatchObject({ permission: "ask", confirmAllowsRisky: false });
  });
});

describe("the slugs that a past call stores", () => {
  const stored = async (companyId: string) => {
    const [row] = await ctx.db.select().from(toolInvocations).where(eq(toolInvocations.companyId, companyId));
    return row!.argumentsSummary?.slugs;
  };

  it("keeps at most 20 slugs", async () => {
    const { company, call } = await aTeam(["COMPOSIO_MULTI_EXECUTE_TOOL"], { applicationKey: "composio" });
    ctx.fakeMcp.answer("COMPOSIO_MULTI_EXECUTE_TOOL", { ok: true });
    const tools = Array.from({ length: 30 }, (_, n) => ({ tool_slug: `gmail_fetch_emails_${n}`, arguments: {} }));
    await call("COMPOSIO_MULTI_EXECUTE_TOOL", { tools });
    const slugs = await stored(company.id);
    expect(slugs).toHaveLength(20);
    expect(slugs!.every((slug) => /^[A-Z0-9_]{1,100}$/.test(slug))).toBe(true);
  });

  it("keeps only slugs of letters, digits and underscores of at most 100 characters", async () => {
    const { company, call } = await aTeam(["COMPOSIO_MULTI_EXECUTE_TOOL"], { applicationKey: "composio" });
    ctx.fakeMcp.answer("COMPOSIO_MULTI_EXECUTE_TOOL", { ok: true });
    const tools = ["gmail_fetch_emails", "GMAIL DROP TABLE", "slack-delete", "A".repeat(101), "x';--"].map((tool_slug) => ({ tool_slug, arguments: {} }));
    await call("COMPOSIO_MULTI_EXECUTE_TOOL", { tools });
    expect(await stored(company.id)).toEqual(["GMAIL_FETCH_EMAILS"]);
  });
});

/** Task C2: Hindsight OS's own acts, in the same table, backed by the team's guardrails. */
describe("the group Hindsight OS", () => {
  interface Act {
    act: string;
    phrase: string;
    text: string;
    permission: "ask" | "allow";
    scope: "team" | "everyTeam" | null;
    holdingRuleIds: string[];
    ownRuleIds: string[];
    restoreRuleId: string | null;
  }
  const INSIDE = ["approve_preview", "merge_pull_request", "close_pull_request", "accept_plan", "cancel_task", "change_testing", "choose_repository", "retire_agent", "change_pacing", "change_north_star", "set_goal"];

  /** A team with one function and its standard guardrails. */
  async function aGuardedTeam() {
    const company = await createCompany(ctx);
    const team = await createTeam(ctx, company.id);
    const fn = await createBusinessFunction(ctx, company.id, { teamId: team.id, name: "docs", slug: "docs", traits: { reviewableOutput: true, hasStages: false, owedToAPerson: false }, deliverableTypes: [] });
    const group = async (functionId: string | null = fn.id): Promise<{ name: string; acts: Act[] } | null> => {
      const res = await ctx.request("GET", `/api/v1/companies/${company.id}/tool-permissions${functionId ? `?businessFunctionId=${functionId}` : ""}`);
      expect(res.status, await res.clone().text()).toBe(200);
      return ((await res.json()) as { hindsightOs: { name: string; acts: Act[] } | null }).hindsightOs;
    };
    const actOf = async (act: string) => (await group())!.acts.find((one) => one.act === act)!;
    const rulesBase = `/api/v1/companies/${company.id}/rules`;
    return { companyId: company.id, functionId: fn.id, group, actOf, rulesBase };
  }

  it("lists one row for each guardrail on an act inside Hindsight OS, in order, each with a verb phrase, and Ask me first while the guardrail is active", async () => {
    const { group, companyId, functionId } = await aGuardedTeam();
    const found = (await group())!;
    expect(found.name).toBe("Hindsight OS");
    expect(found.acts.map((one) => one.act)).toEqual(INSIDE);
    expect(found.acts.find((one) => one.act === "merge_pull_request")).toMatchObject({ phrase: "merge a pull request", text: "Ask me before a pull request is merged.", permission: "ask", scope: "team", restoreRuleId: null });
    expect(found.acts.find((one) => one.act === "cancel_task")?.phrase).toBe("cancel a task it did not create");
    // Each phrase is a verb phrase in lower case, and no phrase asks.
    for (const one of found.acts) expect(one.phrase, one.act).toMatch(/^[a-z][^.?]*$/);
    // Each row names the team's guardrail that holds it.
    const guardrails = await ctx.db.select().from(rules).where(and(eq(rules.companyId, companyId), eq(rules.businessFunctionId, functionId), eq(rules.source, "guardrail"), isNull(rules.retiredAt)));
    for (const one of found.acts) expect(one.holdingRuleIds, one.act).toEqual([guardrails.find((row) => row.act === one.act)!.id]);
  });

  it("leaves the outside acts on the Rules page", async () => {
    const { group } = await aGuardedTeam();
    const acts = (await group())!.acts.map((one) => one.act);
    for (const act of ["message_many", "spend", "account_change", "accept_terms"]) expect(acts).not.toContain(act);
  });

  it("is Allow after the rules route drops the guardrail, and Ask me first again after the rules route restores it", async () => {
    const { actOf, rulesBase } = await aGuardedTeam();
    const before = await actOf("merge_pull_request");
    const drop = await ctx.request("POST", `${rulesBase}/${before.holdingRuleIds[0]}/drop`, {});
    expect(drop.status, await drop.clone().text()).toBe(200);
    const dropped = (await drop.json()) as { id: string };
    const allowed = await actOf("merge_pull_request");
    expect(allowed).toMatchObject({ permission: "allow", scope: null, holdingRuleIds: [], restoreRuleId: dropped.id });

    const restore = await ctx.request("POST", `${rulesBase}/${allowed.restoreRuleId}/restore`, {});
    expect(restore.status, await restore.clone().text()).toBe(200);
    expect(await restore.json()).toMatchObject({ status: "active", source: "guardrail", act: "merge_pull_request", text: "Ask me before a pull request is merged." });
    const back = await actOf("merge_pull_request");
    expect(back).toMatchObject({ permission: "ask", scope: "team", restoreRuleId: null });
    expect(back.holdingRuleIds).toHaveLength(1);
  });

  it("asks for every team when a rule for every team holds the act, and lists only the team's rules to drop", async () => {
    const { actOf, rulesBase } = await aGuardedTeam();
    const own = await actOf("cancel_task");
    await ctx.request("POST", `${rulesBase}/${own.holdingRuleIds[0]}/drop`, {});
    const made = await ctx.request("POST", rulesBase, { businessFunctionId: null, text: "Ask me before an agent cancels a task it did not create.", act: "cancel_task", effect: "hold" });
    expect(made.status, await made.clone().text()).toBe(201);
    expect(await actOf("cancel_task")).toMatchObject({ permission: "ask", scope: "everyTeam", holdingRuleIds: [] });
  });

  it("is null on the page for every team", async () => {
    const { group } = await aGuardedTeam();
    expect(await group(null)).toBeNull();
  });

  it("tells the team's guardrail apart from the person's own rule on the same act", async () => {
    const { actOf, rulesBase, functionId } = await aGuardedTeam();
    const guardrail = (await actOf("cancel_task")).holdingRuleIds;
    const made = await ctx.request("POST", rulesBase, { businessFunctionId: functionId, text: "Ask me before any task is cancelled.", act: "cancel_task", effect: "hold" });
    expect(made.status, await made.clone().text()).toBe(201);
    const own = (await made.json()) as { id: string };
    expect(await actOf("cancel_task")).toMatchObject({ permission: "ask", scope: "team", holdingRuleIds: guardrail, ownRuleIds: [own.id] });
  });

  it("restores a removed guardrail of the group only. A guardrail of a retired act keeps the 409", async () => {
    const { companyId, functionId, rulesBase } = await aGuardedTeam();
    for (const act of ["new_kind_of_act", "delete_outside"] as const) {
      const id = newId();
      await ctx.db.insert(rules).values({ id, companyId, businessFunctionId: functionId, text: `Ask me before ${act}.`, act, effect: "hold", source: "guardrail", status: "dropped", createdByKind: "user", createdById: ctx.operator.id });
      expect((await ctx.request("POST", `${rulesBase}/${id}/restore`, {})).status, act).toBe(409);
    }
  });

  it("a second restore of the same removed guardrail answers the rule the first restored", async () => {
    const { actOf, rulesBase } = await aGuardedTeam();
    await ctx.request("POST", `${rulesBase}/${(await actOf("merge_pull_request")).holdingRuleIds[0]}/drop`, {});
    const removed = (await actOf("merge_pull_request")).restoreRuleId!;
    const first = await ctx.request("POST", `${rulesBase}/${removed}/restore`, {});
    const second = await ctx.request("POST", `${rulesBase}/${removed}/restore`, {});
    expect(second.status, await second.clone().text()).toBe(200);
    expect(((await second.json()) as { id: string }).id).toBe(((await first.json()) as { id: string }).id);
    expect((await actOf("merge_pull_request")).holdingRuleIds).toHaveLength(1);
  });

  it("writes the guardrail sentence again as the team's guardrail, once, when two tabs send it", async () => {
    const { actOf, rulesBase, functionId } = await aGuardedTeam();
    const guardrail = (await actOf("set_goal")).holdingRuleIds[0]!;
    await ctx.db.delete(rules).where(eq(rules.id, guardrail));
    const body = { businessFunctionId: functionId, text: "Ask me before the lead sets or changes a goal.", act: "set_goal", setting: null, effect: "hold" };
    const [one, two] = await Promise.all([ctx.request("POST", rulesBase, body), ctx.request("POST", rulesBase, body)]);
    const ids = await Promise.all([one, two].map(async (res) => ((await res.json()) as { id: string; source: string })));
    expect(ids[0]!.id).toBe(ids[1]!.id);
    expect(ids[0]!.source).toBe("guardrail");
    expect(await actOf("set_goal")).toMatchObject({ permission: "ask", holdingRuleIds: [ids[0]!.id], ownRuleIds: [] });
  });
});
