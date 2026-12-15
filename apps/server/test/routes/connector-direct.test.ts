import type { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import type { ConnectorConnectResult, ConnectorListItem, ToolConnection } from "@hindsight-os/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Connecting a service directly — the half of P5b that was never built. Three methods, one outcome: a tool
 * connection named after the service, reached through the same catalogue, profile and policy as every other.
 */
type AuthFn = typeof auth;
/** An `auth()` that never dials out: the first call hands back a sign-in URL, the one with a code says done. */
const authCalls: { serverUrl: string; code: string | undefined; state: string | undefined }[] = [];
const fakeAuth: AuthFn = (async (provider, options) => {
  authCalls.push({ serverUrl: options.serverUrl.toString(), code: options.authorizationCode, state: await provider.state?.() });
  if (options.authorizationCode) {
    await provider.saveTokens({ access_token: "tok-" + options.authorizationCode, token_type: "Bearer", refresh_token: "ref-1" });
    return "AUTHORIZED";
  }
  if (await provider.tokens()) return "AUTHORIZED";
  await provider.saveCodeVerifier("verifier-1");
  await provider.redirectToAuthorization(new URL(`https://login.example.test/authorize?state=${await provider.state?.()}`));
  return "REDIRECT";
}) as AuthFn;

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({ publicUrl: "https://hos.test" }, { databaseSuffix: "directconnect", oauthAuth: fakeAuth });
}, 120_000);
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ctx.reset();
  authCalls.length = 0;
  companyId = (await createCompany(ctx)).id;
});

const connect = (identity: string, body: Record<string, unknown>) => ctx.request("POST", `/api/v1/companies/${companyId}/connectors/${identity}/connect`, body);
/** The card by identity; the search is over names, so the identity's own words are what is asked for. */
const card = async (identity: string, q = identity): Promise<ConnectorListItem> => {
  const page = await (await ctx.request("GET", `/api/v1/companies/${companyId}/connectors?q=${encodeURIComponent(q)}&limit=200`)).json();
  const found = page.items.find((item: ConnectorListItem) => item.identity === identity);
  if (!found) throw new Error(`no card for ${identity}; got ${page.items.map((i: ConnectorListItem) => i.identity).join(", ")}`);
  return found;
};
const connections = async (): Promise<ToolConnection[]> => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections`)).json()).items;

describe("the catalogue", () => {
  it("filters by available connection method and counts the same services it offers", async () => {
    const list = async (query: string) => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/connectors?${query}`)).json());
    const builtins = await list("source=builtin&limit=200");
    expect(builtins.total).toBe(builtins.sourceCounts.builtin);
    expect(builtins.items.every((row: ConnectorListItem) => row.methods.length > 0)).toBe(true);
    expect(builtins.items.map((row: ConnectorListItem) => row.identity)).not.toContain("googleanalytics");
    expect(builtins.items.find((row: ConnectorListItem) => row.identity === "asana").methods.map((m: {key: string}) => m.key)).toEqual(["sign_in"]);
    expect((await list("source=mcp&q=Asana")).items[0].methods.map((m: {key: string}) => m.key)).toEqual(["remote_mcp"]);
  });

  it("names a direct method on every service that publishes an endpoint of its own", async () => {
    const github = await card("github");
    expect(github.methods.map((m) => [m.key, m.auth, m.serverUrl])).toEqual([
      ["sign_in", "oauth", "https://api.githubcopilot.com/mcp/"],
      ["api_key", "api_key", "https://api.githubcopilot.com/mcp/"],
    ]);
    expect(github.methods[1]?.keyPlacement).toEqual({ location: "header", name: "Authorization", prefix: "Bearer " });
    expect(github.methods[1]?.fields[0]).toMatchObject({ key: "apiKey", type: "password", secret: true });
    const browserUse = await card("browseruse", "browser use");
    expect(browserUse.methods[0]).toMatchObject({ auth: "api_key", transport: "rest_api", keyPlacement: { location: "header", name: "X-Browser-Use-API-Key" } });
    // The MCP tier's own method survives the merge, and a builtin that names the same address is not doubled.
    const asana = await card("asana");
    expect(asana.methods.map((m) => m.key)).toEqual(["sign_in", "remote_mcp"]);
  });
});

