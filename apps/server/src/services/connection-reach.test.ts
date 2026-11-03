import { eq } from "drizzle-orm";
import { agents, connectorAgentOff, connectorScopeTeams, connectorScopes } from "@hindsight-os/db";
import { aGrantedCatalog, createTeam, type AGrantedCatalogOptions } from "../test/fixtures";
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
