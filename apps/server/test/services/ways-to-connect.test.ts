import { aggregatorAccounts, browserIdentities, connectorAppSnapshots, newId, toolApplications, toolConnections } from "@hindsightai/db";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({}, { databaseSuffix: "ways" });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const ways = (identity: string) => ctx.services.waysToConnect.waysFor(companyId, identity);
const holdComposio = () =>
  ctx.db.insert(aggregatorAccounts).values({ id: newId(), companyId, provider: "composio", secretKey: "COMPOSIO_API_KEY", status: "connected", authKind: "api_key" });

/** A tool connection of this organization, inserted straight in. The test reads the ways, not how a connection is made. */
async function aConnection(key: string, name: string): Promise<string> {
  const applicationId = newId();
  await ctx.db.insert(toolApplications).values({ id: applicationId, companyId, key, name, description: "", type: "mcp_http", status: "active" });
  const connectionId = newId();
  await ctx.db.insert(toolConnections).values({ id: connectionId, companyId, applicationId, name, transport: "mcp_http", status: "active", enabled: true });
  return connectionId;
}

/** The Composio connection, and one toolkit that the operator authorized inside it. */
async function authorizedInComposio(toolkit: string): Promise<string> {
  const connectionId = await aConnection("composio", "Composio");
  await ctx.db.insert(connectorAppSnapshots).values({ id: newId(), companyId, connectionId, userId: ctx.operator.id, credentialKey: "fingerprint", toolkit, status: "connected", accounts: [], checkedAt: new Date() });
  return connectionId;
}

