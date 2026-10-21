import { eq } from "drizzle-orm";
import { aggregatorAccounts } from "@hindsight-os/db";
import type { McpConnector, McpToolDescriptor } from "../mcp/client";
import { asAgent, aProfile, createCompany, hireAgent } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";
import { createAggregatorsService, type AggregatorsServiceDeps } from "./aggregators";
import { classifyProbeFailure } from "./aggregator-providers";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

interface Opened {
  url: unknown;
  credentials: Record<string, string>;
  transport: string;
}

/** An MCP server that answers however the test says, and records exactly how it was opened. */
function stubMcp(answer: () => McpToolDescriptor[]) {
  const opened: Opened[] = [];
  let closed = 0;
  const connector: McpConnector = async (input) => {
    opened.push({ url: input.config.url, credentials: { ...input.credentials }, transport: input.transport });
    return {
      listTools: async () => answer(),
      callTool: async () => ({}),
      close: async () => {
        closed += 1;
      },
    };
  };
  return { opened, connector, closedCount: () => closed };
}

const refuses = (message: string): McpConnector => async () => {
  throw new Error(message);
};

const tools = (count: number): McpToolDescriptor[] => Array.from({ length: count }, (_, i) => ({ name: `TOOL_${i}`, description: "", inputSchema: {} }));

const service = (mcp: McpConnector, authFn?: AggregatorsServiceDeps["authFn"], toolProfiles?: AggregatorsServiceDeps["toolProfiles"]) =>
  createAggregatorsService({
    ...(authFn ? { authFn } : {}),
    db: ctx.db,
    log: { info: () => undefined, warn: () => undefined },
    secrets: {
      put: ctx.services.secrets.put,
      readValue: ctx.services.secrets.readValue,
      remove: ctx.services.secrets.remove,
      bind: ctx.services.secrets.bind,
      bindings: ctx.services.secrets.bindings,
    },
    toolConnections: ctx.services.toolConnections,
    mcp,
    toolProfiles: toolProfiles ?? { ensureDefault: async () => undefined },
    publicUrl: "http://localhost:4800",
  });

const row = async (companyId: string) => (await ctx.db.select().from(aggregatorAccounts).where(eq(aggregatorAccounts.companyId, companyId)))[0];

