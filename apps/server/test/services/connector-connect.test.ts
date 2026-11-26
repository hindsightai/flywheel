import type { ConnectorConnectResult } from "@hindsight-os/shared";
import { createWaysToConnectService } from "../../src/services/ways-to-connect";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

/** The two tools a Composio account advertises that matter here; the manage tool is the one this file calls. */
const COMPOSIO_TOOLS = [{ name: "COMPOSIO_MANAGE_CONNECTIONS" }, { name: "COMPOSIO_SEARCH_TOOLS" }];

/**
 * A company whose Composio account is connected, which — since Task 1 — means a tool connection with a
 * catalogue. The same fake server answers the probe, the catalogue refresh and the manage call, because
 * upstream there is only one.
 */
async function withComposio(tools: Array<{ name: string }> = COMPOSIO_TOOLS): Promise<string> {
  const company = (await createCompany(ctx)) as { id: string };
  ctx.fakeMcp.serveAll(tools);
  await ctx.services.aggregators.connect(company.id, "composio", { apiKey: "ck_example" });
  return company.id;
}

async function withArcade(tools: Array<{ name: string }>): Promise<string> {
  const company = (await createCompany(ctx)) as { id: string };
  ctx.fakeMcp.serveAll(tools);
  await ctx.services.aggregators.connect(company.id, "arcade", { apiKey: "arc_example", url: "https://api.arcade.dev/mcp/mine", userId: "chris@example.com" });
  return company.id;
}

/** What the manage tool answers, in whichever of the shapes the test is about. */
const answers = (result: unknown, tool = "COMPOSIO_MANAGE_CONNECTIONS"): void => ctx.fakeMcp.answer(tool, result);

const connect = (companyId: string, identity = "slack", provider: "composio" | "arcade" = "composio"): Promise<ConnectorConnectResult> =>
  ctx.services.connectorConnect.connect(companyId, ctx.operator.id, identity, provider);

/** The call the service made, as the fake recorded it: which tool, and with what arguments. */
const lastCall = () => ctx.fakeMcp.calls.at(-1)!;

