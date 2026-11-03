import { eq } from "drizzle-orm";
import type { AgentConnections } from "@hindsight-os/shared";
import { agents, connectorAgentOff, connectorAppSnapshots, connectorScopeTeams, connectorScopes, newId } from "@hindsight-os/db";
import { aGrantedCatalog, createCompany, createTeam, type AGrantedCatalogOptions } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { composioIdentitiesOf, connectorReach, identityOfTool } from "./connection-reach";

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
    expect((await w.call("search_pages", {})).message).toContain("cannot use");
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

describe("the identity of a tool", () => {
  it("reads every slug field at any depth, by the longest toolkit prefix", () => {
    expect(composioIdentitiesOf({ tools: [{ tool_slug: "GOOGLE_ANALYTICS_RUN_REPORT" }] })).toEqual(["googleanalytics"]);
    expect(composioIdentitiesOf({ a: { b: [{ toolSlug: "GMAIL_SEND_EMAIL" }] }, slug: "SLACK_SEND_MESSAGE" }).sort()).toEqual(["gmail", "slack"]);
    expect(composioIdentitiesOf({ slug: "COMPOSIO_SEARCH_TOOLS" })).toEqual([]);
    expect(composioIdentitiesOf({ query: "send an email" })).toEqual([]);
    expect(composioIdentitiesOf({ tool_slug: "NOSUCHKIT_DO_IT" })).toEqual(["nosuchkit"]);
  });

  it("names a direct tool by its application, an Arcade tool by its toolkit, and a Composio meta-tool by none", () => {
    expect(identityOfTool("notion", "search_pages")).toBe("notion");
    expect(identityOfTool("arcade", "Slack_SendMessage")).toBe("slack");
    expect(identityOfTool("arcade", "Gmail.SendEmail")).toBe("gmail");
    expect(identityOfTool("composio", "COMPOSIO_MULTI_EXECUTE_TOOL")).toBeNull();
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

  it("with a kind, lists the tools of the kind that are not connected, with their ways", async () => {
    const w = await world();
    const body = (await (await ctx.request("GET", "/api/v1/agents/me/connections?kind=team-chat", undefined, w.key)).json()) as AgentConnections;
    expect(body.kind?.tools.map((tool) => tool.identity)).toEqual(expect.arrayContaining(["slack", "teams"]));
    expect(body.kind?.tools.every((tool) => tool.connected === false)).toBe(true);
  });
});
