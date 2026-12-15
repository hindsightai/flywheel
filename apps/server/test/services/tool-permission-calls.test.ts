import { eq } from "drizzle-orm";
import { agents, rules, taskInteractions, toolCatalogEntries, toolConnections, toolPermissions, toolPolicies } from "@hindsight-os/db";
import { aGateway, aGrantedCatalog, aPolicy, createBusinessFunction, createBusinessFunctionWithNoGuardrails, createTeam, onlyActionRequest, onlyInvocation, rpc, rpcResult } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { LOCAL_BROWSER_URL } from "../../src/services/browsers";
import { AgentToolAccessInspection, PACING_DEFAULTS } from "@hindsight-os/shared";
import { silentLog } from "../support/harness";
import { recordDecisionWithin } from "../../src/services/rule-holds";
import { TOOL_IS_OFF } from "../../src/services/tool-action-requests";
import { setPermission } from "../../src/services/tool-permissions";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const person = { kind: "person" as const, id: null };

/** One agent on a team with one function, and a catalog the agent's profile reaches in full. */
async function aTeam(toolNames: string[], over: { applicationKey?: string; guardrails?: boolean } = {}) {
  const built = await aGrantedCatalog(ctx, toolNames, { defaultAction: "allow", withRun: true, ...(over.applicationKey ? { applicationKey: over.applicationKey } : {}) });
  const team = await createTeam(ctx, built.company.id);
  const makeFunction = over.guardrails ? createBusinessFunction : createBusinessFunctionWithNoGuardrails;
  const fn = await makeFunction(ctx, built.company.id, { teamId: team.id, name: "docs", slug: "docs", traits: { reviewableOutput: true, hasStages: false, owedToAPerson: false }, deliverableTypes: [] });
  await ctx.db.update(agents).set({ teamId: team.id }).where(eq(agents.id, built.agent.id));
  const set = (toolName: string, permission: "allow" | "ask" | "off", businessFunctionId: string | null = fn.id) =>
    setPermission(ctx.db, { companyId: built.company.id, businessFunctionId, connectionId: built.connection.id, toolName, permission, setBy: person });
  const prefix = over.applicationKey ?? "notion";
  const call = (name: string, args: Record<string, unknown> = {}) => ctx.request("POST", `/api/v1/agents/me/tools/${prefix}__${name}/call`, { arguments: args }, built.key);
  return { ...built, teamId: team.id, functionId: fn.id, set, call };
}

const heldRequests = async (companyId: string) => (await ctx.db.select().from(taskInteractions).where(eq(taskInteractions.companyId, companyId))).filter((row) => row.kind === "approve");
const acceptHeld = async (companyId: string, body: Record<string, unknown>) => {
  const [held] = await heldRequests(companyId);
  return ctx.request("POST", `/api/v1/companies/${companyId}/interactions/${held!.id}/accept`, body);
};

