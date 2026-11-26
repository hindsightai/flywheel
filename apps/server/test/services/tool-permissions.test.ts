import { eq } from "drizzle-orm";
import { toolConnections } from "@hindsight-os/db";
import { aConnection, createBusinessFunction, createTeam } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { LOCAL_BROWSER_URL } from "../../src/services/browsers";
import { clearPermission, effectivePermission, permissionOfCall, setPermission } from "../../src/services/tool-permissions";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const person = { kind: "person" as const, id: null };

/** A connection with two teams of the same organization. */
async function setUp(applicationKey = "notion") {
  const base = await aConnection(ctx, { applicationKey });
  const companyId = base.company.id;
  const team = await createTeam(ctx, companyId);
  const fnA = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Media", slug: "media", traits: {}, deliverableTypes: [] });
  const fnB = await createBusinessFunction(ctx, companyId, { teamId: team.id, name: "Sales", slug: "sales", traits: {}, deliverableTypes: [] });
  const connectionId = base.connection.id;
  const set = (businessFunctionId: string | null, toolName: string, permission: "allow" | "ask" | "off") =>
    setPermission(ctx.db, { companyId, businessFunctionId, connectionId, toolName, permission, setBy: person });
  const read = (toolName: string, args: unknown = {}, functionIds: string[] = [fnA.id]) =>
    effectivePermission(ctx.db, { companyId, functionIds, tool: { connectionId, applicationKey, toolName, storedRisk: "write", annotations: null }, args });
  return { companyId, connectionId, teamA: fnA.id, teamB: fnB.id, set, read };
}