/** The connections the operator's own page reads — the surface that answered zero while two accounts were connected. */
const connections = async (companyId: string) => ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-connections`)).json()) as { items: Array<Record<string, unknown>> }).items;

describe("connecting an aggregator account", () => {
  it("lists every provider before any is connected, with the address each one will use", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const accounts = await service(stubMcp(() => []).connector).list(company.id);
    expect(accounts.map((a) => a.provider)).toEqual(["composio", "arcade", "zapier", "executor"]);
    expect(accounts.every((a) => a.status === "not_connected" && a.messageCode === "not_connected")).toBe(true);
    // Composio has one address for everybody. The other three are the operator's own and have none until they
    // say — Arcade's gateway, Zapier's generated URL, an Executor server.
    expect(accounts.map((a) => a.url)).toEqual(["https://connect.composio.dev/mcp", null, null, null]);
  });

  /**
   * The correction this file was rewritten for. Composio is an MCP server, and the key an operator holds is the
   * consumer key from its "Sessions & API Key" page, sent as `x-consumer-api-key`. The first build asked
   * `backend.composio.dev` for toolkits with an `x-api-key` and was refused every time with a key that was fine.
   */
  it("opens Composio's MCP endpoint with the consumer-key header, and counts what is there", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const mcp = stubMcp(() => tools(11));
    const account = await service(mcp.connector).connect(company.id, "composio", { apiKey: "ck_example" });

    expect(mcp.opened).toHaveLength(1);
    expect(mcp.opened[0]).toMatchObject({ transport: "mcp_http", url: "https://connect.composio.dev/mcp" });
    expect(mcp.opened[0]!.credentials).toEqual({ "headers.x-consumer-api-key": "ck_example" });
    expect(account).toMatchObject({ status: "connected", messageCode: "connected", toolCount: 11, messageParams: { tools: 11 } });
  });

  /**
   * Arcade as Paperclip sets it up: a key and a user. The user id is not decoration — every app authorization
   * Arcade holds belongs to someone, so a gateway told nobody resolves nobody's accounts and reports success.
   */
  it("opens an Arcade gateway with a bearer token and the acting user", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const mcp = stubMcp(() => tools(4));
    const account = await service(mcp.connector).connect(company.id, "arcade", { apiKey: "arc_example", url: "https://api.arcade.dev/mcp/mine", userId: "chris@example.com" });

    expect(mcp.opened[0]).toMatchObject({ url: "https://api.arcade.dev/mcp/mine" });
    expect(mcp.opened[0]!.credentials).toEqual({ "headers.authorization": "Bearer arc_example", "headers.Arcade-User-ID": "chris@example.com" });
    expect(account).toMatchObject({ status: "connected", toolCount: 4, url: "https://api.arcade.dev/mcp/mine", userId: "chris@example.com" });
  });

  it("refuses an Arcade account with no acting user, and says which field is missing", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await expect(service(stubMcp(() => []).connector).connect(company.id, "arcade", { apiKey: "arc", url: "https://api.arcade.dev/mcp/mine" })).rejects.toMatchObject({
      details: { fields: [{ path: "userId" }] },
    });
    // Nothing was written: a refused field must not leave a key stored against an account that cannot open.
    expect(await row(company.id)).toBeUndefined();
    expect(await ctx.services.secrets.readValue(company.id, "ARCADE_API_KEY")).toBeNull();
  });

  /** Composio identifies the account from the key alone; asking for a user there would be a field with no answer. */
  it("does not ask Composio who its tools act as", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const mcp = stubMcp(() => tools(11));
    const account = await service(mcp.connector).connect(company.id, "composio", { apiKey: "ck" });
    expect(Object.keys(mcp.opened[0]!.credentials)).toEqual(["headers.x-consumer-api-key"]);
    expect(account.userId).toBeNull();
  });

  /** Guessing an address for Arcade would refuse the operator for a reason they cannot see. Ask instead. */
  it("refuses to guess an Arcade gateway, and says which field is missing", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await expect(service(stubMcp(() => []).connector).connect(company.id, "arcade", { apiKey: "arc_example" })).rejects.toMatchObject({ details: { fields: [{ path: "url" }] } });
    expect(await row(company.id)).toBeUndefined();
  });

  it("remembers the gateway, so a recheck does not ask for it again", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const mcp = stubMcp(() => tools(4));
    const svc = service(mcp.connector);
    await svc.connect(company.id, "arcade", { apiKey: "arc", url: "https://api.arcade.dev/mcp/mine", userId: "chris@example.com" });
    await svc.recheck(company.id, "arcade");
    expect(mcp.opened.map((o) => o.url)).toEqual(["https://api.arcade.dev/mcp/mine", "https://api.arcade.dev/mcp/mine"]);
    // The acting user is remembered too, or a recheck would quietly become a different request.
    expect(mcp.opened[1]!.credentials["headers.Arcade-User-ID"]).toBe("chris@example.com");
  });

  /**
   * The security property this file exists for. A provider's refusal carries its own prose, and over MCP it
   * carries the whole response body; Composio's REST refusals quote a masked fragment of the key back at you.
   * None of it may reach our database, so the stored row is checked field by field.
   */
  it("keeps nothing the provider said about the key, and nothing of the key itself", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const account = await service(refuses('Error POSTing to endpoint: {"error":"Invalid API key: sec**9999","status":401}')).connect(company.id, "composio", { apiKey: "secret_key_9999" });

    expect(account).toMatchObject({ status: "rejected", messageCode: "key_rejected", messageParams: {} });
    const stored = JSON.stringify(await row(company.id));
    expect(stored).not.toContain("secret_key_9999");
    expect(stored).not.toContain("sec**9999");
    expect(stored).not.toContain("Invalid API key");
    expect(stored).not.toContain("POSTing");
  });

  /** A refused key is still the operator's key: it stays stored so they can recheck it or replace it. */
  it("stores the key even when the handshake refuses it, so a recheck is possible", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await service(refuses("401 Unauthorized")).connect(company.id, "composio", { apiKey: "wrong-at-first" });
    expect(await ctx.services.secrets.readValue(company.id, "COMPOSIO_API_KEY")).toBe("wrong-at-first");

    const good = stubMcp(() => tools(7));
    const account = await service(good.connector).recheck(company.id, "composio");
    expect(good.opened[0]!.credentials).toEqual({ "headers.x-consumer-api-key": "wrong-at-first" });
    expect(account).toMatchObject({ status: "connected", toolCount: 7 });
  });

  /**
   * "We could not reach Composio" and "you have nothing" are different claims. A failed check must not blank a
   * count that was true when it was written, or a flaky network reads as a catalogue that emptied itself.
   */
  it("a later failure keeps the last good count rather than zeroing it", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await service(stubMcp(() => tools(11)).connector).connect(company.id, "composio", { apiKey: "k" });
    const account = await service(refuses("fetch failed")).recheck(company.id, "composio");
    expect(account).toMatchObject({ status: "unreachable", messageCode: "unreachable", toolCount: 11 });
  });

  it("closes the session it opened, success or failure", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const mcp = stubMcp(() => tools(2));
    await service(mcp.connector).connect(company.id, "composio", { apiKey: "k" });
    expect(mcp.closedCount()).toBe(1);
  });

  /**
   * A sign-in that saves itself as keyed is a card offering "Replace key" for a key that does not exist, and a
   * recheck that goes looking in the vault for one. The default on `save` is the key path, so this is the one
   * call that has to say otherwise.
   */
  it("records a completed sign-in as signed in, not as keyed", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    // The exchange itself is the SDK's; what is asserted here is what we record once it succeeds. The stub saves
    // tokens the way the real one does, because that is the only place the connection's bearer header comes from.
    const svc = service(stubMcp(() => tools(8)).connector, async (provider) => {
      await provider.saveTokens({ access_token: "arc-access-token", token_type: "Bearer" });
      return "AUTHORIZED";
    });
    await ctx.db.insert(aggregatorAccounts).values({
      id: "01a15b19-adc6-7561-b70f-444cd9e32800",
      companyId: company.id,
      provider: "arcade",
      secretKey: "ARCADE_API_KEY",
      authKind: "oauth",
      url: "https://api.arcade.dev/mcp/mine",
      oauthState: "state-abc",
      status: "not_connected",
      messageCode: "not_connected",
      messageParams: {},
    });

    const { account } = await svc.completeOAuth("state-abc", "code-xyz");
    expect(account).toMatchObject({ authKind: "oauth", status: "connected", toolCount: 8 });
    // The state is spent: a callback replayed with it must not find an account to finish a second time.
    expect((await row(company.id))?.oauthState).toBeNull();
  });

  it("disconnecting takes the key out of the vault and the row with it", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const svc = service(stubMcp(() => tools(3)).connector);
    await svc.connect(company.id, "composio", { apiKey: "k" });

    const account = await svc.disconnect(company.id, "composio");
    expect(account).toMatchObject({ status: "not_connected", messageCode: "not_connected", toolCount: null });
    expect(await ctx.services.secrets.readValue(company.id, "COMPOSIO_API_KEY")).toBeNull();
    expect(await row(company.id)).toBeUndefined();
    // And the connection with them: a tool left behind is one an agent would list and could not open.
    expect(await connections(company.id)).toEqual([]);
    expect(await ctx.services.secrets.bindings(company.id, { targetType: "tool_connection" })).toEqual([]);
  });

  it("connecting again replaces the key rather than making a second account", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const svc = service(stubMcp(() => tools(1)).connector);
    await svc.connect(company.id, "composio", { apiKey: "first" });
    await svc.connect(company.id, "composio", { apiKey: "second" });
    expect(await ctx.db.select().from(aggregatorAccounts).where(eq(aggregatorAccounts.companyId, company.id))).toHaveLength(1);
    expect(await ctx.services.secrets.readValue(company.id, "COMPOSIO_API_KEY")).toBe("second");
  });
});

/**
 * The gap this file was rewritten to close.
 *
 * Composio connected with eleven tools, Arcade with eight, and `GET /tool-connections` answered zero rows — so
 * nineteen tools existed and no agent could call one. A tool reaches an agent as a catalogue entry and a
 * catalogue entry belongs to a connection, so an account that is not a connection is an account nobody sees.
 * These tests assert the connection, and then the only thing that actually matters: that an agent lists the tool.
 */
describe("a connected account is a tool connection", () => {
  it("connecting Composio writes one, turned on, with its catalogue read through it", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    // One fake server answers both the probe and the catalogue refresh, because upstream there is only one.
    ctx.fakeMcp.serveAll([{ name: "COMPOSIO_SEARCH_TOOLS" }, { name: "COMPOSIO_MANAGE_CONNECTIONS" }]);
    const account = await service(ctx.fakeMcp.connector).connect(company.id, "composio", { apiKey: "ck_example" });
    expect(account.status).toBe("connected");

    const listed = await connections(company.id);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      applicationKey: "composio",
      transport: "mcp_http",
      config: { url: "https://connect.composio.dev/mcp" },
      enabled: true,
      status: "active",
      credentialKeys: ["COMPOSIO_API_KEY"],
      toolCount: 2,
    });
    // The key is named and never carried: `config` goes back to every page that lists connections.
    expect(JSON.stringify(listed[0]!.config)).not.toContain("ck_example");
    const bindings = await ctx.services.secrets.bindings(company.id, { targetType: "tool_connection" });
    expect(bindings.map((b) => [b.key, b.configPath])).toEqual([["COMPOSIO_API_KEY", "headers.x-consumer-api-key"]]);
  });

  /**
   * Arcade's header is a bearer token and its gateway resolves authorizations against an acting user, so the
   * two travel differently: the credential through the vault, the user id through `config`, which may hold one
   * and not the other.
   */
  it("connecting Arcade binds a bearer token and carries the acting user in config", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    ctx.fakeMcp.serveAll([{ name: "Gmail_ListEmails" }]);
    await service(ctx.fakeMcp.connector).connect(company.id, "arcade", { apiKey: "arc_example", url: "https://api.arcade.dev/mcp/mine", userId: "chris@example.com" });

    const listed = await connections(company.id);
    expect(listed[0]).toMatchObject({
      applicationKey: "arcade",
      config: { url: "https://api.arcade.dev/mcp/mine", headers: { "Arcade-User-ID": "chris@example.com" } },
      credentialKeys: ["ARCADE_MCP_AUTHORIZATION"],
      enabled: true,
      toolCount: 1,
    });
    expect(JSON.stringify(listed[0]!.config)).not.toContain("arc_example");
    // The header value lives in the vault whole, because nothing between the vault and the socket adds a scheme.
    expect(await ctx.services.secrets.readValue(company.id, "ARCADE_MCP_AUTHORIZATION")).toBe("Bearer arc_example");
    // And the resolver, not this service, is what put it on the session the refresh opened.
    expect(ctx.fakeMcp.opened.at(-1)!.credentials).toEqual({ "headers.authorization": "Bearer arc_example" });
  });

  it("a completed sign-in writes one too, with the access token as its bearer header", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    ctx.fakeMcp.serveAll([{ name: "Gmail_ListEmails" }, { name: "Slack_SendMessage" }]);
    const svc = service(ctx.fakeMcp.connector, async (provider) => {
      await provider.saveTokens({ access_token: "arc-access-token", token_type: "Bearer" });
      return "AUTHORIZED";
    });
    await ctx.db.insert(aggregatorAccounts).values({
      id: "01a15b19-adc6-7561-b70f-444cd9e32801",
      companyId: company.id,
      provider: "arcade",
      secretKey: "ARCADE_API_KEY",
      authKind: "oauth",
      url: "https://api.arcade.dev/mcp/mine",
      oauthState: "state-signed-in",
      status: "not_connected",
      messageCode: "not_connected",
      messageParams: {},
    });

    await svc.completeOAuth("state-signed-in", "code-xyz");
    expect(await connections(company.id)).toMatchObject([{ applicationKey: "arcade", enabled: true, status: "active", credentialKeys: ["ARCADE_MCP_AUTHORIZATION"], toolCount: 2 }]);
    // No key was ever pasted here: the bearer header is the token the sign-in produced, read back from the vault.
    expect(ctx.fakeMcp.opened.at(-1)!.credentials).toEqual({ "headers.authorization": "Bearer arc-access-token" });
  });

  /**
   * The assertion that would have caught the whole gap, and the only one that matters to the person using this:
   * an agent, granted the connection and inside a profile that reaches it, lists a Composio tool by its name.
   */
  it("and a granted agent lists one of its tools by name", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "CTO" })) as { id: string; apiKey: { token: string } };
    const trusted = await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { extraClaims: ["tools:read", "tools:use"] });
    expect(trusted.status).toBe(200);

    ctx.fakeMcp.serveAll([{ name: "COMPOSIO_SEARCH_TOOLS", description: "Find a toolkit" }]);
    await service(ctx.fakeMcp.connector).connect(company.id, "composio", { apiKey: "ck_example" });

    // What the operator does next, through the same routes the page uses: give it to the company, and put it
    // inside the profile this agent is bound to.
    const connection = (await connections(company.id))[0] as { id: string };
    const granted = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "organization" });
    expect(granted.status).toBe(201);
    const profile = await aProfile(ctx, company.id, { key: "bound", name: "Bound" }, { bindTo: agent.id });
    const entry = await ctx.request("POST", `/api/v1/companies/${company.id}/tool-profiles/${profile.id}/entries`, { effect: "include", selector: { applicationKey: "composio" } });
    expect(entry.status).toBe(201);

    const res = await ctx.request("GET", "/api/v1/agents/me/tools", undefined, asAgent(agent.apiKey.token));
    const body = (await res.json()) as { items: Array<{ name: string; connectionName: string }> };
    expect(body.items.map((t) => t.name)).toEqual(["composio__COMPOSIO_SEARCH_TOOLS"]);
    expect(body.items[0]!.connectionName).toBe("Composio");
    // Nothing of the key reaches the agent, on this surface or any other.
    expect(JSON.stringify(body)).not.toContain("ck_example");
  });

  /**
   * The same thing without the operator writing a profile, which is the promise the Connectors page actually
   * makes: "connect an aggregator once and every tool it exposes becomes available to your agents".
   *
   * `decideToolAccess` denies with `no_profile` when a company's rulebook is empty, so before this the sentence
   * was false — Chris connected Composio, granted it, and every agent still saw nothing. The first connection
   * now brings one allow-all profile bound at company level, and nothing about the decision engine changes: the
   * reviewed-agent fence, the policies and the grants all still run.
   */
  it("a company that has written no profile still lets a granted agent see the tools", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "CTO" })) as { id: string; apiKey: { token: string } };
    expect((await ctx.request("PATCH", `/api/v1/companies/${company.id}/agents/${agent.id}/trust`, { extraClaims: ["tools:read", "tools:use"] })).status).toBe(200);

    ctx.fakeMcp.serveAll([{ name: "COMPOSIO_SEARCH_TOOLS", description: "Find a toolkit" }]);
    // The real profiles service, not the stub the other tests use: the seeding is what is under test.
    await service(ctx.fakeMcp.connector, undefined, ctx.services.toolProfiles).connect(company.id, "composio", { apiKey: "ck_example" });

    const connection = (await connections(company.id))[0] as { id: string };
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/tool-connections/${connection.id}/grants`, { kind: "organization" })).status).toBe(201);

    const res = await ctx.request("GET", "/api/v1/agents/me/tools", undefined, asAgent(agent.apiKey.token));
    const body = (await res.json()) as { items: Array<{ name: string }> };
    expect(body.items.map((t) => t.name)).toEqual(["composio__COMPOSIO_SEARCH_TOOLS"]);
  });

  /** Seeded once. An operator who deletes it has deleted it, and a second connection must not bring it back. */
  it("seeds the default profile once, not once per connection", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    ctx.fakeMcp.serveAll([{ name: "COMPOSIO_SEARCH_TOOLS", description: "Find a toolkit" }]);
    const svc = service(ctx.fakeMcp.connector, undefined, ctx.services.toolProfiles);
    await svc.connect(company.id, "composio", { apiKey: "ck_example" });
    await svc.connect(company.id, "arcade", { apiKey: "arc", url: "https://api.arcade.dev/mcp/mine", userId: "chris@example.com" });
    expect(await ctx.services.toolProfiles.list(company.id)).toHaveLength(1);
  });
});

