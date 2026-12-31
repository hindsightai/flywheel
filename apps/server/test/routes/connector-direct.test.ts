import { createServer } from "node:http";
import { once } from "node:events";
import { vi } from "vitest";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import type { ConnectorConnectResult, ConnectorListItem, ToolConnection } from "@hindsightai/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { connectionOAuthKeys } from "../../src/services/connector-direct";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * Connecting a service directly — the half of P5b that was never built. Three methods, one outcome: a tool
 * connection named after the service, reached through the same catalogue, profile and policy as every other.
 */
type AuthFn = typeof auth;
/** An `auth()` that never dials out: the first call hands back a sign-in URL, the one with a code says done. */
const authCalls: { serverUrl: string; code: string | undefined; state: string | undefined }[] = [];
let duringTokenExchange: (() => Promise<void>) | undefined;
const fakeAuth: AuthFn = (async (provider, options) => {
  if (new URL(options.serverUrl).hostname.endsWith("mcp.googleapis.com")) {
    const host = new URL(options.serverUrl).hostname;
    return auth(provider, { ...options, fetchFn: async (url, init) => {
      const where = new URL(String(url));
      if (where.hostname.endsWith("mcp.googleapis.com") && where.pathname.includes("/.well-known/oauth-protected-resource"))
        return Response.json({ resource: String(options.serverUrl), authorization_servers: ["https://accounts.google.com/"], scopes_supported: ["https://mail.google.com/"] });
      if (where.hostname === "accounts.google.com" && where.pathname.includes("/.well-known/")) return Response.json({
        issuer: "https://accounts.google.com/", authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        token_endpoint: "https://oauth2.googleapis.com/token", token_endpoint_auth_methods_supported: ["client_secret_post"],
        response_types_supported: ["code"], code_challenge_methods_supported: ["S256"],
      });
      if (where.href === "https://oauth2.googleapis.com/token") {
        const data = new URLSearchParams(String(init?.body));
        expect(data.get("client_id")).toBe("web-client");
        expect(data.get("client_secret")).toBe("private-google-secret");
        if (data.get("grant_type") === "refresh_token") {
          expect(data.get("refresh_token")).toBe(host + "-refresh");
          return Response.json({ access_token: host + "-renewed", token_type: "Bearer", expires_in: 3600 });
        }
        expect(data.get("code_verifier")).toBeTruthy();
        if (data.get("code") === "delayed") await duringTokenExchange?.();
        return Response.json({ access_token: "google-access", ...(data.get("code") === "online-only" ? {} : { refresh_token: host + "-refresh" }), token_type: "Bearer", expires_in: 3600 });
      }
      return new Response(null, { status: 404 });
    } });
  }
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
  ctx = await createTestContext({ publicUrl: "https://flywheel.test" }, { databaseSuffix: "directconnect", oauthAuth: fakeAuth });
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
  it("connects the local browser using its catalogue identity and reuses the same connection", async () => {
    const identity = "flywheelbrowser";
    expect(await card(identity, "Flywheel Browser")).toMatchObject({ connected: false });
    expect(await (await connect(identity, { method: "open" })).json()).toMatchObject({ identity, provider: "direct" });
    const browser = (await connections()).find(row => row.applicationKey === "flywheel_browser")!;
    expect(await card(identity, "Flywheel Browser")).toMatchObject({ connected: true });
    // A browser page loaded before the upgrade can still check or reconnect its existing row.
    const legacyStatus = await ctx.request("GET", `/api/v1/companies/${companyId}/connectors/hindsightbrowser/status?provider=direct`);
    expect(await legacyStatus.json()).toMatchObject({ identity, provider: "direct" });
    expect(await (await connect("hindsightbrowser", { method: "open" })).json()).toMatchObject({ identity });
    expect((await connections()).filter(row => row.applicationKey === "flywheel_browser").map(row => row.id)).toEqual([browser.id]);
  });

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
  it("reports ElevenLabs as connected only for its canonical direct account", async () => {
    const apps = ctx.services.toolConnections;
    const application = await apps.createApplication(companyId, { key: "elevenlabs", name: "ElevenLabs", description: "", type: "rest_api", status: "active" });
    const other = await apps.createConnection(companyId, { applicationId: application.id, name: "ElevenLabs", description: "",
      transport: "rest_api", authKind: "api_key", credentialPolicy: "shared", credentialKeys: [], stdioTemplateKey: null,
      config: { url: "https://example.invalid", method: "api_key" } });
    await apps.patchConnection(companyId, other.id, { enabled: true });
    expect(await (await ctx.request("GET", `/api/v1/companies/${companyId}/connectors/elevenlabs/status?provider=direct`)).json())
      .toMatchObject({ status: "not_connected", messageCode: "not_connected" });
    expect(await card("elevenlabs")).toMatchObject({ connected: false });
    expect(await ctx.services.waysToConnect.waysFor(companyId, "elevenlabs")).toMatchObject({ connected: false });
    const canonical = await apps.createConnection(companyId, { applicationId: application.id, name: "Studio account", description: "",
      transport: "rest_api", authKind: "api_key", credentialPolicy: "shared", credentialKeys: [], stdioTemplateKey: null,
      config: { url: "https://api.elevenlabs.io/v1", method: "api_key" } });
    await apps.patchConnection(companyId, canonical.id, { enabled: true });
    const ways = await ctx.services.waysToConnect.waysFor(companyId, "elevenlabs");
    expect(ways.ways[0]).toMatchObject({ kind: "connected", connectionId: canonical.id });
  });

  it("preserves a vault rebind that finishes while an account replacement is being checked", async () => {
    const fetchCheck = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ user_id: "studio" }));
    try {
      const candidate = (apiKey: string) => connect("elevenlabs", { method: "api_key", values: { apiKey } });
      expect(await (await candidate("working")).json()).toMatchObject({ status: "connected" });
      const row = (await connections()).find(connection => connection.applicationKey === "elevenlabs")!;
      const [prior] = await ctx.services.secrets.bindings(companyId, { targetId: row.id });
      await ctx.services.secrets.put(companyId, "OTHER_VOICE_ACCOUNT", "different");
      fetchCheck.mockImplementationOnce(async () => {
        await ctx.services.secrets.unbind(companyId, { id: prior!.id });
        await ctx.services.secrets.bind(companyId, { scope: "company", key: "OTHER_VOICE_ACCOUNT", targetType: "tool_connection", targetId: row.id,
          configPath: "headers.xi-api-key", versionSelector: "latest", required: true, label: "Voice account" }, null);
        return Response.json({ user_id: "studio" });
      });
      const late = await candidate("obsolete");
      expect(late.status).toBe(409);
      expect(await ctx.services.secrets.bindings(companyId, { targetId: row.id })).toMatchObject([{ key: "OTHER_VOICE_ACCOUNT" }]);
      expect(await ctx.services.secrets.readValue(companyId, "CONNECTOR_ELEVENLABS_APIKEY")).toBe("working");
    } finally { fetchCheck.mockRestore(); }
  });

  it("checks pasted and saved ElevenLabs credentials without replacing a working account on rejection", async () => {
    const requests: string[] = [];
    const server = createServer((req, res) => {
      requests.push(req.method + " " + req.url);
      const key = req.headers["xi-api-key"];
      res.writeHead(key === "invalid" || key === "restricted" ? 401 : 200, { "content-type": "application/json" });
      res.end(JSON.stringify(key === "invalid" ? { detail: { status: "invalid_api_key" } } :
        key === "restricted" ? { detail: { status: "missing_permissions", message: "The API key you used is missing the permission user_read to execute this operation." } } :
        { user_id: "fixture-account", subscription: { tier: "test" } }));
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("fixture unavailable");
    const fetchActual = globalThis.fetch;
    const fetchFixture = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = new URL(String(input));
      if (url.origin !== "https://api.elevenlabs.io") throw new Error("Unexpected outbound request");
      return fetchActual(`http://127.0.0.1:${address.port}${url.pathname}`, init);
    });
    try {
      await ctx.services.secrets.put(companyId, "ELEVENLABS_API_KEY", "valid");
      const saved = { method: "api_key", savedSecretKey: "ELEVENLABS_API_KEY" };
      for (const result of await Promise.all([connect("elevenlabs", saved), connect("elevenlabs", saved)])) {
        expect(await result.json()).toMatchObject({ status: "connected" });
      }
      const [row] = (await connections()).filter(r => r.applicationKey === "elevenlabs");
      const bindings = () => ctx.services.secrets.bindings(companyId, { targetId: row!.id });
      expect(await bindings()).toMatchObject([{ key: "ELEVENLABS_API_KEY", configPath: "headers.xi-api-key" }]);
      const status = async () => (await (await ctx.request("GET", `/api/v1/companies/${companyId}/connectors/elevenlabs/status?provider=direct`)).json());
      expect(await status()).toMatchObject({ status: "connected" });
      await ctx.services.secrets.put(companyId, "ELEVENLABS_API_KEY", "rotated");
      expect(await status()).toMatchObject({ status: "configured_unverified", messageCode: "check_unavailable" });
      const rejected = await connect("elevenlabs", { method: "api_key", values: { apiKey: "invalid" } });
      expect(await rejected.json()).toMatchObject({ status: "not_connected", messageCode: "key_rejected" });
      expect(await bindings()).toMatchObject([{ key: "ELEVENLABS_API_KEY" }]);
      expect((await connect("elevenlabs", { ...saved, values: { apiKey: "different" } })).status).toBe(400);
      const restriction = { method: "api_key", values: { apiKey: "restricted" } };
      const provisional = await connect("elevenlabs", restriction);
      expect(await provisional.json()).toMatchObject({ status: "confirmation_required", messageCode: "confirm_restricted" });
      expect(await bindings()).toMatchObject([{ key: "ELEVENLABS_API_KEY" }]);
      const restricted = await connect("elevenlabs", { ...restriction, confirmRestricted: true });
      expect(await restricted.json()).toMatchObject({ status: "configured_unverified", messageCode: "account_read_unavailable" });
      expect((await connections()).filter(r => r.applicationKey === "elevenlabs")).toMatchObject([{ id: row!.id, enabled: true, health: "degraded" }]);
      expect(await bindings()).toMatchObject([{ key: "CONNECTOR_ELEVENLABS_APIKEY" }]);
      expect(requests).toEqual(Array(5).fill("GET /v1/user"));
      expect(ctx.fakeMcp.opened).toHaveLength(0);
    } finally {
      fetchFixture.mockRestore();
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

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

  it("uses a shared registered Google web client, service-specific scopes and independent refresh tokens", async () => {
    const registration = `/api/v1/companies/${companyId}/connectors/oauth-clients/google`;
    const redirectUri = "https://flywheel.test/api/v1/oauth/callback";
    expect(await (await ctx.request("GET", registration)).json()).toEqual({ configured: false, redirectUri });
    const missing = await connect("gmail", { method: "sign_in" });
    expect(missing.status).toBe(409);
    expect(await missing.json()).toMatchObject({ error: { code: "connector_oauth_client_required", details: { provider: "google", redirectUri } } });
    expect((await connections()).some(r => r.name === "Gmail")).toBe(false);
    const saved = await ctx.request("PUT", registration, { clientId: "web-client", clientSecret: "private-google-secret" });
    expect(await saved.json()).toEqual({ configured: true, redirectUri });
    const other = await createCompany(ctx, { name: "Separate organization", slug: "separate-org" });
    expect(await (await ctx.request("GET", registration.replace(companyId, other.id))).json()).toEqual({ configured: false, redirectUri });
    ctx.fakeMcp.serveAll([{ name: "list_items" }]);
    for (const [identity, name, scope] of [["gmail", "Gmail", "gmail.modify"], ["googlecalendar", "Google Calendar", "calendar.events"]]) {
      const start = await connect(identity!, { method: "sign_in" });
      expect(start.status, await start.clone().text()).toBe(200);
      const link = new URL((await start.json()).authorizationUrl);
      expect(link.origin).toBe("https://accounts.google.com");
      expect(link.searchParams.get("client_id")).toBe("web-client");
      expect(link.searchParams.get("redirect_uri")).toBe(redirectUri);
      expect(link.searchParams.get("scope")).toContain("https://www.googleapis.com/auth/" + scope);
      expect(link.searchParams.get("scope")).not.toContain("https://mail.google.com/");
      expect(link.searchParams.get("access_type")).toBe("offline");
      expect(link.searchParams.get("code_challenge_method")).toBe("S256");
      expect(link.searchParams.has("client_secret")).toBe(false);
      const pending = (await connections()).find(c => c.name === name)!;
      const publishedState = String(pending.config.oauthState);
      expect(publishedState).not.toBe(link.searchParams.get("state"));
      await expect(ctx.services.connectorDirect.completeOAuth(publishedState, "bogus")).rejects.toThrow("No sign-in");
      // A disabled draft left behind by a failed or abandoned sign-in stays on the same row when retried.
      const retry = await connect(identity!, { method: "sign_in" });
      const nextLink = new URL((await retry.json()).authorizationUrl);
      await expect(ctx.services.connectorDirect.completeOAuth(link.searchParams.get("state")!, "old")).rejects.toThrow("No sign-in");
      const back = await ctx.app.request("/api/v1/oauth/callback?code=one-time&state=" + nextLink.searchParams.get("state"));
      expect(back.status, await back.clone().text()).toBe(200);
      const row = (await connections()).find(c => c.name === name)!;
      expect(row.enabled).toBe(true);
      expect(row.id).toBe(pending.id);
      expect((await connections()).filter(c => c.name === name)).toHaveLength(1);
      expect(JSON.stringify(row)).not.toContain("private-google-secret");
      await connect(identity!, { method: "sign_in" });
      expect((await connections()).find(c => c.id === row.id)).toMatchObject({ enabled: true, status: "active" });
      const previous = row.config.googleOAuthGrant;
      const noOffline = await connect(identity!, { method: "sign_in" });
      const noOfflineLink = new URL((await noOffline.json()).authorizationUrl);
      const offlineFailure = await ctx.app.request("/api/v1/oauth/callback?code=online-only&state=" + noOfflineLink.searchParams.get("state"));
      expect(offlineFailure.status).toBe(400);
      expect(await offlineFailure.text()).toContain("Offline access is required");
      ctx.fakeMcp.failConnect(row.id, "Workspace disabled for this account");
      const unavailable = await connect(identity!, { method: "sign_in" });
      const failedLink = new URL((await unavailable.json()).authorizationUrl);
      const failure = await ctx.app.request("/api/v1/oauth/callback?code=one-time&state=" + failedLink.searchParams.get("state"));
      expect(failure.status).toBe(400);
      expect(await failure.text()).toContain("Google Workspace tools are unavailable");
      expect((await connections()).find(c => c.id === row.id)).toMatchObject({ enabled: true, health: "healthy", config: { googleOAuthGrant: previous } });
      const runtime = ctx.services.connectorDirect.oauthProviderFor(row)!;
      const host = new URL(String(row.config.url)).hostname;
      const renewed = await fakeAuth(runtime, { serverUrl: String(row.config.url) });
      expect(renewed).toBe("AUTHORIZED");
      expect(await runtime.tokens()).toMatchObject({ access_token: host + "-renewed", refresh_token: host + "-refresh" });
    }
    await ctx.request("PUT", registration, { clientId: "replacement", clientSecret: "replacement-secret" });
    for (const row of await connections()) {
      const provider = ctx.services.connectorDirect.oauthProviderFor(row)!;
      expect(row.enabled).toBe(true);
      expect((await provider.clientInformation())?.client_id).toBe("web-client");
      expect(await fakeAuth(provider, { serverUrl: String(row.config.url) })).toBe("AUTHORIZED");
    }
  });

  it("discards the candidate secret and tokens when a newer sign-in replaces an exchanging callback", async () => {
    await ctx.request("PUT", `/api/v1/companies/${companyId}/connectors/oauth-clients/google`, { clientId: "web-client", clientSecret: "private-google-secret" });
    const start = await connect("gmail", { method: "sign_in" });
    const link = new URL((await start.json()).authorizationUrl);
    const before = (await ctx.services.secrets.keys(companyId)).filter(key => key.startsWith("CONN_"));
    let release!: () => void;
    let signal!: () => void;
    const exchanging = new Promise<void>(resolve => { signal = resolve; });
    duringTokenExchange = () => { signal(); return new Promise<void>(resolve => { release = resolve; }); };
    const returning = ctx.app.request("/api/v1/oauth/callback?code=delayed&state=" + link.searchParams.get("state"));
    try {
      await exchanging;
      expect((await connect("gmail", { method: "sign_in" })).status).toBe(200);
    } finally {
      release();
      duringTokenExchange = undefined;
    }
    expect((await returning).status).toBe(400);
    const after = (await ctx.services.secrets.keys(companyId)).filter(key => key.startsWith("CONN_"));
    expect(after).toHaveLength(2);
    expect(after).not.toContain(before[0]);
    expect(after.some(key => key.endsWith("_TOKENS"))).toBe(false);
    expect((await connections())[0]).toMatchObject({ enabled: false, status: "draft" });
  });

  it("requires a fresh registered-client sign-in for a legacy Google draft even if it has a raw state and verifier", async () => {
    const application = await ctx.services.toolConnections.createApplication(companyId, { key: "gmail", name: "Gmail", description: "", type: "mcp_http", status: "active" });
    const staleState = "a".repeat(32);
    const row = await ctx.services.toolConnections.createConnection(companyId, { applicationId: application.id, name: "Gmail", description: "", transport: "mcp_http", authKind: "oauth", credentialPolicy: "shared", config: { url: "https://gmailmcp.googleapis.com/mcp/v1", method: "sign_in", oauthState: staleState }, credentialKeys: [], stdioTemplateKey: null });
    await ctx.services.secrets.put(companyId, connectionOAuthKeys(row.id).verifier, "legacy-verifier");
    await expect(ctx.services.connectorDirect.completeOAuth(staleState, "one-time")).rejects.toThrow("No sign-in");
    expect((await ctx.services.toolConnections.getConnection(companyId, row.id)).enabled).toBe(false);
    await ctx.request("PUT", `/api/v1/companies/${companyId}/connectors/oauth-clients/google`, { clientId: "web-client", clientSecret: "private-google-secret" });
    expect((await connect("gmail", { method: "sign_in" })).status).toBe(200);
    expect((await connections()).map(connection => connection.id)).toEqual([row.id]);
  });

  it("keeps custom connections that share a Google application separate from the built-in sign-in", async () => {
    const application = await ctx.services.toolConnections.createApplication(companyId, { key: "gmail", name: "Gmail", description: "", type: "mcp_http", status: "active" });
    const custom = await ctx.services.toolConnections.createConnection(companyId, { applicationId: application.id, name: "Team mail proxy", description: "", transport: "mcp_http", authKind: "api_key", credentialPolicy: "shared", config: { url: "https://proxy.example.test/mcp" }, credentialKeys: [], stdioTemplateKey: null });
    await ctx.request("PUT", `/api/v1/companies/${companyId}/connectors/oauth-clients/google`, { clientId: "web-client", clientSecret: "private-google-secret" });
    expect((await connect("gmail", { method: "sign_in" })).status).toBe(200);
    expect((await connections()).find(row => row.id === custom.id)).toMatchObject({ authKind: "api_key", config: { url: "https://proxy.example.test/mcp" } });
    expect((await connections()).find(row => row.name === "Gmail")).toMatchObject({ authKind: "oauth", enabled: false });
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