describe("authorizing a catalogue entry inside an aggregator", () => {
  /**
   * The shape this is most likely to be got wrong on, and the one the live gateway actually uses: the payload is
   * a JSON *string* inside a `content[].text` block. A reader that only walks objects sees nothing here and
   * reports a live toolkit as not connected.
   */
  it("reads a connected toolkit out of a content[].text block", async () => {
    const companyId = await withComposio();
    answers({
      result: {
        isError: false,
        content: [
          {
            type: "text",
            text: JSON.stringify({ data: { results: { slack: { toolkit: "slack", status: "active", accounts: [{ id: "ca_1", alias: "Work", status: "active", is_default: true, access_token: "never-store-this" }] } } }, error: null, successful: true }),
          },
        ],
      },
    });

    const result = await connect(companyId);
    expect(result).toMatchObject({ identity: "slack", provider: "composio", toolkit: "slack", status: "connected", messageCode: "connected", authorizationUrl: null });
    // Identity and state only: an aggregator's account record also carries the token it holds for the company.
    expect(result.accounts).toEqual([{ id: "ca_1", alias: "Work", status: "ACTIVE", isDefault: true }]);
    expect(JSON.stringify(result)).not.toContain("never-store-this");
  });

  it("reads a connected toolkit out of structuredContent too", async () => {
    const companyId = await withComposio();
    answers({ result: { structuredContent: { data: { results: { slack: { toolkit: "slack", status: "ACTIVE" } } } } } });
    expect(await connect(companyId)).toMatchObject({ status: "connected", messageCode: "connected" });
  });

  /** Composio's answer to `add`: a hosted link on its own domain, nested wherever it likes. */
  /**
   * An authorization that succeeds can change what the aggregator offers, and until the connection's catalogue is
   * read again an agent cannot see it. It matters for a gateway with a tool per service, like Arcade's: authorize
   * Slack, and without this the tools that unlocked never reach an agent.
   */
  it("re-reads the aggregator's catalogue once a service is connected", async () => {
    const companyId = await withArcade([{ name: "Slack_ManageAuthorization" }]);
    const before = (await ctx.services.toolConnections.listConnections(companyId))[0]!;
    expect(before.toolCount).toBe(1);

    // What authorizing Slack does upstream: the gateway now offers its tools too.
    ctx.fakeMcp.serveAll([{ name: "Slack_ManageAuthorization" }, { name: "Slack_SendMessage" }, { name: "Slack_ListChannels" }]);
    answers({ result: { structuredContent: { results: { slack: { toolkit: "slack", status: "ACTIVE" } } } } }, "Slack_ManageAuthorization");
    expect(await connect(companyId, "slack", "arcade")).toMatchObject({ status: "connected" });

    const after = (await ctx.services.toolConnections.listConnections(companyId))[0]!;
    expect(after.toolCount).toBe(3);
  });

  it("hands back Composio's hosted link as an authorization URL", async () => {
    const companyId = await withComposio();
    answers({ data: { results: { slack: { redirect_url: "https://connect.composio.dev/link/abc123" } } } });

    const result = await connect(companyId);
    expect(result).toMatchObject({ status: "authorization_required", messageCode: "authorization_required", authorizationUrl: "https://connect.composio.dev/link/abc123" });
  });

  it("reads a tool with an ACTIVE account as connected, though a second add hands back a new link", async () => {
    const companyId = await withComposio();
    answers({
      data: {
        results: {
          slack: {
            redirect_url: "https://connect.composio.dev/link/again",
            accounts: [{ id: "ca_live", status: "ACTIVE", is_default: true }, { id: "ca_new", status: "INITIATED" }],
          },
        },
      },
    });

    const result = await connect(companyId);
    expect(result).toMatchObject({ status: "connected", messageCode: "connected", authorizationUrl: null });
    const ways = await createWaysToConnectService({ db: ctx.db }).waysFor(companyId, "slack");
    expect(ways.connected).toBe(true);
  });

  /** A team adds one more account. The link of the new account comes back, and the active account stays connected. */
  it("hands back the link of another account with its alias, and keeps the tool connected", async () => {
    const companyId = await withComposio();
    answers({ data: { results: { slack: { redirect_url: "https://connect.composio.dev/link/second", accounts: [{ id: "ca_live", status: "ACTIVE", is_default: true }] } } } });

    const result = await ctx.services.connectorConnect.connect(companyId, ctx.operator.id, "slack", "composio", { another: true, alias: "Video Channel" });
    expect(lastCall()).toMatchObject({ args: { toolkits: [{ name: "slack", action: "add", alias: "Video Channel" }] } });
    expect(result).toMatchObject({ status: "authorization_required", authorizationUrl: "https://connect.composio.dev/link/second" });
    const ways = await createWaysToConnectService({ db: ctx.db }).waysFor(companyId, "slack");
    expect(ways.connected).toBe(true);
  });

  it("refuses another account through Arcade, which holds one sign-in for each tool", async () => {
    const companyId = await withArcade([{ name: "Slack_ManageAuthorization" }]);
    await expect(ctx.services.connectorConnect.connect(companyId, ctx.operator.id, "slack", "arcade", { another: true })).rejects.toMatchObject({ details: { fields: [{ path: "another" }] } });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  /**
   * `redirect_url` is an ordinary field name that ordinary application data also carries. A link we hand a
   * browser is one we are vouching for, so only Composio's own handoff host counts.
   */
  it("does not follow a redirect_url on somebody else's host", async () => {
    const companyId = await withComposio();
    answers({ data: { results: { slack: { redirect_url: "https://untrusted.example/link/abc123" } } } });
    expect(await connect(companyId)).toMatchObject({ status: "not_connected", messageCode: "not_connected", authorizationUrl: null });
  });

  /** Arcade answers an errored result with the provider's own sign-in URL, inside a text block. */
  it("reads Arcade's authorization_url off an errored result", async () => {
    const companyId = await withArcade([{ name: "Slack_ManageAuthorization" }, { name: "Slack_SendMessage" }]);
    answers({ result: { isError: true, content: [{ type: "text", text: JSON.stringify({ authorization_url: "https://slack.com/oauth/v2/authorize?state=test", message: "Not executed; authorize first" }) }] } }, "Slack_ManageAuthorization");

    const result = await connect(companyId, "slack", "arcade");
    // `slack`, not `slack-api`: Arcade publishes both as separate integrations and the Slack card is the first.
    expect(result).toMatchObject({ provider: "arcade", toolkit: "slack", status: "authorization_required", authorizationUrl: "https://slack.com/oauth/v2/authorize?state=test" });
    // Arcade's own sentence about what it did not execute is not the operator's to read.
    expect(JSON.stringify(result)).not.toContain("Not executed");
  });

  /** The protocol's own way of asking: a JSON-RPC error carrying URL elicitations. */
  it("reads an elicited URL out of a -32042 error", async () => {
    const companyId = await withComposio();
    answers({ error: { code: -32042, data: { elicitations: [{ mode: "url", elicitationId: "consent-1", url: "https://connect.composio.dev/link/elicited" }] } } });
    expect(await connect(companyId)).toMatchObject({ status: "authorization_required", authorizationUrl: "https://connect.composio.dev/link/elicited" });
  });

  it("reads an elicitation/create request the same way", async () => {
    const companyId = await withComposio();
    answers({ method: "elicitation/create", params: { mode: "url", elicitationId: "consent-2", url: "https://connect.composio.dev/link/asked" } });
    expect(await connect(companyId)).toMatchObject({ status: "authorization_required", authorizationUrl: "https://connect.composio.dev/link/asked" });
  });

  /**
   * A link that reaches the operator's browser is one we vouched for. Three ways a handoff can be dressed up as
   * something it is not: a scheme that is not navigation at all, plaintext on the one hop a token travels, and
   * userinfo, which puts a trusted host in front of the eyes and an untrusted one in front of the request.
   */
  it.each([
    ["a javascript: URL", "javascript:alert(1)"],
    ["plaintext http", "http://connect.composio.dev/link/abc123"],
    ["userinfo in front of the host", "https://connect.composio.dev@evil.example/link/abc123"],
  ])("refuses %s rather than handing a browser one", async (_label, url) => {
    const companyId = await withComposio();
    answers({ error: { code: -32042, data: { elicitations: [{ mode: "url", elicitationId: "consent-3", url }] } } });
    expect(await connect(companyId)).toMatchObject({ status: "not_connected", authorizationUrl: null });
  });

  /**
   * The security property, as in `aggregator-providers.ts`: Composio's refusals quote a masked fragment of the
   * API key back at you, so what the provider said may not reach the result, the log or the page.
   */
  it("turns an errored result into a code and keeps none of what the provider said", async () => {
    const companyId = await withComposio();
    answers({ result: { isError: true, content: [{ type: "text", text: JSON.stringify({ successful: false, error: "Invalid API key: ck_**ample for toolkit slack" }) }] } });

    const result = await connect(companyId);
    expect(result).toMatchObject({ status: "not_connected", messageCode: "provider_error", authorizationUrl: null });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("Invalid API key");
    expect(serialized).not.toContain("ck_**ample");
  });

  /** `successful: false` with no transport error is still a refusal, and a successful answer carries `error: null`. */
  it("treats successful:false as a refusal without treating error:null as one", async () => {
    const companyId = await withComposio();
    answers({ result: { content: [{ type: "text", text: JSON.stringify({ successful: false, error: null }) }] } });
    expect(await connect(companyId)).toMatchObject({ messageCode: "provider_error" });
  });

  /** A handshake that never landed is not the operator's problem; the message is matched and then dropped. */
  it("reports an unreachable gateway as a code, not as the transport's words", async () => {
    const companyId = await withComposio();
    ctx.fakeMcp.fail("COMPOSIO_MANAGE_CONNECTIONS", new Error("getaddrinfo ENOTFOUND connect.composio.dev"));
    const result = await connect(companyId);
    expect(result).toMatchObject({ status: "not_connected", messageCode: "unreachable" });
    expect(JSON.stringify(result)).not.toContain("ENOTFOUND");
  });

  it("reports a refused credential as key_rejected", async () => {
    const companyId = await withComposio();
    ctx.fakeMcp.fail("COMPOSIO_MANAGE_CONNECTIONS", new Error('Error POSTing to endpoint: {"error":"Invalid API key: sec**9999","status":401}'));
    const result = await connect(companyId);
    expect(result).toMatchObject({ messageCode: "key_rejected" });
    expect(JSON.stringify(result)).not.toContain("sec**9999");
  });

  /**
   * Only the requested toolkit can establish success. A reader that does not scope by toolkit sees the Gmail
   * account here and tells the operator Slack is connected.
   */
  it("does not let another toolkit's live account count as this one", async () => {
    const companyId = await withComposio();
    answers({ results: { gmail: { toolkit: "gmail", status: "ACTIVE" }, slack: { toolkit: "slack", accounts: [{ id: "ca_2", status: "INITIATED" }] } } });

    const result = await connect(companyId);
    expect(result).toMatchObject({ status: "not_connected", messageCode: "not_connected" });
    expect(result.accounts).toEqual([{ id: "ca_2", alias: null, status: "INITIATED", isDefault: false }]);
  });

  /** The call itself: Composio's one tool, named, with the toolkit and the action it was asked for. */
  it("calls COMPOSIO_MANAGE_CONNECTIONS with the toolkit this aggregator calls the service", async () => {
    const companyId = await withComposio();
    answers({ results: { slack: { redirect_url: "https://connect.composio.dev/link/abc123" } } });
    await connect(companyId);
    expect(lastCall()).toMatchObject({ name: "COMPOSIO_MANAGE_CONNECTIONS", args: { toolkits: [{ name: "slack", action: "add" }] } });
  });

  /** A card reads the state without changing it, which is a different action against the same tool. */
  it("reads per-app account status with the list action", async () => {
    const companyId = await withComposio();
    answers({ results: { slack: { toolkit: "slack", status: "active", accounts: [{ id: "ca_3", alias: "Acme", status: "active", is_default: true }] } } });

    const result = await ctx.services.connectorConnect.status(companyId, ctx.operator.id, "slack", "composio");
    expect(lastCall()).toMatchObject({ args: { toolkits: [{ name: "slack", action: "list" }] } });
    expect(result).toMatchObject({ status: "connected", accounts: [{ id: "ca_3", alias: "Acme", status: "ACTIVE", isDefault: true }] });
  });

  /**
   * A gateway whose catalogue has no tool that could authorize anything cannot do this, and saying so is better
   * than a call that fails upstream with a sentence we would have to repeat.
   */
  it("says so when the aggregator's own connection offers no management tool", async () => {
    const companyId = await withComposio([{ name: "COMPOSIO_SEARCH_TOOLS" }]);
    expect(await connect(companyId)).toMatchObject({ status: "not_connected", messageCode: "no_management_tool" });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  /**
   * Arcade answers `authorization_url` from *any* unauthorized tool, so reaching for an arbitrary one to find
   * out whether a sign-in is needed would mean invoking a stranger's write. Only its authorization tool is called.
   */
  it("will not call an ordinary Arcade tool to discover whether authorization is needed", async () => {
    const companyId = await withArcade([{ name: "Slack_SendMessage" }]);
    expect(await connect(companyId, "slack", "arcade")).toMatchObject({ messageCode: "no_management_tool" });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  it("refuses a connector the chosen aggregator does not offer, and says which field is wrong", async () => {
    const companyId = await withComposio();
    // Composio has no toolkit for this one; Arcade is the only route to it.
    await expect(connect(companyId, "cursoragents", "composio")).rejects.toMatchObject({ details: { fields: [{ path: "provider" }] } });
    expect(ctx.fakeMcp.calls).toHaveLength(0);
  });

  it("refuses an identity that is not in the catalogue", async () => {
    const companyId = await withComposio();
    await expect(connect(companyId, "notaservice")).rejects.toMatchObject({ code: "not_found" });
  });

  /** Connecting a service through an aggregator the company does not hold is not a thing that can be attempted. */
  it("refuses when no aggregator account is connected", async () => {
    const company = (await createCompany(ctx)) as { id: string };
    await expect(connect(company.id)).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("the connect route", () => {
  it("answers the catalogue card with what the aggregator said", async () => {
    const companyId = await withComposio();
    answers({ result: { content: [{ type: "text", text: JSON.stringify({ data: { results: { slack: { redirect_url: "https://connect.composio.dev/link/from-the-route" } } } }) }] } });

    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/connectors/slack/connect`, { provider: "composio" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ identity: "slack", provider: "composio", status: "authorization_required", authorizationUrl: "https://connect.composio.dev/link/from-the-route", messageParams: { service: "Slack" } });
  });

  it("passes another and the alias from the request body", async () => {
    const companyId = await withComposio();
    answers({ data: { results: { slack: { redirect_url: "https://connect.composio.dev/link/route", accounts: [{ id: "ca_live", status: "ACTIVE" }] } } } });

    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/connectors/slack/connect`, { provider: "composio", another: true, alias: "Video Channel" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "authorization_required", authorizationUrl: "https://connect.composio.dev/link/route" });
    expect(lastCall()).toMatchObject({ args: { toolkits: [{ name: "slack", action: "add", alias: "Video Channel" }] } });
  });

  it("answers per-app status on the same entry", async () => {
    const companyId = await withComposio();
    answers({ results: { slack: { toolkit: "slack", accounts: [{ id: "ca_4", status: "active" }], status: "active" } } });

    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/connectors/slack/status?provider=composio`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "connected", accounts: [{ id: "ca_4", status: "ACTIVE" }] });
  });

  it("refuses an unknown company", async () => {
    const res = await ctx.request("POST", "/api/v1/companies/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50/connectors/slack/connect", { provider: "composio" });
    expect(res.status).toBe(404);
  });
});