describe("a call reads the permission of its tool", () => {
  it("reports the team decision enforced at invocation and retains an agent-only disabled service", async () => {
    const { company, agent, functionId, connection, set, call } = await aTeam(["search_pages", "create_page"]);
    await set("create_page", "ask");
    await set("search_pages", "off", null);
    const base = `/api/v1/companies/${company.id}/agents/${agent.id}`;
    const inspect = async () => {
      const response = await ctx.request("GET", base + "/tool-access-inspection");
      expect(response.status).toBe(200);
      return AgentToolAccessInspection.parse(await response.json()).groups.find(group => group.connectionId === connection.id)!;
    };
    const before = await inspect();
    expect(before.actions).toEqual(expect.arrayContaining([
      expect.objectContaining({ toolName: "search_pages", permission: "off", source: "organization" }),
      expect.objectContaining({ toolName: "create_page", permission: "ask", source: "team", businessFunctionId: functionId }),
    ]));
    expect(await heldRequests(company.id)).toHaveLength(0);
    expect((await (await call("create_page")).json()).status).toBe("awaiting_approval");
    expect((await (await call("search_pages")).json()).status).toBe("denied");
    await ctx.request("PUT", `${base}/tool-switches/${connection.id}/notion`, { on: false });
    const after = await inspect();
    expect(after.on).toBe(false);
    expect(after.actions.every(action => action.permission === "off" && action.source === "agent")).toBe(true);
  });

  it("identifies the governing function for a call without a task and preserves each function’s own decision", async () => {
    const { company, agent, teamId, functionId, set } = await aTeam(["create_page"]);
    const other = await createBusinessFunctionWithNoGuardrails(ctx, company.id, {
      teamId, name: "Records", slug: "records", traits: { reviewableOutput: true, hasStages: false, owedToAPerson: false }, deliverableTypes: [],
    });
    await set("create_page", "allow");
    await set("*", "off", other.id);
    const response = await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}/tool-access-inspection`);
    expect(response.status).toBe(200);
    const actions = AgentToolAccessInspection.parse(await response.json()).groups.flatMap((group) => group.actions);
    expect(actions).toEqual(expect.arrayContaining([
      expect.objectContaining({ businessFunctionId: null, governingFunctionId: other.id, governingToolName: "*", source: "team", permission: "off" }),
      expect.objectContaining({ businessFunctionId: functionId, permission: "allow" }),
      expect.objectContaining({ businessFunctionId: other.id, permission: "off" }),
    ]));
    expect(await heldRequests(company.id)).toHaveLength(0);
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  it("previews the next sampled approval without consuming a turn in the sample", async () => {
    const { company, agent, functionId, connection, call } = await aTeam(["create_page"]);
    await ctx.db.update(toolCatalogEntries).set({ riskLevel: "write" }).where(eq(toolCatalogEntries.connectionId, connection.id));
    await ctx.services.rules.create(company.id, { businessFunctionId: functionId, text: "Review every second new action.",
      act: "new_kind_of_act", setting: { sampleOneIn: 2 } }, { kind: "user", id: ctx.operator.id });
    const preview = async () => {
      const r = await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}/tool-access-inspection`);
      return AgentToolAccessInspection.parse(await r.json()).groups.flatMap((group) => group.actions)[0];
    };
    expect(await preview()).toMatchObject({ permission: "allow" });
    expect(await preview()).toMatchObject({ permission: "allow" });
    await call("create_page");
    expect(await preview()).toMatchObject({ permission: "ask", source: "rule" });
    expect((await (await call("create_page")).json()).status).toBe("awaiting_approval");
  });

  it("shows each configured service action behind the Composio dispatcher with its own decision", async () => {
    const execute = "COMPOSIO_MULTI_EXECUTE_TOOL";
    const { company, agent, set } = await aTeam([execute], { applicationKey: "composio" });
    await set("GOOGLE_ANALYTICS_RUN_REPORT", "ask");
    await set("GMAIL_SEND_EMAIL", "off");
    const r = await ctx.request("GET", `/api/v1/companies/${company.id}/agents/${agent.id}/tool-access-inspection`);
    const { groups } = AgentToolAccessInspection.parse(await r.json());
    expect(groups.find((g) => g.identity === "googleanalytics")).toMatchObject({ provider: "composio" });
    expect(groups.find((g) => g.identity === "googleanalytics")?.actions).toEqual([expect.objectContaining({ toolName: "GOOGLE_ANALYTICS_RUN_REPORT", permission: "ask" })]);
    expect(groups.find((g) => g.identity === "gmail")?.actions).toEqual([expect.objectContaining({ toolName: "GMAIL_SEND_EMAIL", permission: "off" })]);
  });

  it("runs browser_end of Hindsight Browser with no request, though its stored label is destructive and the guardrails exist", async () => {
    const { company, connection, call } = await aTeam(["browser_end"], { applicationKey: "hindsight_browser", guardrails: true });
    await ctx.db.update(toolConnections).set({ config: { url: LOCAL_BROWSER_URL } }).where(eq(toolConnections.id, connection.id));
    await ctx.db.update(toolCatalogEntries).set({ riskLevel: "destructive" }).where(eq(toolCatalogEntries.connectionId, connection.id));
    // The test machine has no Chromium, so the call fails upstream. It was let through: that is what this test reads.
    expect((await (await call("browser_end", { sessionId: "s1" })).json()).status).not.toBe("awaiting_approval");
    expect(await onlyInvocation(ctx, company.id)).toMatchObject({ decision: "allow" });
    expect(await heldRequests(company.id)).toHaveLength(0);
  });

  it("titles a held call of a built-in tool with its phrase", async () => {
    const { company, connection, set, call } = await aTeam(["browser_end"], { applicationKey: "hindsight_browser" });
    await ctx.db.update(toolConnections).set({ name: "Hindsight Browser", config: { url: LOCAL_BROWSER_URL } }).where(eq(toolConnections.id, connection.id));
    await set("browser_end", "ask");
    expect(await (await call("browser_end", { sessionId: "s1" })).json()).toMatchObject({ status: "awaiting_approval" });
    const [held] = await heldRequests(company.id);
    expect(held!.title).toMatch(/ wants to close a browser window in Hindsight Browser$/u);
    expect(held!.payload).toMatchObject({ subject: { label: "Hindsight Browser: close a browser window" } });
  });

  it("makes one approval request for a tool set to Ask me first, and the payload names the setting", async () => {
    const { company, set, call } = await aTeam(["create_page"]);
    await set("create_page", "ask");
    expect(await (await call("create_page", { title: "one" })).json()).toMatchObject({ status: "awaiting_approval" });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    const held = await heldRequests(company.id);
    expect(held).toHaveLength(1);
    expect(held[0]!.payload).toMatchObject({ call: { permission: { permission: "ask", source: "person" } } });
    expect(await onlyActionRequest(ctx, company.id)).toMatchObject({ status: "pending" });
  });

  it("refuses a tool set to Off, says that the person turned it off, and makes no request", async () => {
    const { company, set, call } = await aTeam(["create_page"]);
    await set("create_page", "off");
    const answer = (await (await call("create_page")).json()) as { status: string; message: string };
    expect(answer).toMatchObject({ status: "denied", message: expect.stringContaining("turned this tool off") });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect(await heldRequests(company.id)).toHaveLength(0);
  });

  it("leaves a tool set to Off out of the agent's list and out of the MCP gateway's list", async () => {
    const { company, agent, key, set } = await aTeam(["create_page", "search_pages"]);
    await set("create_page", "off");
    const listed = (await (await ctx.request("GET", "/api/v1/agents/me/tools", undefined, key)).json()) as { items: Array<{ name: string }> };
    expect(listed.items.map((t) => t.name)).toEqual(["notion__search_pages"]);
    const gw = await aGateway(ctx, company.id, agent.id);
    const result = await rpcResult(await rpc(ctx, gw, "tools/list"));
    expect((result.tools as Array<{ name: string }>).map((t) => t.name)).toEqual(["notion__search_pages"]);
  });

  it("still refuses a call that a policy blocks, and still limits a call by a rate limit", async () => {
    const { company, set, call } = await aTeam(["create_page", "search_pages"]);
    await set("create_page", "allow");
    await aPolicy(ctx, company.id, { name: "No pages", policyType: "block", selector: { toolName: "create_page" } });
    expect(await (await call("create_page")).json()).toMatchObject({ status: "denied" });
    await aPolicy(ctx, company.id, { name: "One search", policyType: "rate_limit", selector: { toolName: "search_pages" }, config: { limit: 1, windowKind: "hour", scope: "agent" } });
    ctx.fakeMcp.answer("search_pages", { ok: true });
    expect(await (await call("search_pages")).json()).toMatchObject({ status: "ok" });
    expect(await (await call("search_pages")).json()).toMatchObject({ status: "rate_limited" });
  });

  it("holds a call that a require_approval policy for a risk level matches, though the permission is Allow", async () => {
    const { company, set, call } = await aTeam(["create_page"]);
    await set("create_page", "allow");
    await aPolicy(ctx, company.id, { name: "Ask before writing", policyType: "require_approval", selector: { riskLevel: "write" } });
    expect(await (await call("create_page")).json()).toMatchObject({ status: "awaiting_approval" });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  /**
   * A require_approval policy for one tool, as an old version wrote it. 0098 wrote its choice as the tool's Ask me
   * first row, so the row decides. The person can set the tool to Allow, and the policy does not raise it back.
   */
  it("skips a require_approval policy for one tool: the tool's row decides, and Allow runs the call", async () => {
    const { company, connection, set, call } = await aTeam(["create_page"]);
    ctx.fakeMcp.answer("create_page", { ok: true });
    await ctx.db.insert(toolPolicies).values({ id: crypto.randomUUID(), companyId: company.id, name: "Ask before Create page", policyType: "require_approval", selector: { connectionId: connection.id, toolName: "create_page" } });
    await set("create_page", "ask", null);
    expect(await (await call("create_page")).json()).toMatchObject({ status: "awaiting_approval" });
    await set("create_page", "allow");
    expect(await (await call("create_page")).json()).toMatchObject({ status: "ok" });
  });

  it("holds a call that a require_approval policy for one agent matches, though the permission is Allow", async () => {
    const { company, agent, set, call } = await aTeam(["create_page"]);
    await set("create_page", "allow");
    await aPolicy(ctx, company.id, { name: "Ask about this agent", policyType: "require_approval", selector: { agentId: agent.id } });
    expect(await (await call("create_page")).json()).toMatchObject({ status: "awaiting_approval" });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  it("runs a tool that an allow policy names for one agent, and a person's tool row Ask still holds it", async () => {
    const { company, agent, set, call } = await aTeam(["delete_page"]);
    await aPolicy(ctx, company.id, { name: "The CTO may delete", policyType: "allow", selector: { agentId: agent.id, toolName: "delete_page" } });
    ctx.fakeMcp.answer("delete_page", { ok: true });
    expect(await (await call("delete_page", { id: "p-1" })).json()).toMatchObject({ status: "ok" });
    await set("delete_page", "ask");
    expect(await (await call("delete_page", { id: "p-2" })).json()).toMatchObject({ status: "awaiting_approval" });
  });

  it("holds a read tool that a team row sets to Ask me first", async () => {
    const { set, call } = await aTeam(["search_pages"]);
    await set("search_pages", "ask");
    expect(await (await call("search_pages")).json()).toMatchObject({ status: "awaiting_approval" });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });
});

describe("Approve and allow sets the permission", () => {
  it("sets Allow for the call's team, writes no rule and no trust policy, and the next call runs with no request", async () => {
    const { company, connection, functionId, set, call } = await aTeam(["delete_page"]);
    await set("delete_page", "ask");
    ctx.fakeMcp.answer("delete_page", { ok: true });
    expect(await (await call("delete_page", { id: "p-1" })).json()).toMatchObject({ status: "awaiting_approval" });
    expect((await heldRequests(company.id))[0]!.payload).toMatchObject({ call: { permission: { permission: "ask", source: "person" }, canAllow: true } });
    const res = await acceptHeld(company.id, { allowTool: true });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(ctx.fakeMcp.calls).toHaveLength(1);
    const rows = await ctx.db.select().from(toolPermissions).where(eq(toolPermissions.companyId, company.id));
    expect(rows).toEqual([expect.objectContaining({ businessFunctionId: functionId, connectionId: connection.id, toolName: "delete_page", permission: "allow", setByKind: "person", setById: ctx.operator.id })]);
    expect((await ctx.db.select().from(rules).where(eq(rules.companyId, company.id))).filter((row) => row.effect === "allow")).toHaveLength(0);
    expect((await ctx.db.select().from(toolPolicies).where(eq(toolPolicies.companyId, company.id))).filter((row) => row.policyType === "trust_rule")).toHaveLength(0);
    expect(await (await call("delete_page", { id: "p-2" })).json()).toMatchObject({ status: "ok" });
    expect(await heldRequests(company.id)).toHaveLength(1);
  });

  it("with Don't ask again ticked, writes the same Allow row and no trust policy", async () => {
    const { company, functionId, set, call } = await aTeam(["delete_page"]);
    await set("delete_page", "ask");
    ctx.fakeMcp.answer("delete_page", { ok: true });
    await call("delete_page", { id: "p-1" });
    const request = await onlyActionRequest(ctx, company.id);
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${request.id}/approve`, { rememberForThisTool: true })).status).toBe(200);
    const rows = await ctx.db.select().from(toolPermissions).where(eq(toolPermissions.companyId, company.id));
    expect(rows).toEqual([expect.objectContaining({ businessFunctionId: functionId, toolName: "delete_page", permission: "allow" })]);
    expect((await ctx.db.select().from(toolPolicies).where(eq(toolPolicies.companyId, company.id))).filter((row) => row.policyType === "trust_rule")).toHaveLength(0);
    expect(await (await call("delete_page", { id: "p-2" })).json()).toMatchObject({ status: "ok" });
  });
});

/** Part B: the card offers "Approve and allow this tool" only when the yes writes a row. The server refuses it in each other case. */
describe("Approve and allow writes a row, or the server refuses it", () => {
  const rowsOf = (companyId: string) => ctx.db.select().from(toolPermissions).where(eq(toolPermissions.companyId, companyId));

  it("refuses allowTool to a person whose role cannot change Tools, runs nothing and writes no Allow row", async () => {
    const { company, set, call } = await aTeam(["delete_page"]);
    await set("delete_page", "ask");
    ctx.fakeMcp.answer("delete_page", { ok: true });
    await call("delete_page", { id: "p-1" });
    const request = await onlyActionRequest(ctx, company.id);
    const role = vi.spyOn(ctx.slots.TENANCY, "role").mockResolvedValue("operator");
    try {
      const accepted = await acceptHeld(company.id, { allowTool: true });
      expect(accepted.status).toBe(403);
      expect((await accepted.json()).error.details).toMatchObject({ capability: "tools:configure", role: "operator" });
      for (const body of [{ allowTool: true }, { rememberForThisTool: true }, { allowConnection: true }]) {
        expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-action-requests/${request.id}/approve`, body)).status).toBe(403);
      }
      expect(ctx.fakeMcp.calls).toHaveLength(0);
      expect(await rowsOf(company.id)).toEqual([expect.objectContaining({ toolName: "delete_page", permission: "ask" })]);
      // A plain yes needs no Tools role.
      expect((await acceptHeld(company.id, {})).status).toBe(200);
      expect(ctx.fakeMcp.calls).toHaveLength(1);
      expect(await rowsOf(company.id)).toEqual([expect.objectContaining({ toolName: "delete_page", permission: "ask" })]);
    } finally {
      role.mockRestore();
    }
  });

  it("offers no allow on a call of no team, and refuses allowTool on it", async () => {
    const built = await aGrantedCatalog(ctx, ["delete_page"], { defaultAction: "allow", withRun: true });
    await setPermission(ctx.db, { companyId: built.company.id, businessFunctionId: null, connectionId: built.connection.id, toolName: "delete_page", permission: "ask", setBy: person });
    const call = () => ctx.request("POST", "/api/v1/agents/me/tools/notion__delete_page/call", { arguments: { id: "p-1" } }, built.key);
    expect(await (await call()).json()).toMatchObject({ status: "awaiting_approval" });
    expect((await heldRequests(built.company.id))[0]!.payload).toMatchObject({ call: { permission: { permission: "ask" }, canAllow: false } });
    const accepted = await acceptHeld(built.company.id, { allowTool: true });
    expect(accepted.status).toBe(400);
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect((await rowsOf(built.company.id)).filter((row) => row.permission === "allow")).toEqual([]);
  });

  it("allowTool on a card whose setting changed since it opened runs the call and sets the tool to Allow", async () => {
    const { company, functionId, set, call } = await aTeam(["delete_page"]);
    await set("delete_page", "ask");
    ctx.fakeMcp.answer("delete_page", { ok: true });
    await call("delete_page", { id: "p-1" });
    await set("delete_page", "ask", null);
    const accepted = await acceptHeld(company.id, { allowTool: true });
    expect(accepted.status, await accepted.clone().text()).toBe(200);
    expect(ctx.fakeMcp.calls).toHaveLength(1);
    expect(await rowsOf(company.id)).toEqual(expect.arrayContaining([expect.objectContaining({ businessFunctionId: functionId, toolName: "delete_page", permission: "allow" })]));
  });

  it("refuses allowTool on a waiting call whose tool is Off now, runs nothing and writes no row", async () => {
    const { company, set, call } = await aTeam(["delete_page"]);
    await set("delete_page", "ask");
    await call("delete_page", { id: "p-1" });
    await set("delete_page", "off", null);
    const accepted = await acceptHeld(company.id, { allowTool: true });
    expect(accepted.status).toBe(400);
    expect((await accepted.json()).error.message).toBe(TOOL_IS_OFF);
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect((await rowsOf(company.id)).filter((row) => row.permission === "allow")).toEqual([]);
  });
});

