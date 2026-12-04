import { eq } from "drizzle-orm";
import type { AgentConnections } from "@hindsight-os/shared";
import { agents, browserIdentities, connectorAgentOff, connectorAppSnapshots, connectorScopeTeams, connectorScopes, newId } from "@hindsight-os/db";
import { aGrantedCatalog, aPolicy, createCompany, createTeam, onlyActionRequest, onlyInvocation, type AGrantedCatalogOptions } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { composioCallRisk, composioCallUnreadable, composioSlugsOf, composioToolkitNamesOf, connectorReach, identityOfTool, toolCallLabel, toolNamesAnAllowMustMatch } from "../../src/services/connection-reach";

let ctx: TestContext;
beforeAll(async () => { ctx = await createTestContext({}, { databaseSuffix: "reach" }); }, 120_000);
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

/** One connection with its tools, an agent on a team that may call them, and a second team. */
async function world(tools: string[] = ["search_pages"], over: AGrantedCatalogOptions = {}) {
  const base = await aGrantedCatalog(ctx, tools, { defaultAction: "allow", connectionName: "Notion", ...over });
  const mine = (await createTeam(ctx, base.company.id, { name: "Marketing team", slug: "marketing-team" })) as { id: string };
  const theirs = (await createTeam(ctx, base.company.id, { name: "Sales team", slug: "sales-team" })) as { id: string };
  await ctx.db.update(agents).set({ teamId: mine.id }).where(eq(agents.id, base.agent.id));
  const decide = async (tool = tools[0]!) =>
    (await (await ctx.request("POST", `/api/v1/companies/${base.company.id}/tool-policies/test`, { agentId: base.agent.id, catalogEntryId: base.entries[tool]!.id })).json()) as { decision: string; reason: string };
  const listed = async () => ((await (await ctx.request("GET", "/api/v1/agents/me/tools", undefined, base.key)).json()) as { items: { name: string }[] }).items.map((item) => item.name);
  const effective = async () => ((await (await ctx.request("GET", `/api/v1/companies/${base.company.id}/tool-profiles/effective/agents/${base.agent.id}`)).json()) as { items: unknown[] }).items.length;
  const call = async (tool: string, args: Record<string, unknown>) =>
    (await (await ctx.request("POST", `/api/v1/agents/me/tools/${base.entries[tool]!.name}/call`, { arguments: args }, base.key)).json()) as { status: string; message: string };
  const scope = async (value: "organization" | "teams", teamIds: string[] = [], identity = "notion") => {
    await ctx.db.insert(connectorScopes).values({ companyId: base.company.id, connectionId: base.connection.id, identity, scope: value });
    for (const teamId of teamIds) await ctx.db.insert(connectorScopeTeams).values({ companyId: base.company.id, connectionId: base.connection.id, identity, teamId });
  };
  const off = (identity = "notion") => ctx.db.insert(connectorAgentOff).values({ companyId: base.company.id, connectionId: base.connection.id, identity, agentId: base.agent.id });
  return { ...base, mine, theirs, decide, listed, effective, call, scope, off };
}

describe("who can use a direct tool", () => {
  it("lets every agent use a tool with no scope row", async () => {
    const w = await world();
    expect((await connectorReach(ctx.db, w.company.id, w.agent.id)).reaches(w.connection.id, "notion")).toBe(true);
    expect((await w.decide()).decision).toBe("allow");
    expect(await w.listed()).toHaveLength(1);
    expect(await w.effective()).toBe(1);
  });

  it("lets the agents of a team in the list use it", async () => {
    const w = await world();
    await w.scope("teams", [w.mine.id]);
    expect((await w.decide()).decision).toBe("allow");
    expect(await w.listed()).toHaveLength(1);
  });

  it("refuses the agents of a team that is not in the list, on the call and on the list", async () => {
    const w = await world();
    await w.scope("teams", [w.theirs.id]);
    expect(await w.decide()).toMatchObject({ decision: "deny", reason: "connection_out_of_scope" });
    expect(await w.listed()).toEqual([]);
    expect(await w.effective()).toBe(0);
    expect((await w.call("search_pages", {})).message).toContain("let your team use it");
  });

  it("refuses one agent that the person turned off, and leaves the scope as it was", async () => {
    const w = await world();
    await w.off();
    expect(await w.decide()).toMatchObject({ decision: "deny", reason: "connection_out_of_scope" });
    expect(await w.listed()).toEqual([]);
    expect(await ctx.db.select().from(connectorScopes)).toEqual([]);
  });

  it("lets an agent with no team reach only tools with scope organization", async () => {
    const w = await world();
    await ctx.db.update(agents).set({ teamId: null }).where(eq(agents.id, w.agent.id));
    expect((await w.decide()).decision).toBe("allow");
    await w.scope("teams", [w.mine.id]);
    expect(await w.decide()).toMatchObject({ decision: "deny", reason: "connection_out_of_scope" });
    expect(await w.listed()).toEqual([]);
  });
});