/**
 * Without a status code to read, the only signal is the transport's message. Being wrong in the careless
 * direction — calling a provider outage a bad key — sends an operator to rotate a credential that works, so
 * anything unrecognised has to land on `provider_error`.
 */
describe("reading a failed handshake", () => {
  it.each([
    ['Error POSTing to endpoint: {"error":"Authorization required"}', "key_rejected"],
    ["HTTP 401", "key_rejected"],
    ["Request failed with status 403", "key_rejected"],
    ["Invalid API key: abc**def", "key_rejected"],
    ["fetch failed", "unreachable"],
    ["connect ECONNREFUSED 127.0.0.1:443", "unreachable"],
    ["getaddrinfo ENOTFOUND connect.composio.dev", "unreachable"],
    ["The operation was aborted", "unreachable"],
    ["Error POSTing to endpoint: {\"error\":\"internal\"} 503", "provider_error"],
    ["Unexpected end of JSON input", "provider_error"],
    ["something nobody has seen before", "provider_error"],
  ])("%s reads as %s", (message, expected) => {
    expect(classifyProbeFailure(new Error(message))).toBe(expected);
  });
});

/**
 * Zapier, whose credential is its address.
 *
 * Paperclip's own definition is one line — *"Use the complete provider-generated MCP URL from Zapier"*, auth
 * `none`, risk tier S3 — and S3 is right because the token is inside the URL. There is no key to paste and no
 * sign-in to complete; an operator builds a server in Zapier's console, chooses which of their connected apps it
 * exposes, and is handed one string that opens it.
 *
 * Which makes the whole of this suite one question: does that string stay out of everywhere a string is read
 * back from?
 */