describe("effectivePermission", () => {
  it("gives Allow, the default, to a tool with no row, and also to a tool that deletes", async () => {
    const { read } = await setUp();
    expect(await read("update_page")).toEqual({ permission: "allow", source: "default", names: ["update_page"] });
    expect(await read("delete_page")).toEqual({ permission: "allow", source: "default", names: ["delete_page"] });
  });

  it("gives the permission of a row for every team", async () => {
    const { set, read } = await setUp();
    await set(null, "update_page", "ask");
    expect(await read("update_page")).toEqual({ permission: "ask", source: "person", names: ["update_page"] });
  });

  it("says that a migration set a row that a migration wrote, and that the person set the stricter row of a person", async () => {
    const { companyId, connectionId, teamA, teamB, set, read } = await setUp();
    await setPermission(ctx.db, { companyId, businessFunctionId: teamA, connectionId, toolName: "update_page", permission: "ask", setBy: { kind: "migration", id: null } });
    expect(await read("update_page")).toEqual({ permission: "ask", source: "migration", names: ["update_page"] });
    // Two teams: the Off row of the person is stricter than the migration's Ask me first, so the person decides.
    await set(teamB, "update_page", "off");
    expect(await read("update_page", {}, [teamA, teamB])).toEqual({ permission: "off", source: "person", names: ["update_page"] });
    // The person's Ask me first and the migration's Ask me first are equal. The person's row names the person.
    await set(teamB, "update_page", "ask");
    expect(await read("update_page", {}, [teamA, teamB])).toEqual({ permission: "ask", source: "person", names: ["update_page"] });
  });

  it("takes a team row before a row for every team", async () => {
    const { set, read, teamA } = await setUp();
    await set(null, "delete_page", "ask");
    await set(teamA, "delete_page", "allow");
    expect((await read("delete_page")).permission).toBe("allow");
  });

  it("takes a tool row before a * row in the same scope, and a team * row before a tool row for every team", async () => {
    const { set, read, teamA } = await setUp();
    await set(teamA, "*", "ask");
    await set(teamA, "update_page", "allow");
    expect((await read("update_page")).permission).toBe("allow");
    expect((await read("create_page")).permission).toBe("ask");
    await set(null, "create_page", "allow");
    expect((await read("create_page")).permission).toBe("ask");
  });

  it("lets an Off row at any level win", async () => {
    const { set, read, teamA } = await setUp();
    await set(teamA, "*", "allow");
    await set(null, "update_page", "off");
    expect(await read("update_page")).toEqual({ permission: "off", source: "person", names: ["update_page"] });
    await set(null, "*", "off");
    await set(teamA, "create_page", "allow");
    expect((await read("create_page")).permission).toBe("off");
  });

  it("does not read a row of another team", async () => {
    const { set, read, teamB } = await setUp();
    await set(teamB, "update_page", "off");
    expect(await read("update_page")).toEqual({ permission: "allow", source: "default", names: ["update_page"] });
  });

  it("takes the strictest team row when the call works for more than one team", async () => {
    const { set, read, teamA, teamB } = await setUp();
    await set(teamA, "delete_page", "allow");
    await set(teamB, "delete_page", "ask");
    expect((await read("delete_page", {}, [teamA, teamB])).permission).toBe("ask");
  });

  it("works out the setting of each team on its own, so one team's row does not hide the row for every team that another team takes", async () => {
    const { set, read, teamA, teamB } = await setUp();
    await set(null, "delete_page", "ask");
    await set(teamA, "delete_page", "allow");
    // Team B takes the Ask me first row for every team, so that row decides the call.
    expect(await read("delete_page", {}, [teamA, teamB])).toEqual({ permission: "ask", source: "person", names: ["delete_page"] });
    expect((await read("delete_page", {}, [teamA])).permission).toBe("allow");
  });

  it("takes the strictest setting of each team when one team has a * row and the other has a row for every team", async () => {
    const { set, read, teamA, teamB } = await setUp();
    await set(teamA, "*", "allow");
    await set(null, "update_page", "off");
    expect((await read("update_page", {}, [teamA, teamB])).permission).toBe("off");
    expect((await read("update_page", {}, [teamA])).permission).toBe("off");
  });

  it("gives the same setting for one team as it does when that team's rows are read alone", async () => {
    const { set, read, teamA } = await setUp();
    await set(teamA, "*", "ask");
    await set(null, "update_page", "allow");
    expect((await read("update_page", {}, [teamA])).permission).toBe("ask");
    expect((await read("update_page", {}, [])).permission).toBe("allow");
  });

  it("gives the strictest setting over the slugs of a Composio execute call", async () => {
    const { set, read } = await setUp("composio");
    await set(null, "GMAIL_FETCH_EMAILS", "allow");
    await set(null, "GMAIL_DELETE_MESSAGE", "ask");
    const args = { tools: [{ tool_slug: "GMAIL_FETCH_EMAILS", arguments: {} }, { tool_slug: "GMAIL_DELETE_MESSAGE", arguments: {} }] };
    // The person set the delete slug to Ask me first. The person's Allow on the other slug does not decide the call.
    expect(await read("COMPOSIO_MULTI_EXECUTE_TOOL", args)).toEqual({ permission: "ask", source: "person", names: ["GMAIL_FETCH_EMAILS", "GMAIL_DELETE_MESSAGE"] });
  });

  it("refuses a Composio execute call when a * row is Off, whatever slugs it names", async () => {
    const { set, read } = await setUp("composio");
    await set(null, "*", "off");
    const args = { tools: [{ tool_slug: "GMAIL_FETCH_EMAILS", arguments: {} }] };
    expect((await read("COMPOSIO_MULTI_EXECUTE_TOOL", args)).permission).toBe("off");
  });

  /** A team's Allow `*` row on a Composio connection. The person's Off or Ask me first row on one slug still wins. */
  it("lets the person's Off or Ask me first row on one slug win over the team's Allow * row", async () => {
    const { set, read, teamA } = await setUp("composio");
    await set(teamA, "*", "allow");
    const execute = (slug: string) => read("COMPOSIO_MULTI_EXECUTE_TOOL", { tools: [{ tool_slug: slug, arguments: {} }] });
    expect((await execute("GMAIL_DELETE_MESSAGE")).permission).toBe("allow");
    await set(teamA, "GMAIL_DELETE_MESSAGE", "ask");
    expect((await execute("GMAIL_DELETE_MESSAGE")).permission).toBe("ask");
    await set(null, "GMAIL_SEND_EMAIL", "off");
    expect((await execute("GMAIL_SEND_EMAIL")).permission).toBe("off");
    expect((await execute("GMAIL_FETCH_EMAILS")).permission).toBe("allow");
    // The * row alone allows the connection manager. The team's tool row wins over it.
    expect((await read("COMPOSIO_MANAGE_CONNECTIONS")).permission).toBe("allow");
    await set(teamA, "COMPOSIO_MANAGE_CONNECTIONS", "ask");
    expect((await read("COMPOSIO_MANAGE_CONNECTIONS")).permission).toBe("ask");
  });

  it("says that a Composio execute call is unreadable, and does not call it Off", async () => {
    const { companyId, connectionId, teamA } = await setUp("composio");
    const result = await permissionOfCall(ctx.db, {
      companyId,
      functionIds: [teamA],
      tool: { connectionId, applicationKey: "composio", toolName: "COMPOSIO_MULTI_EXECUTE_TOOL", storedRisk: "destructive", annotations: null },
      args: { tools: "{not json" },
      policies: { asks: [], agentAllows: [] },
    });
    expect(result).toMatchObject({ unreadable: true });
  });

  it("allows a built-in browser tool whose stored label is destructive", async () => {
    const { companyId, connectionId, teamA } = await setUp("hindsight_browser");
    await ctx.db.update(toolConnections).set({ config: { url: LOCAL_BROWSER_URL } }).where(eq(toolConnections.id, connectionId));
    const result = await effectivePermission(ctx.db, {
      companyId,
      functionIds: [teamA],
      tool: { connectionId, applicationKey: "hindsight_browser", toolName: "browser_end", storedRisk: "destructive", annotations: null },
      args: { sessionId: "s1" },
    });
    expect(result).toEqual({ permission: "allow", source: "default", names: ["browser_end"] });
  });
});

describe("setPermission and clearPermission", () => {
  it("replaces the row of the same scope, and a cleared tool goes back to its default", async () => {
    const { companyId, connectionId, set, read } = await setUp();
    await set(null, "delete_page", "allow");
    await set(null, "delete_page", "off");
    expect((await read("delete_page")).permission).toBe("off");
    await clearPermission(ctx.db, { companyId, businessFunctionId: null, connectionId, toolName: "delete_page" });
    expect(await read("delete_page")).toEqual({ permission: "allow", source: "default", names: ["delete_page"] });
  });
});