describe("who can use an Arcade tool", () => {
  it("scopes each Arcade tool by its toolkit, on the call and on the list", async () => {
    const w = await world(["Slack_SendMessage", "Gmail_SendEmail"], { applicationKey: "arcade", connectionName: "Arcade" });
    await w.scope("teams", [w.theirs.id], "slack");
    expect(await w.decide("Slack_SendMessage")).toMatchObject({ reason: "connection_out_of_scope" });
    expect((await w.decide("Gmail_SendEmail")).decision).toBe("allow");
    expect(await w.listed()).toEqual([w.entries.Gmail_SendEmail!.name]);
  });
});

describe("who can use a Composio tool", () => {
  const EXECUTE = "COMPOSIO_MULTI_EXECUTE_TOOL";

  it("keeps the meta-tools listed, and denies a call whose slug names a tool out of scope", async () => {
    const w = await world([EXECUTE, "COMPOSIO_SEARCH_TOOLS"], { applicationKey: "composio", connectionName: "Composio" });
    await w.scope("teams", [w.theirs.id], "googleanalytics");
    expect(await w.listed()).toHaveLength(2);
    expect((await w.decide(EXECUTE)).decision).toBe("allow");
    expect(await w.call(EXECUTE, { tools: [{ tool_slug: "GOOGLE_ANALYTICS_RUN_REPORT", arguments: {} }] })).toMatchObject({ status: "denied" });
    expect((await w.call(EXECUTE, { tools: [{ tool_slug: "GMAIL_SEND_EMAIL", arguments: {} }] })).status).not.toBe("denied");
  });

  it("denies a call when the person turned the agent off for the tool the slug names", async () => {
    const w = await world([EXECUTE], { applicationKey: "composio", connectionName: "Composio" });
    await w.off("gmail");
    expect((await w.call(EXECUTE, { toolSlug: "GMAIL_SEND_EMAIL" })).status).toBe("denied");
  });
});

/**
 * The Composio execute meta-tool runs any Composio tool, so its catalog entry is stored as destructive. A read
 * through it went to the person as "Deletes ... cannot be undone", under the rule about deletes.
 */
describe("the risk and the words of one Composio call", () => {
  const listSites = { tools: JSON.stringify([{ tool_slug: "GOOGLE_SEARCH_CONSOLE_LIST_SITES", arguments: {} }]), thought: "List properties.", session_id: "deep" };

  it("reads a call that only names read tools as a read", () => {
    expect(composioCallRisk("COMPOSIO_MULTI_EXECUTE_TOOL", listSites, "destructive")).toBe("read");
  });

  it("takes the worst tool a call names", () => {
    const mixed = { tools: [{ tool_slug: "GOOGLE_SEARCH_CONSOLE_LIST_SITES" }, { tool_slug: "GMAIL_SEND_EMAIL" }] };
    expect(composioCallRisk("COMPOSIO_MULTI_EXECUTE_TOOL", mixed, "destructive")).toBe("write");
    expect(composioCallRisk("COMPOSIO_MULTI_EXECUTE_TOOL", { tools: [...mixed.tools, { tool_slug: "GMAIL_DELETE_MESSAGE" }] }, "destructive")).toBe("destructive");
  });

  it("keeps the stored risk when it cannot read the tools, and for any other tool", () => {
    expect(composioCallRisk("COMPOSIO_MULTI_EXECUTE_TOOL", {}, "destructive")).toBe("destructive");
    expect(composioCallRisk("GMAIL_LIST_MESSAGES", {}, "write")).toBe("write");
  });

  it("rates a tool of a toolkit the catalogue does not list by its words: a delete verb destroys, any other slug writes", () => {
    expect(composioCallRisk("COMPOSIO_MULTI_EXECUTE_TOOL", { tools: [{ tool_slug: "NOBODY_KNOWS_LIST_THINGS" }] }, "destructive")).toBe("write");
    expect(composioCallRisk("COMPOSIO_MULTI_EXECUTE_TOOL", { tools: [{ tool_slug: "NOBODY_KNOWS_DELETE_THINGS" }] }, "destructive")).toBe("destructive");
  });

  /**
   * MYORGA-626, 2026-11-20: the Editor asked ElevenLabs for a voice sample through Composio. Its tool list was missing
   * one brace, so the server could read no tool, rated the call as a delete and asked the person again and again.
   */
  it("names a call that it cannot read, so the server refuses it, and reads the same call once its JSON is whole", () => {
    const sample = '[{"tool_slug":"ELEVENLABS_GET_VOICE_SETTINGS","arguments":{"voice_id":"v"}},{"tool_slug":"ELEVENLABS_TEXT_TO_SPEECH","arguments":{"voice_id":"v","text":"One chunk says revenue grew.","voice_settings":{"stability":0.6}}]';
    const broken = { tools: sample, session_id: "rain", sync_response_to_workbench: "false" };
    expect(composioCallUnreadable("COMPOSIO_MULTI_EXECUTE_TOOL", broken)).toBe(true);
    expect(composioCallUnreadable("COMPOSIO_MULTI_EXECUTE_TOOL", { session_id: "rain" })).toBe(true);
    const whole = { ...broken, tools: sample.replace(/\]$/, "}]") };
    expect(composioCallUnreadable("COMPOSIO_MULTI_EXECUTE_TOOL", whole)).toBe(false);
    expect(composioCallRisk("COMPOSIO_MULTI_EXECUTE_TOOL", whole, "destructive")).toBe("write");
    expect(toolNamesAnAllowMustMatch("composio", "COMPOSIO_MULTI_EXECUTE_TOOL", whole)).toEqual(["ELEVENLABS_GET_VOICE_SETTINGS", "ELEVENLABS_TEXT_TO_SPEECH"]);
    expect(composioCallUnreadable("COMPOSIO_MANAGE_CONNECTIONS", {})).toBe(false);
  });

  /**
   * WORKPR-35: an Ahrefs keyword read waited on the person. WORKPR-5: a manage call with the action "list" made two
   * new pending connections in Composio, so a manage call keeps its stored risk whatever action it names.
   */
  it("reads an explore call as a read, and keeps a manage call at its stored risk", () => {
    const listGithub = { toolkits: ["github", "github_mcp"], action: "list" };
    expect(composioCallRisk("COMPOSIO_MANAGE_CONNECTIONS", listGithub, "write")).toBe("write");
    expect(composioCallRisk("COMPOSIO_MULTI_EXECUTE_TOOL", { tools: [{ tool_slug: "AHREFS_EXPLORE_KEYWORDS_OVERVIEW" }] }, "destructive")).toBe("read");
    expect(toolCallLabel("composio__COMPOSIO_MANAGE_CONNECTIONS", listGithub, "Composio")).toBe("Composio: list connections for GitHub, GitHub MCP");
  });

  it("says what the call does in words", () => {
    expect(toolCallLabel("COMPOSIO_MULTI_EXECUTE_TOOL", listSites, "Composio")).toBe("Google Search Console: list sites");
    expect(toolCallLabel("notion__create_page", {}, "Notion")).toBe("Notion: create page");
    expect(toolCallLabel("hindsight_browser__browser_end", {}, "Hindsight Browser", true)).toBe("Hindsight Browser: close a browser window");
    expect(toolCallLabel("browser_end", {}, "Hindsight Browser")).toBe("Hindsight Browser: browser end");
    expect(toolCallLabel("COMPOSIO_MULTI_EXECUTE_TOOL", {}, "Composio")).toBeNull();
  });
});