describe("connecting Zapier, whose address is its credential", () => {
  const GENERATED = "https://mcp.zapier.com/api/mcp/s/zap-secret-token/mcp";

  it("dials the generated address, which nothing else knows", async () => {
    const company = (await createCompany(ctx, { name: "Zap Co", slug: "zap-co" })) as { id: string };
    const mcp = stubMcp(() => tools(7));
    const account = await service(mcp.connector).connect(company.id, "zapier", { url: GENERATED });

    expect(account).toMatchObject({ provider: "zapier", status: "connected", toolCount: 7, authKind: "api_key" });
    expect(mcp.opened[0]?.credentials).toEqual({ url: GENERATED });
  });

  /**
   * The assertion this provider exists to satisfy. `config` is read back by every page that lists connections
   * and by the aggregator list itself, so the token-bearing URL may appear in neither — only the origin.
   */
  it("keeps the token out of the connection's config and out of the account row", async () => {
    const company = (await createCompany(ctx, { name: "Zap Co", slug: "zap-co" })) as { id: string };
    await service(stubMcp(() => tools(3)).connector).connect(company.id, "zapier", { url: GENERATED });

    const stored = await row(company.id);
    expect(stored?.url).toBe("https://mcp.zapier.com");

    const [connection] = (await connections(company.id)).filter((item) => item.name === "Zapier");
    expect(connection).toBeDefined();
    expect(JSON.stringify(connection)).not.toContain("zap-secret-token");
    expect((connection?.config as { url?: string } | undefined)?.url).toBe("https://mcp.zapier.com");
  });

  /** And the listing endpoint, which is a different serialisation of the same facts. */
  it("never returns the generated address from the aggregator list", async () => {
    const company = (await createCompany(ctx, { name: "Zap Co", slug: "zap-co" })) as { id: string };
    const svc = service(stubMcp(() => tools(3)).connector);
    await svc.connect(company.id, "zapier", { url: GENERATED });

    const listed = await svc.list(company.id);
    expect(JSON.stringify(listed)).not.toContain("zap-secret-token");
    expect(listed.find((item) => item.provider === "zapier")).toMatchObject({ url: "https://mcp.zapier.com" });
  });

  /** Asking for a key would be asking for something Zapier does not issue; asking for the URL is the whole form. */
  it("refuses a connect with no address, naming the field the operator can actually fill", async () => {
    const company = (await createCompany(ctx, { name: "Zap Co", slug: "zap-co" })) as { id: string };
    await expect(service(stubMcp(() => tools(1)).connector).connect(company.id, "zapier", {})).rejects.toMatchObject({
      details: { fields: [{ path: "url" }] },
    });
  });

  it("sends no header at all, because Zapier issues nothing to put in one", async () => {
    const company = (await createCompany(ctx, { name: "Zap Co", slug: "zap-co" })) as { id: string };
    const mcp = stubMcp(() => tools(2));
    await service(mcp.connector).connect(company.id, "zapier", { url: GENERATED });
    expect(Object.keys(mcp.opened[0]?.credentials ?? {}).filter((key) => key.startsWith("headers."))).toEqual([]);
  });
});