describe("connecting directly", () => {
  it("with a key: the value lands in the vault with its prefix, reaches the server as a header, and never a listing", async () => {
    ctx.fakeMcp.serveAll([{ name: "list_issues" }, { name: "create_issue" }]);
    const res = await connect("github", { method: "api_key", values: { apiKey: "ghp_secret_value_1" } });
    expect(res.status, await res.clone().text()).toBe(200);
    const result: ConnectorConnectResult = await res.json();
    expect(result).toMatchObject({ provider: "direct", status: "connected", messageCode: "connected", toolkit: "GitHub", authorizationUrl: null });
    expect(await ctx.services.secrets.readValue(companyId, "CONNECTOR_GITHUB_APIKEY")).toBe("Bearer ghp_secret_value_1");
    const opened = ctx.fakeMcp.opened.at(-1)!;
    expect(opened.config.url).toBe("https://api.githubcopilot.com/mcp/");
    expect(opened.credentials).toEqual({ "headers.Authorization": "Bearer ghp_secret_value_1" });
    const rows = await connections();
    const github = rows.find((row) => row.name === "GitHub")!;
    expect(github).toMatchObject({ transport: "mcp_http", authKind: "api_key", enabled: true, health: "healthy", credentialKeys: ["CONNECTOR_GITHUB_APIKEY"] });
    expect(JSON.stringify(rows)).not.toContain("ghp_secret_value_1");
    // The card marks it connected by the same rule as every other connection, and its tools are in the catalogue.
    expect((await card("github")).connected).toBe(true);
    const catalog = await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections/${github.id}/catalog`)).json();
    expect(catalog.items.map((entry: { name: string }) => entry.name).sort()).toEqual(["github__create_issue", "github__list_issues"]);
    const status: ConnectorConnectResult = await (await ctx.request("GET", `/api/v1/companies/${companyId}/connectors/github/status?provider=direct`)).json();
    expect(status.status).toBe("connected");
  });

  it("with no credential: one request, connected", async () => {
    ctx.fakeMcp.serveAll([{ name: "search" }]);
    const result: ConnectorConnectResult = await (await connect("huggingface", { method: "open" })).json();
    expect(result).toMatchObject({ provider: "direct", status: "connected" });
    expect((await connections()).find((row) => row.name === "Hugging Face")).toMatchObject({ authKind: "none", enabled: true });
  });

  it("by sign-in: the browser URL comes back, the callback finishes it, and the session carries the sign-in", async () => {
    ctx.fakeMcp.serveAll([{ name: "list_issues" }]);
    const started: ConnectorConnectResult = await (await connect("linear", { method: "sign_in" })).json();
    expect(started.status).toBe("authorization_required");
    expect(started.authorizationUrl).toMatch(/^https:\/\/login\.example\.test\/authorize\?state=[0-9a-f]{32}$/);
    const state = new URL(started.authorizationUrl!).searchParams.get("state")!;
    expect(authCalls[0]).toMatchObject({ serverUrl: "https://mcp.linear.app/mcp", code: undefined });
    // Nothing is callable yet, and the status says so.
    expect((await connections()).find((row) => row.name === "Linear")).toMatchObject({ authKind: "oauth", enabled: false });
    const waiting: ConnectorConnectResult = await (await ctx.request("GET", `/api/v1/companies/${companyId}/connectors/linear/status?provider=direct`)).json();
    expect(waiting.status).toBe("not_connected");
    // The verifier is in the vault for the exchange, and nowhere a listing reaches.
    const linearId = (await connections()).find((row) => row.name === "Linear")!.id;
    const keys = { client: `CONN_${linearId.replace(/-/g, "").toUpperCase()}_OAUTH_CLIENT`, tokens: `CONN_${linearId.replace(/-/g, "").toUpperCase()}_OAUTH_TOKENS`, verifier: `CONN_${linearId.replace(/-/g, "").toUpperCase()}_OAUTH_VERIFIER` };
    expect(await ctx.services.secrets.readValue(companyId, keys.verifier)).toBe("verifier-1");

    const back = await ctx.app.request(`/api/v1/oauth/callback?state=${state}&code=abc123`);
    expect(back.status).toBe(200);
    expect(await back.text()).toContain("Linear is connected");
    expect(authCalls[1]).toMatchObject({ serverUrl: "https://mcp.linear.app/mcp", code: "abc123" });
    expect(JSON.parse((await ctx.services.secrets.readValue(companyId, keys.tokens))!)).toMatchObject({ access_token: "tok-abc123" });
    expect(await ctx.services.secrets.readValue(companyId, keys.verifier)).toBeNull();
    const linear = (await connections()).find((row) => row.name === "Linear")!;
    expect(linear).toMatchObject({ enabled: true, health: "healthy" });
    expect(linear.config).not.toHaveProperty("oauthState");
    expect(ctx.fakeMcp.opened.at(-1)).toMatchObject({ connectionId: linear.id, hasAuthProvider: true });
    expect((await card("linear")).connected).toBe(true);
    // A callback nobody started is refused without a word about why.
    const stray = await ctx.app.request(`/api/v1/oauth/callback?state=${"0".repeat(32)}&code=zzz`);
    expect(stray.status).toBe(400);
  });

  it("refuses a method the service does not have, a missing address, and a missing key, each by name", async () => {
    const wrong = await connect("github", { method: "carrier_pigeon" });
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).error.message).toBe("GitHub has no carrier_pigeon method");
    const noAddress = await connect("shopify", { method: "open" });
    expect(noAddress.status).toBe(400);
    expect((await noAddress.json()).error.message).toBe("Shopify needs an address for this method");
    const noKey = await connect("github", { method: "api_key", values: {} });
    expect(noKey.status).toBe(400);
    expect((await noKey.json()).error.message).toBe("GitHub API key is required");
    expect((await connections()).some((row) => row.name === "GitHub")).toBe(false);
  });

  it("connecting again replaces the key rather than making a second connection", async () => {
    ctx.fakeMcp.serveAll([{ name: "list_issues" }]);
    await connect("github", { method: "api_key", values: { apiKey: "first" } });
    await connect("github", { method: "api_key", values: { apiKey: "second" } });
    expect((await connections()).filter((row) => row.name === "GitHub")).toHaveLength(1);
    expect(await ctx.services.secrets.readValue(companyId, "CONNECTOR_GITHUB_APIKEY")).toBe("Bearer second");
    expect(ctx.fakeMcp.opened.at(-1)!.credentials).toEqual({ "headers.Authorization": "Bearer second" });
  });
});