describe("the identity of a tool", () => {
  it("reads every slug field at any depth, in any case, in arrays and in JSON strings", () => {
    expect(composioSlugsOf({ tools: [{ tool_slug: "GOOGLE_ANALYTICS_RUN_REPORT" }] })).toEqual({ slugs: ["GOOGLE_ANALYTICS_RUN_REPORT"], unparseable: false });
    expect(composioSlugsOf({ a: { b: [{ toolSlug: "GMAIL_SEND_EMAIL" }] }, slug: "SLACK_SEND_MESSAGE" }).slugs.sort()).toEqual(["GMAIL_SEND_EMAIL", "SLACK_SEND_MESSAGE"]);
    expect(composioSlugsOf({ TOOLS: [{ TOOL_SLUG: "GMAIL_SEND_EMAIL" }] }).slugs).toEqual(["GMAIL_SEND_EMAIL"]);
    expect(composioSlugsOf({ tools: [{ name: "GMAIL_SEND_EMAIL" }], tool: "SLACK_SEND_MESSAGE" }).slugs.sort()).toEqual(["GMAIL_SEND_EMAIL", "SLACK_SEND_MESSAGE"]);
    expect(composioSlugsOf({ tool_slugs: ["GMAIL_SEND_EMAIL", "SLACK_SEND_MESSAGE"] }).slugs).toEqual(["GMAIL_SEND_EMAIL", "SLACK_SEND_MESSAGE"]);
    expect(composioSlugsOf({ tools: ["GMAIL_SEND_EMAIL"] }).slugs).toEqual(["GMAIL_SEND_EMAIL"]);
    expect(composioSlugsOf({ tools: JSON.stringify([{ tool_slug: "GMAIL_SEND_EMAIL" }]) }).slugs).toEqual(["GMAIL_SEND_EMAIL"]);
    expect(composioSlugsOf({ query: "send an email" })).toEqual({ slugs: [], unparseable: false });
    expect(composioSlugsOf({ tool_slug: 7 }).unparseable).toBe(true);
    expect(composioSlugsOf({ tools: "[not json" }).unparseable).toBe(true);
    let deep: unknown = { tool_slug: "GMAIL_SEND_EMAIL" };
    for (let i = 0; i < 40; i += 1) deep = { inner: deep };
    expect(composioSlugsOf(deep).unparseable).toBe(true);
  });

  it("reads the toolkits a manage call names, as objects, strings and JSON", () => {
    expect(composioToolkitNamesOf({ toolkits: [{ name: "gmail", action: "add" }] })).toEqual({ names: ["gmail"], unparseable: false });
    expect(composioToolkitNamesOf({ Toolkits: ["GOOGLE_ANALYTICS"] }).names).toEqual(["GOOGLE_ANALYTICS"]);
    expect(composioToolkitNamesOf({ toolkits: JSON.stringify([{ name: "slack" }]) }).names).toEqual(["slack"]);
    expect(composioToolkitNamesOf({ toolkits: [{ action: "add" }] }).unparseable).toBe(true);
    expect(composioToolkitNamesOf({})).toEqual({ names: [], unparseable: false });
  });

  it("names a direct tool by its application, an Arcade or Composio tool by its toolkit, and a Composio meta-tool by none", () => {
    expect(identityOfTool("notion", "search_pages")).toBe("notion");
    expect(identityOfTool("arcade", "Slack_SendMessage")).toBe("slack");
    expect(identityOfTool("arcade", "Gmail.SendEmail")).toBe("gmail");
    expect(identityOfTool("composio", "COMPOSIO_MULTI_EXECUTE_TOOL")).toBeNull();
    expect(identityOfTool("composio", "GMAIL_SEND_EMAIL")).toBe("gmail");
    expect(identityOfTool("composio", "google_analytics_run_report")).toBe("googleanalytics");
  });
});