/**
 * Executor: an address the operator supplies and a sign-in, which is the plainest of the four.
 *
 * Nothing secret is in its URL and there is no key to paste — Paperclip offers it as a URL plus dynamic client
 * registration, which is the OAuth path this product already had for Arcade.
 */
describe("connecting Executor", () => {
  it("offers a sign-in, and takes the operator's own address", async () => {
    const company = (await createCompany(ctx, { name: "Exec Co", slug: "exec-co" })) as { id: string };
    const svc = service(stubMcp(() => tools(4)).connector);

    const listed = await svc.list(company.id);
    expect(listed.find((item) => item.provider === "executor")).toMatchObject({ supportsOAuth: true, url: null, status: "not_connected" });
  });

  it("has no gateway of its own, so a connect with no address is refused", async () => {
    const company = (await createCompany(ctx, { name: "Exec Co", slug: "exec-co" })) as { id: string };
    await expect(service(stubMcp(() => tools(1)).connector).connect(company.id, "executor", { apiKey: "tok" })).rejects.toMatchObject({
      details: { fields: [{ path: "url" }] },
    });
  });

  it("sends its token as a bearer, and shows its address because nothing in it is secret", async () => {
    const company = (await createCompany(ctx, { name: "Exec Co", slug: "exec-co" })) as { id: string };
    const mcp = stubMcp(() => tools(4));
    const account = await service(mcp.connector).connect(company.id, "executor", { apiKey: "exec-token", url: "https://exec.example.com/mcp" });

    expect(account).toMatchObject({ provider: "executor", status: "connected", toolCount: 4, url: "https://exec.example.com/mcp" });
    expect(mcp.opened[0]?.credentials).toEqual({ "headers.authorization": "Bearer exec-token" });
  });
});

/** Every provider the server can store must be a provider the page and the descriptors know about. */
describe("the four providers", () => {
  it("offers all of them, connected or not", async () => {
    const company = (await createCompany(ctx, { name: "Four Co", slug: "four-co" })) as { id: string };
    const listed = await service(stubMcp(() => tools(1)).connector).list(company.id);
    expect(listed.map((item) => item.provider).sort()).toEqual(["arcade", "composio", "executor", "zapier"]);
  });
});