/** Task A5: the offer of a hold sets the tool to Allow. A call of that tool that waits for the person goes ahead. */
describe("accepting the offer to allow a tool lets go the calls that wait for it", () => {
  /** A rule on a new kind of act whose clean approvals of this tool earn the offer to allow it. */
  async function anEarnedOffer(companyId: string, functionId: string, connectionId: string, toolName: string) {
    const rule = await ctx.services.rules.create(companyId, { businessFunctionId: functionId, text: "Ask me before the team does a new kind of act.", act: "new_kind_of_act", setting: null }, { kind: "user", id: ctx.operator.id });
    const tool = { applicationKey: "notion", connectionId, toolName };
    for (let i = 0; i < PACING_DEFAULTS.cleanApprovalsBeforeOffer; i += 1) await recordDecisionWithin(ctx.db, silentLog, companyId, rule.id, "clean", { tool, text: `The team may use ${toolName} in Notion without asking.` });
    return rule;
  }

  it("runs a call of the tool that waits, accepts its request, and leaves a call of another tool waiting", async () => {
    const { company, connection, functionId, set, call } = await aTeam(["delete_page", "create_page"]);
    ctx.fakeMcp.answer("delete_page", { ok: true });
    await set("delete_page", "ask");
    await set("create_page", "ask");
    expect(await (await call("delete_page", { id: "p-1" })).json()).toMatchObject({ status: "awaiting_approval" });
    expect(await (await call("create_page", { title: "one" })).json()).toMatchObject({ status: "awaiting_approval" });
    const rule = await anEarnedOffer(company.id, functionId, connection.id, "delete_page");

    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/rules/${rule.id}/allow-tool`);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(ctx.fakeMcp.calls.map((one) => one.name)).toEqual(["delete_page"]);
    // The first request is the call of delete_page. The second is the call of create_page.
    const held = (await heldRequests(company.id)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    expect(held.map((row) => row.status)).toEqual(["accepted", "pending"]);
  });

  it("leaves a call that waits for the tool waiting when a rate limit is used up", async () => {
    const { company, connection, functionId, set, call } = await aTeam(["delete_page", "search_pages"]);
    ctx.fakeMcp.answer("search_pages", { ok: true });
    await aPolicy(ctx, company.id, { name: "One call a day", policyType: "rate_limit", selector: {}, config: { limit: 1, windowKind: "day", scope: "agent" } });
    await set("delete_page", "ask");
    expect(await (await call("delete_page", { id: "p-1" })).json()).toMatchObject({ status: "awaiting_approval" });
    // The call of another tool uses up the limit after the first call waits.
    await set("search_pages", "allow");
    expect(await (await call("search_pages", { query: "q" })).json()).toMatchObject({ status: "ok" });
    const rule = await anEarnedOffer(company.id, functionId, connection.id, "delete_page");

    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/rules/${rule.id}/allow-tool`)).status).toBe(200);
    expect(ctx.fakeMcp.calls.map((one) => one.name)).toEqual(["search_pages"]);
    expect((await heldRequests(company.id)).map((row) => row.status)).toEqual(["pending"]);
  });
});