describe("a Composio connection with a tool out of the agent's reach", () => {
  const EXECUTE = "COMPOSIO_MULTI_EXECUTE_TOOL";
  const SEARCH = "COMPOSIO_SEARCH_TOOLS";
  const MANAGE = "COMPOSIO_MANAGE_CONNECTIONS";
  const WORKBENCH = "COMPOSIO_REMOTE_WORKBENCH";
  const BASH = "COMPOSIO_REMOTE_BASH_TOOL";
  const composio = (tools: string[]) => world(tools, { applicationKey: "composio", connectionName: "Composio" });
  /** Google Analytics is for the other team, so the agent is constrained on this connection. */
  const constrained = async (tools: string[]) => {
    const w = await composio(tools);
    await w.scope("teams", [w.theirs.id], "googleanalytics");
    return w;
  };

  it("scopes and lists each tool of a per-tool Composio URL by its toolkit", async () => {
    const w = await constrained(["GMAIL_SEND_EMAIL", "GOOGLE_ANALYTICS_RUN_REPORT"]);
    expect(await w.decide("GOOGLE_ANALYTICS_RUN_REPORT")).toMatchObject({ decision: "deny", reason: "connection_out_of_scope" });
    expect((await w.decide("GMAIL_SEND_EMAIL")).decision).toBe("allow");
    expect(await w.listed()).toEqual([w.entries.GMAIL_SEND_EMAIL!.name]);
    expect((await w.call("GOOGLE_ANALYTICS_RUN_REPORT", {})).status).toBe("denied");
  });

  it("denies the workbench, the bash tool and every meta-tool it does not know, and allows search", async () => {
    const w = await constrained([SEARCH, WORKBENCH, BASH, "COMPOSIO_SOMETHING_NEW"]);
    expect((await w.call(WORKBENCH, { code: "print(1)" })).status).toBe("denied");
    expect((await w.call(BASH, { command: "ls" })).status).toBe("denied");
    expect((await w.call("COMPOSIO_SOMETHING_NEW", {})).status).toBe("denied");
    expect((await w.call(SEARCH, { query: "send an email" })).status).not.toBe("denied");
    expect(await w.listed()).toEqual([w.entries[SEARCH]!.name]);
  });

  it("denies an execute call that names no tool, a tool of no known toolkit, or another meta-tool", async () => {
    const w = await constrained([EXECUTE]);
    expect((await w.call(EXECUTE, {})).status).toBe("denied");
    expect((await w.call(EXECUTE, { query: "run the report" })).status).toBe("denied");
    expect((await w.call(EXECUTE, { tools: [{ tool_slug: "NOSUCHKIT_DO_IT" }] })).status).toBe("denied");
    expect((await w.call(EXECUTE, { tools: [{ tool_slug: "GMAIL_SEND_EMAIL" }, { tool_slug: "NOSUCHKIT_DO_IT" }] })).status).toBe("denied");
    expect((await w.call(EXECUTE, { tools: [{ tool_slug: WORKBENCH }] })).status).toBe("denied");
    expect((await w.call(EXECUTE, { tools: [{ tool_slug: "GMAIL_SEND_EMAIL" }] })).status).not.toBe("denied");
  });

  it("reads JSON strings, upper-case keys and name fields in a tools array", async () => {
    const w = await constrained([EXECUTE]);
    expect((await w.call(EXECUTE, { tools: JSON.stringify([{ tool_slug: "GOOGLE_ANALYTICS_RUN_REPORT" }]) })).status).toBe("denied");
    expect((await w.call(EXECUTE, { TOOLS: [{ TOOL_SLUG: "GOOGLE_ANALYTICS_RUN_REPORT" }] })).status).toBe("denied");
    expect((await w.call(EXECUTE, { tools: [{ name: "GOOGLE_ANALYTICS_RUN_REPORT" }] })).status).toBe("denied");
    expect((await w.call(EXECUTE, { tool_slugs: ["GOOGLE_ANALYTICS_RUN_REPORT"] })).status).toBe("denied");
    expect((await w.call(EXECUTE, { tools: JSON.stringify([{ tool_slug: "GMAIL_SEND_EMAIL" }]) })).status).not.toBe("denied");
  });

  it("resolves a toolkit the account sweep found and the catalogue does not name", async () => {
    const w = await constrained([EXECUTE]);
    await snapshot(w.company.id, w.connection.id, "acme_crm");
    expect((await w.call(EXECUTE, { tools: [{ tool_slug: "ACME_CRM_ADD_LEAD" }] })).status).not.toBe("denied");
    expect((await w.call(EXECUTE, { tools: [{ tool_slug: "ACME_ADD_LEAD" }] })).status).toBe("denied");
  });

  it("denies a manage call of a toolkit out of reach, and one that names no toolkit", async () => {
    const w = await constrained([MANAGE]);
    expect((await w.call(MANAGE, { toolkits: [{ name: "google_analytics", action: "add" }] })).status).toBe("denied");
    expect((await w.call(MANAGE, { toolkits: ["GOOGLE_ANALYTICS"] })).status).toBe("denied");
    expect((await w.call(MANAGE, { toolkits: [{ name: "nosuchkit", action: "add" }] })).status).toBe("denied");
    expect((await w.call(MANAGE, {})).status).toBe("denied");
    expect((await w.call(MANAGE, { toolkits: [{ name: "gmail", action: "add" }] })).status).not.toBe("denied");
  });

  it("names the cause: the person turned the agent off, or the tool is for other teams", async () => {
    const w = await constrained(["GMAIL_SEND_EMAIL", "GOOGLE_ANALYTICS_RUN_REPORT"]);
    await w.off("gmail");
    expect((await w.call("GMAIL_SEND_EMAIL", {})).message).toContain("turned you off");
    expect((await w.call("GOOGLE_ANALYTICS_RUN_REPORT", {})).message).toContain("let your team use it");
  });

  it("names the scope first when the agent is off and the team is out of scope", async () => {
    const w = await constrained(["GOOGLE_ANALYTICS_RUN_REPORT"]);
    await w.off("googleanalytics");
    expect((await connectorReach(ctx.db, w.company.id, w.agent.id)).whyNot(w.connection.id, "googleanalytics")).toBe("scope");
    expect((await w.call("GOOGLE_ANALYTICS_RUN_REPORT", {})).message).toContain("let your team use it");
  });

  it("resolves a COMPOSIO_SEARCH_ tool to the composio_search toolkit, and keeps COMPOSIO_SEARCH_TOOLS as discovery", async () => {
    const w = await constrained(["COMPOSIO_SEARCH_NEWS", "COMPOSIO_SEARCH_TOOLS"]);
    expect((await w.call("COMPOSIO_SEARCH_NEWS", {})).status).not.toBe("denied");
    expect((await w.call("COMPOSIO_SEARCH_TOOLS", {})).status).not.toBe("denied");
    await w.scope("teams", [w.theirs.id], "composiosearch");
    expect((await w.call("COMPOSIO_SEARCH_NEWS", {})).status).toBe("denied");
    expect((await w.call("COMPOSIO_SEARCH_TOOLS", {})).status).not.toBe("denied");
  });

  it("checks the target in an action or action_name argument", async () => {
    const w = await constrained([EXECUTE]);
    expect((await w.call(EXECUTE, { tools: [{ action: "GOOGLE_ANALYTICS_RUN_REPORT" }] })).status).toBe("denied");
    expect((await w.call(EXECUTE, { ACTION_NAME: "GOOGLE_ANALYTICS_RUN_REPORT" })).status).toBe("denied");
    expect((await w.call(EXECUTE, { action_name: "GMAIL_SEND_EMAIL" })).status).not.toBe("denied");
  });

  it("leaves an agent with every toolkit in reach as it was", async () => {
    const w = await composio([EXECUTE, WORKBENCH, MANAGE, "GOOGLE_ANALYTICS_RUN_REPORT"]);
    expect(await w.listed()).toHaveLength(4);
    expect((await w.call(EXECUTE, { tools: [{ tool_slug: "NOSUCHKIT_DO_IT" }] })).status).not.toBe("denied");
    expect((await w.call(WORKBENCH, { code: "print(1)" })).status).not.toBe("denied");
    expect((await w.call(MANAGE, {})).status).not.toBe("denied");
  });

  /** MYORGA-626: a call with a broken tool list went to the person as a delete. The agent hears why and sends it again. */
  it("refuses an execute call that names no tool it can read, for an agent with every toolkit in reach, and asks nobody", async () => {
    const w = await composio([EXECUTE, "GOOGLE_ANALYTICS_RUN_REPORT"]);
    for (const args of [{}, { tools: '[{"tool_slug":"GOOGLE_ANALYTICS_RUN_REPORT","arguments":{"a":{"b":1}}]' }]) {
      const answer = await w.call(EXECUTE, args);
      expect(answer.status).toBe("denied");
      expect(answer.message).toContain("valid JSON");
    }
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    const pending = (await (await ctx.request("GET", `/api/v1/companies/${w.company.id}/tool-action-requests?status=pending`)).json()) as { items: unknown[] };
    expect(pending.items).toHaveLength(0);
  });

  it("checks reach again when the person approves a call that waited", async () => {
    const w = await composio([EXECUTE]);
    await aPolicy(ctx, w.company.id, { name: "Ask", policyType: "require_approval", selector: { toolName: EXECUTE } });
    expect((await w.call(EXECUTE, { tools: [{ tool_slug: "GMAIL_SEND_EMAIL" }] })).status).toBe("awaiting_approval");
    await w.off("gmail");
    const request = await onlyActionRequest(ctx, w.company.id);
    await ctx.request("POST", `/api/v1/companies/${w.company.id}/tool-action-requests/${request.id}/approve`, {});
    expect(ctx.fakeMcp.calls).toHaveLength(0);
    expect(await onlyInvocation(ctx, w.company.id)).toMatchObject({ status: "denied" });
  });
});