describe("waysToConnect", () => {
  it("lists a tool the organization has as connected, first", async () => {
    const connectionId = await aConnection("slack", "Slack");
    expect((await ways("slack")).ways[0]).toEqual({ kind: "connected", through: "direct", connectionId });
    expect((await ways("slack")).connected).toBe(true);
  });

  it("lists Composio as held when the organization holds it", async () => {
    await holdComposio();
    expect((await ways("googleanalytics")).ways).toContainEqual({ kind: "aggregator", provider: "composio", held: true });
  });

  it("lists Composio as not held, and still lists it, when the organization does not hold it", async () => {
    expect((await ways("googleanalytics")).ways).toEqual([
      { kind: "aggregator", provider: "composio", held: false },
      { kind: "browser", signInUrl: "https://analytics.google.com" },
    ]);
  });

  it("lists a built-in method as direct when no aggregator has the tool", async () => {
    const found = await ways("mondaycom");
    expect(found.ways.every((way) => way.kind === "direct")).toBe(true);
    expect(found.ways.length).toBeGreaterThan(0);
  });

  it("lists only the browser for a tool with a sign-in page and nothing else", async () => {
    expect((await ways("chatgpt")).ways).toEqual([{ kind: "browser", signInUrl: "https://chatgpt.com" }]);
  });

  it("ranks connected, then aggregator, then direct, then browser", async () => {
    await holdComposio();
    // GitHub has Composio, Arcade, two direct methods and a sign-in page.
    const order = (await ways("github")).ways.map((way) => way.kind);
    expect(order).toEqual(["aggregator", "aggregator", "direct", "direct", "browser"]);
  });

  it("reads a tool authorized inside Composio as connected through Composio", async () => {
    const connectionId = await authorizedInComposio("GOOGLE_ANALYTICS");
    const found = await ways("googleanalytics");
    expect(found.ways[0]).toEqual({ kind: "connected", through: "composio", connectionId });
    expect(found.connected).toBe(true);
    // The tool is connected through Composio, so "connect through Composio" is not offered again.
    expect(found.ways.some((way) => way.kind === "aggregator" && way.provider === "composio")).toBe(false);
  });

  it("lists a Composio connection once when Arcade names the same toolkit", async () => {
    // YouTube has the toolkit "youtube" at Composio and at Arcade. The connection is at Composio only.
    const connectionId = await authorizedInComposio("youtube");
    const found = await ways("youtube");
    expect(found.ways.filter((way) => way.kind === "connected")).toEqual([{ kind: "connected", through: "composio", connectionId }]);
    expect(found.ways).toContainEqual({ kind: "aggregator", provider: "arcade", held: false });
  });

  const aLogin = (connectionId: string, state: { hasState: boolean; status: "unknown" | "signed_in" | "needs_sign_in" }) =>
    ctx.db.insert(browserIdentities).values({
      id: newId(),
      companyId,
      connectionId,
      name: "ChatGPT",
      origins: ["https://chatgpt.com"],
      checkUrl: "https://chatgpt.com",
      device: { userAgent: "test", width: 1280, height: 800, timezone: "UTC", locale: "en-US" },
      ...state,
    });

  it("reads a saved login on the tool's sign-in page as connected through the browser", async () => {
    const connectionId = await aConnection("browser-use", "Browser Use");
    await aLogin(connectionId, { hasState: true, status: "signed_in" });
    expect((await ways("chatgpt")).ways[0]).toEqual({ kind: "connected", through: "browser", connectionId });
  });

  /**
   * 2026-11-18: a person opened the browser to sign in to Google and never saved the login. The sign-in made the
   * saved login first, with nothing in it. The tool read "Connected through the browser", and the ask still waited.
   */
  it("reads a saved login with nothing saved in it, or one that needs a new sign-in, as not connected", async () => {
    const connectionId = await aConnection("browser-use", "Browser Use");
    await aLogin(connectionId, { hasState: false, status: "unknown" });
    expect((await ways("chatgpt")).connected).toBe(false);
    await ctx.db.update(browserIdentities).set({ hasState: true, status: "needs_sign_in" });
    expect((await ways("chatgpt")).connected).toBe(false);
  });

  it("orders the tools of a kind: connected, then the suggested one, then the rest by name", async () => {
    await holdComposio();
    await authorizedInComposio("plausible_analytics");
    const kind = await ctx.services.waysToConnect.toolsOfKind(companyId, "web-analytics", "googleanalytics");
    expect(kind.tools.map((tool) => tool.identity)).toEqual(["plausibleanalytics", "googleanalytics", "posthog", "simpleanalytics"]);
  });

  it("puts the recommended tool of a kind first when nothing is suggested, and names the free way on this machine", async () => {
    const kind = await ctx.services.waysToConnect.toolsOfKind(companyId, "voice", null);
    expect(kind.tools.map((tool) => tool.identity)).toEqual(["elevenlabs", "gemini", "googlecloudtexttospeech", "openai"]);
    expect(kind.recommended).toBe("elevenlabs");
    expect(kind.onThisMachine).toMatchObject({ command: "flywheel-say" });
    expect(kind.tools.find((tool) => tool.identity === "googlecloudtexttospeech")!.ways).toEqual([{ kind: "direct", methodKey: "api_key", label: "Paste a Google Cloud key", auth: "api_key" }]);
  });

  it("refuses an identity that is not in the catalogue", async () => {
    await expect(ways("nosuchtool")).rejects.toMatchObject({ status: 404 });
  });
});

describe("the ways routes", () => {
  it("answers the ways of one tool, and 404 for an unknown identity", async () => {
    const found = await ctx.request("GET", `/api/v1/companies/${companyId}/connectors/googleanalytics/ways`);
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({ identity: "googleanalytics", connected: false });
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/connectors/nosuchtool/ways`)).status).toBe(404);
  });

  it("answers the tools of one kind, and 404 for an unknown kind", async () => {
    const found = await ctx.request("GET", `/api/v1/companies/${companyId}/connector-kinds/web-analytics/tools?suggested=googleanalytics`);
    expect(found.status).toBe(200);
    expect(((await found.json()) as { tools: { identity: string }[] }).tools[0]?.identity).toBe("googleanalytics");
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/connector-kinds/no-such-kind/tools`)).status).toBe(404);
  });
});