/** One Composio toolkit the connection holds, as the account sweep records it. */
const snapshot = (companyId: string, connectionId: string, toolkit: string) =>
  ctx.db.insert(connectorAppSnapshots).values({ id: newId(), companyId, connectionId, userId: ctx.operator.id, credentialKey: "mine", toolkit, status: "connected", accounts: [], checkedAt: new Date() });

describe("the person's settings", () => {
  const EXECUTE = "COMPOSIO_MULTI_EXECUTE_TOOL";

  it("sets one tool's scope to two teams, and back to the organization", async () => {
    const w = await world();
    const base = `/api/v1/companies/${w.company.id}/tool-connections/${w.connection.id}/scopes`;
    expect(await (await ctx.request("GET", base)).json()).toEqual({ items: [{ identity: "notion", name: "Notion", scope: "organization", teamIds: [] }] });
    expect(await (await ctx.request("PUT", `${base}/notion`, { scope: "teams", teamIds: [w.mine.id, w.theirs.id] })).json()).toMatchObject({ scope: "teams", teamIds: expect.arrayContaining([w.mine.id, w.theirs.id]) });
    expect(await (await ctx.request("PUT", `${base}/notion`, { scope: "organization" })).json()).toMatchObject({ scope: "organization", teamIds: [] });
    expect((await ctx.request("PUT", `${base}/notion`, { scope: "teams", teamIds: [] })).status).toBe(400);
  });

  it("refuses a tool the connection does not hold, and a team of another organization", async () => {
    const w = await world();
    const base = `/api/v1/companies/${w.company.id}/tool-connections/${w.connection.id}/scopes`;
    expect((await ctx.request("PUT", `${base}/gmail`, { scope: "organization" })).status).toBe(404);
    const other = await createCompany(ctx, { name: "Other", slug: "other-org" });
    const stranger = (await createTeam(ctx, other.id, { name: "Their team", slug: "their-team" })) as { id: string };
    const refused = await ctx.request("PUT", `${base}/notion`, { scope: "teams", teamIds: [stranger.id] });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { details: { field: string } } }).error.details.field).toBe("teamIds");
    expect(await ctx.db.select().from(connectorScopes)).toEqual([]);
  });

  it("scopes one Composio tool apart from the others", async () => {
    const w = await world([EXECUTE], { applicationKey: "composio", connectionName: "Composio" });
    await snapshot(w.company.id, w.connection.id, "gmail");
    await snapshot(w.company.id, w.connection.id, "google_analytics");
    const base = `/api/v1/companies/${w.company.id}/tool-connections/${w.connection.id}/scopes`;
    const listed = ((await (await ctx.request("GET", base)).json()) as { items: { identity: string }[] }).items.map((item) => item.identity);
    expect(listed.sort()).toEqual(["gmail", "googleanalytics"]);
    expect((await ctx.request("PUT", `${base}/googleanalytics`, { scope: "teams", teamIds: [w.theirs.id] })).status).toBe(200);
    expect((await w.call(EXECUTE, { tools: [{ tool_slug: "GOOGLE_ANALYTICS_RUN_REPORT", arguments: {} }] })).status).toBe("denied");
    expect((await w.call(EXECUTE, { tools: [{ tool_slug: "GMAIL_SEND_EMAIL", arguments: {} }] })).status).not.toBe("denied");
  });

  it("lists the agent's tools with a switch, and the switch turns only that agent off", async () => {
    const w = await world();
    const path = `/api/v1/companies/${w.company.id}/agents/${w.agent.id}/tool-switches`;
    const one = (on: boolean) => ({ items: [{ connectionId: w.connection.id, connectionName: "Notion", identity: "notion", name: "Notion", on }] });
    expect(await (await ctx.request("GET", path)).json()).toEqual(one(true));
    await ctx.request("PUT", `${path}/${w.connection.id}/notion`, { on: false });
    expect(await (await ctx.request("GET", path)).json()).toEqual(one(false));
    expect(await w.decide()).toMatchObject({ reason: "connection_out_of_scope" });
    await ctx.request("PUT", `${path}/${w.connection.id}/notion`, { on: true });
    expect((await w.decide()).decision).toBe("allow");
  });

  it("does not list a tool out of the agent's scope on its page", async () => {
    const w = await world();
    await w.scope("teams", [w.theirs.id]);
    expect(await (await ctx.request("GET", `/api/v1/companies/${w.company.id}/agents/${w.agent.id}/tool-switches`)).json()).toEqual({ items: [] });
  });
});

describe("list_connections", () => {
  it("lists what an agent in a team can reach, and not the connection of another team", async () => {
    const w = await world();
    const read = async () => (await (await ctx.request("GET", "/api/v1/agents/me/connections", undefined, w.key)).json()) as AgentConnections;
    expect((await read()).connections.map((c) => c.connectionId)).toEqual([w.connection.id]);
    expect((await read()).connections[0]).toMatchObject({ through: "direct", tools: [{ identity: "notion", kinds: ["docs-and-wiki"] }] });
    await w.scope("teams", [w.theirs.id]);
    expect((await read()).connections).toEqual([]);
  });

  it("lists only the Composio tools the agent can reach", async () => {
    const w = await world(["COMPOSIO_SEARCH_TOOLS"], { applicationKey: "composio", connectionName: "Composio" });
    await snapshot(w.company.id, w.connection.id, "gmail");
    await snapshot(w.company.id, w.connection.id, "google_analytics");
    await w.scope("teams", [w.theirs.id], "googleanalytics");
    const body = (await (await ctx.request("GET", "/api/v1/agents/me/connections", undefined, w.key)).json()) as AgentConnections;
    expect(body.connections).toHaveLength(1);
    expect(body.connections[0]).toMatchObject({ connectionId: w.connection.id, through: "composio" });
    expect(body.connections[0]!.tools.map((tool) => tool.identity)).toEqual(["gmail"]);
    expect(body.kind).toBeNull();
  });

  it("with a kind, marks a tool the agent cannot reach as not connected", async () => {
    const w = await world(["COMPOSIO_SEARCH_TOOLS"], { applicationKey: "composio", connectionName: "Composio" });
    await snapshot(w.company.id, w.connection.id, "slack");
    const slack = async () => {
      const body = (await (await ctx.request("GET", "/api/v1/agents/me/connections?kind=team-chat", undefined, w.key)).json()) as AgentConnections;
      return body.kind!.tools.find((tool) => tool.identity === "slack")!;
    };
    expect(await slack()).toMatchObject({ connected: true });
    await w.scope("teams", [w.theirs.id], "slack");
    const hidden = await slack();
    expect(hidden.connected).toBe(false);
    expect(JSON.stringify(hidden)).not.toContain(w.connection.id);
  });

  it("with a kind, lists the tools of the kind that are not connected, with their ways", async () => {
    const w = await world();
    const body = (await (await ctx.request("GET", "/api/v1/agents/me/connections?kind=team-chat", undefined, w.key)).json()) as AgentConnections;
    expect(body.kind?.tools.map((tool) => tool.identity)).toEqual(expect.arrayContaining(["slack", "teams"]));
    expect(body.kind?.tools.every((tool) => tool.connected === false)).toBe(true);
  });
});

/**
 * 2026-11-30: list_connections gave each tool whose sign-in page a saved login holds, also when the saved login
 * needed a sign-in. The Connectors page called the same tool not connected.
 */
describe("list_connections and a saved login", () => {
  const NOT_SIGNED_IN = 'The saved login "Google" for https://accounts.google.com is not signed in. The browser reaches no tool through that saved login until the boss signs in.';
  async function withLogin(state: Partial<typeof browserIdentities.$inferInsert>) {
    const w = await world();
    await ctx.db.insert(browserIdentities).values({
      id: newId(),
      companyId: w.company.id,
      connectionId: w.connection.id,
      teamId: w.mine.id,
      name: "Google",
      origins: ["https://accounts.google.com"],
      checkUrl: "https://accounts.google.com/",
      device: { userAgent: "test", width: 1280, height: 800, timezone: "UTC", locale: "en-US" },
      hasState: true,
      status: "signed_in",
      ...state,
    });
    const read = async (kind = "") => (await (await ctx.request("GET", `/api/v1/agents/me/connections${kind}`, undefined, w.key)).json()) as AgentConnections;
    const onConnectorsPage = async () => (await ctx.services.waysToConnect.waysFor(w.company.id, "youtube", w.mine.id)).connected;
    return { w, read, onConnectorsPage };
  }

  it("gives the tool of the sign-in page when the saved login is signed in, as the Connectors page does", async () => {
    const { read, onConnectorsPage } = await withLogin({});
    const [connection] = (await read()).connections;
    expect(connection).toMatchObject({ through: "browser", notSignedIn: [] });
    expect(connection!.tools.map((tool) => tool.identity)).toContain("youtube");
    expect(await onConnectorsPage()).toBe(true);
    expect((await read("?kind=video-hosting")).kind!.tools.find((tool) => tool.identity === "youtube")).toMatchObject({ connected: true });
  });

  it.each([
    ["needs a sign-in", { status: "needs_sign_in" as const }],
    ["holds no session yet", { hasState: false, status: "unknown" as const }],
  ])("gives no tool of a saved login that %s, and says in words that the saved login is not signed in", async (_state, state) => {
    const { read, onConnectorsPage } = await withLogin(state);
    const [connection] = (await read()).connections;
    expect(connection!.tools.map((tool) => tool.identity)).toEqual(["notion"]);
    expect(connection!.notSignedIn).toEqual([NOT_SIGNED_IN]);
    expect(await onConnectorsPage()).toBe(false);
    expect((await read("?kind=video-hosting")).kind!.tools.find((tool) => tool.identity === "youtube")).toMatchObject({ connected: false });
  });
});

/** Part B, Task B2: the tool names an allow rule has to match for one call to pass. */
describe("the tool names an allow rule must match", () => {
  const EXECUTE = "COMPOSIO_MULTI_EXECUTE_TOOL";

  it("gives a direct tool its own name", () => {
    expect(toolNamesAnAllowMustMatch("notion", "create_page", { title: "one" })).toEqual(["create_page"]);
    expect(toolNamesAnAllowMustMatch("composio", "GMAIL_SEND_EMAIL", {})).toEqual(["GMAIL_SEND_EMAIL"]);
  });

  it("gives an execute meta-tool each tool its arguments name, in upper case, and not its own name", () => {
    const args = { tools: [{ tool_slug: "gmail_send_email" }, { tool_slug: "SLACK_DELETE_MESSAGE" }] };
    expect(toolNamesAnAllowMustMatch("composio", EXECUTE, args)).toEqual(["GMAIL_SEND_EMAIL", "SLACK_DELETE_MESSAGE"]);
  });

  it("gives no name for arguments it cannot read, or for a call that names no tool", () => {
    expect(toolNamesAnAllowMustMatch("composio", EXECUTE, { tools: "{not json" })).toEqual([]);
    expect(toolNamesAnAllowMustMatch("composio", EXECUTE, { tools: [] })).toEqual([]);
    expect(toolNamesAnAllowMustMatch("composio", EXECUTE, {})).toEqual([]);
  });
});

describe("the Composio toolkits of a connection, for the rules screen", () => {
  it("lists each toolkit the account sweep found connected, by its slug prefix and name", async () => {
    const w = await world(["COMPOSIO_MULTI_EXECUTE_TOOL"], { applicationKey: "composio", connectionName: "Composio" });
    await snapshot(w.company.id, w.connection.id, "gmail");
    await snapshot(w.company.id, w.connection.id, "acme_crm");
    await snapshot(w.company.id, w.connection.id, "composio");
    const res = await ctx.request("GET", `/api/v1/companies/${w.company.id}/tool-connections/${w.connection.id}/composio-toolkits`);
    expect(res.status).toBe(200);
    const items = ((await res.json()) as { items: { prefix: string; name: string; connected: boolean }[] }).items;
    expect(items.find((item) => item.prefix === "GMAIL_")).toEqual({ prefix: "GMAIL_", name: "Gmail", connected: true });
    expect(items.find((item) => item.prefix === "ACME_CRM_")).toEqual({ prefix: "ACME_CRM_", name: "acme_crm", connected: true });
    // A toolkit the sweep did not find is not listed. The composio toolkit holds only meta-tools, so it is not listed.
    expect(items.map((item) => item.prefix)).toEqual(["ACME_CRM_", "GMAIL_"]);
  });

  it("lists no toolkit for a connection that is not Composio, and answers 404 for a connection of no organization", async () => {
    const w = await world();
    const res = await ctx.request("GET", `/api/v1/companies/${w.company.id}/tool-connections/${w.connection.id}/composio-toolkits`);
    expect(((await res.json()) as { items: unknown[] }).items).toEqual([]);
    expect((await ctx.request("GET", `/api/v1/companies/${w.company.id}/tool-connections/${newId()}/composio-toolkits`)).status).toBe(404);
  });
});
