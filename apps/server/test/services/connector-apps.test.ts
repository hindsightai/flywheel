import { eq } from "drizzle-orm";
import { connectorAppSnapshots, connectorAppSyncs, newId, users } from "@hindsight-os/db";
import type { Logger } from "../../src/log";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { createConnectorAppsService, type ConnectorAppsService } from "../../src/services/connector-apps";
import { createConnectorsService } from "../../src/services/connectors";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
beforeEach(() => ctx.reset());

const log: Logger = { debug() {}, info() {}, warn() {}, error() {} };

/** The one tool a sweep needs. A Composio account that does not advertise it cannot be swept, and says so. */
const COMPOSIO_TOOLS = [{ name: "COMPOSIO_MANAGE_CONNECTIONS" }, { name: "COMPOSIO_SEARCH_TOOLS" }];

/**
 * A company with a connected Composio account, and an apps service that sweeps the toolkits this test names
 * rather than all 1,521 in the catalogue. The short list is the only thing the override is for: the production
 * list is the catalogue's own and a test that swept it would be forty-eight fake round trips to prove nothing.
 */
async function withComposio(toolkits: string[], tools: Array<{ name: string }> = COMPOSIO_TOOLS): Promise<{ companyId: string; apps: ConnectorAppsService }> {
  const company = await createCompany(ctx, { name: "Sweep Co", slug: "sweep-co" });
  ctx.fakeMcp.serveAll(tools);
  await ctx.services.aggregators.connect(company.id, "composio", { apiKey: "ck_example" });
  const apps = createConnectorAppsService({ db: ctx.db, log, toolConnections: ctx.services.toolConnections, secrets: ctx.services.secrets, composioToolkits: toolkits });
  return { companyId: company.id, apps };
}

/** What Composio answers a `list` batch with: one entry per toolkit it recognised, in the live gateway's casing. */
const answers = (results: Record<string, unknown>): void => ctx.fakeMcp.answer("COMPOSIO_MANAGE_CONNECTIONS", { results });

const live = (accountId: string) => ({ status: "active", accounts: [{ id: accountId, alias: "Acme", status: "active", is_default: true }] });
const empty = () => ({ status: "inactive", accounts: [] });

const snapshots = (companyId: string) => ctx.db.select().from(connectorAppSnapshots).where(eq(connectorAppSnapshots.companyId, companyId)).orderBy(connectorAppSnapshots.toolkit);

/** The browse page's own read, so these assertions are about what a card shows and not about a private helper. */
const browse = async (companyId: string, apps: ConnectorAppsService) => {
  const connectors = createConnectorsService({ db: ctx.db, apps });
  return (await connectors.list(companyId, ctx.operator.id, { q: "", limit: 200 })).items;
};
const card = async (companyId: string, apps: ConnectorAppsService, identity: string) => (await browse(companyId, apps)).find((item) => item.identity === identity);

describe("which services an aggregator account has already authorized", () => {
  /**
   * The bug this whole thing exists for.
   *
   * GitHub was genuinely authorized in the operator's Composio account — the per-service status endpoint said so
   * — and its card showed nothing, because a card decided "Connected" by matching a tool connection's *name*
   * against the catalogue identity and no row is ever named `github`. Only Composio and Arcade themselves could
   * ever match. The card now reads what the sweep recorded.
   */
  it("shows a service as connected on its card once the sweep has seen it", async () => {
    const { companyId, apps } = await withComposio(["github", "slack"]);
    answers({ github: live("ca_1"), slack: empty() });

    await apps.sync(companyId, "composio", ctx.operator.id);
    await apps.settle();

    expect(await card(companyId, apps, "github")).toMatchObject({ connected: true });
    expect(await card(companyId, apps, "slack")).toMatchObject({ connected: false });
  });

  it("returns separate observed accounts of one toolkit only to their operator", async () => {
    const { companyId, apps } = await withComposio(["github"]);
    const accounts = ["main", "custom"].map((id) => ({ id, alias: null, isDefault: id === "main", status: "ACTIVE" }));
    await apps.record(companyId, "composio", ctx.operator.id, "github", "connected", accounts);
    expect(await apps.accounts(companyId, ctx.operator.id)).toEqual(accounts.map(account => expect.objectContaining({
      identity: "github", name: "GitHub", provider: "composio", account,
    })));
    expect(await apps.accounts(companyId, newId())).toEqual([]);
  });

  /**
   * Connected first is the whole point of the ranking: an operator's own services should not be on page nine.
   * Composio itself also sorts first — it *is* a connected service, as the tool connection the company holds —
   * so what this asserts is that the connected ones are a block at the front, not which of them wins the tie.
   */
  it("ranks every connected service ahead of the rest of the catalogue", async () => {
    const { companyId, apps } = await withComposio(["github"]);
    answers({ github: live("ca_1") });
    await apps.sync(companyId, "composio", ctx.operator.id);
    await apps.settle();

    const items = await browse(companyId, apps);
    const connectedIdentities = items.filter((item) => item.connected).map((item) => item.identity);
    expect(connectedIdentities).toContain("github");
    expect(items.slice(0, connectedIdentities.length).every((item) => item.connected)).toBe(true);
  });

  /**
   * The distinction the sweep has to get right, and the one that would silently break everything else.
   *
   * Composio answers a 32-toolkit batch with the toolkits it recognised. A toolkit it said nothing about got no
   * answer, and recording "not connected" for it would be inventing an observation — on the next sweep that
   * missed, a live service would go quiet on the card.
   */
  it("counts a toolkit the answer never mentions as failed rather than recording it as not connected", async () => {
    const { companyId, apps } = await withComposio(["github", "notion"]);
    answers({ github: empty() });

    await apps.sync(companyId, "composio", ctx.operator.id);
    await apps.settle();

    expect((await snapshots(companyId)).map((row) => row.toolkit)).toEqual(["github"]);
    const state = await apps.state(companyId, "composio", ctx.operator.id);
    expect(state).toMatchObject({ status: "error", checked: 2, total: 2, failed: 1 });
  });

  /**
   * The precision in "did the answer mention this toolkit", which is a one-character bug waiting to happen.
   *
   * Composio's catalogue contains both `slack` and `slackbot`. A substring test would read an answer about
   * `slackbot` as an answer about `slack` — so a batch where Composio returned only `slackbot` would record
   * "not connected" against a live Slack account, and the card would go quiet on a service that works. The
   * check looks for the *quoted* name, which JSON gives to both keys and values and gives to neither neighbour.
   */
  it("does not read an answer about slackbot as an answer about slack", async () => {
    const { companyId, apps } = await withComposio(["slack", "slackbot"]);
    answers({ slackbot: empty() });

    await apps.sync(companyId, "composio", ctx.operator.id);
    await apps.settle();

    // Only slackbot was answered about. Slack got no answer, so it is a failed check and not a row.
    expect((await snapshots(companyId)).map((row) => row.toolkit)).toEqual(["slackbot"]);
    expect(await apps.state(companyId, "composio", ctx.operator.id)).toMatchObject({ failed: 1 });
  });

  /**
   * A failed check is not a disconnection, and this is the assertion that says so.
   *
   * "We could not reach Composio" and "Composio says you are not connected" are different sentences. Showing the
   * second for the first is how a product tells an operator to re-authorize something that was never broken, so
   * the observation is kept and stamped.
   */
  it("keeps a connected observation when a later sweep cannot reach the aggregator", async () => {
    const { companyId, apps } = await withComposio(["github"]);
    answers({ github: live("ca_1") });
    await apps.sync(companyId, "composio", ctx.operator.id);
    await apps.settle();
    expect(await card(companyId, apps, "github")).toMatchObject({ connected: true });

    ctx.fakeMcp.fail("COMPOSIO_MANAGE_CONNECTIONS", new Error("gateway is down"));
    await apps.sync(companyId, "composio", ctx.operator.id, true);
    await apps.settle();

    const [row] = await snapshots(companyId);
    expect(row).toMatchObject({ toolkit: "github", status: "connected" });
    expect(row?.errorAt).not.toBeNull();
    expect(await apps.state(companyId, "composio", ctx.operator.id)).toMatchObject({ status: "error" });
    // Still connected, because it is: the sweep failed, the authorization did not.
    expect(await card(companyId, apps, "github")).toMatchObject({ connected: true });
  });

  /** A service the aggregator says it has dropped does go quiet, because that is an answer and not a failure. */
  it("stops showing a service the aggregator says it no longer holds", async () => {
    const { companyId, apps } = await withComposio(["github"]);
    answers({ github: live("ca_1") });
    await apps.sync(companyId, "composio", ctx.operator.id);
    await apps.settle();

    answers({ github: empty() });
    await apps.sync(companyId, "composio", ctx.operator.id, true);
    await apps.settle();

    expect(await card(companyId, apps, "github")).toMatchObject({ connected: false });
  });

  /**
   * Opening the page must not re-ask Composio about fifteen hundred services. A sweep that finished inside the
   * TTL is a no-op; "Check again" is what `force` means.
   */
  it("does not sweep again inside the freshness window unless the operator forces it", async () => {
    const { companyId, apps } = await withComposio(["github"]);
    answers({ github: live("ca_1") });
    await apps.sync(companyId, "composio", ctx.operator.id);
    await apps.settle();
    const after = ctx.fakeMcp.calls.length;

    await apps.sync(companyId, "composio", ctx.operator.id);
    await apps.settle();
    expect(ctx.fakeMcp.calls.length).toBe(after);

    await apps.sync(companyId, "composio", ctx.operator.id, true);
    await apps.settle();
    expect(ctx.fakeMcp.calls.length).toBeGreaterThan(after);
  });

  /** Two operators pressing the button at once produce one sweep: the second request's lease update matches nothing. */
  it("runs one sweep when two requests arrive together", async () => {
    const { companyId, apps } = await withComposio(["github"]);
    answers({ github: live("ca_1") });

    await Promise.all([apps.sync(companyId, "composio", ctx.operator.id), apps.sync(companyId, "composio", ctx.operator.id)]);
    await apps.settle();

    const leases = await ctx.db.select().from(connectorAppSyncs).where(eq(connectorAppSyncs.companyId, companyId));
    expect(leases).toHaveLength(1);
    expect(ctx.fakeMcp.calls.filter((call) => call.name === "COMPOSIO_MANAGE_CONNECTIONS")).toHaveLength(1);
  });

  /**
   * One authorization updates its own card immediately. Without this an operator connects Slack, watches the
   * dialog say connected, closes it, and finds a card that says nothing until the next sweep.
   */
  it("records what a single-service check saw, without a sweep", async () => {
    const { companyId, apps } = await withComposio(["slack"]);
    const connectors = createConnectorsService({ db: ctx.db, apps });
    answers({ slack: live("ca_9") });

    const before = (await connectors.list(companyId, ctx.operator.id, { q: "slack" })).items.find((item) => item.identity === "slack");
    expect(before).toMatchObject({ connected: false });

    await ctx.services.connectorConnect.status(companyId, ctx.operator.id, "slack", "composio");

    const after = (await connectors.list(companyId, ctx.operator.id, { q: "slack" })).items.find((item) => item.identity === "slack");
    expect(after).toMatchObject({ connected: true });
    for (const source of ["builtin", "composio", "arcade"] as const) {
      const scoped = await connectors.list(companyId, ctx.operator.id, { q: "slack", source });
      expect(scoped.items.find((row) => row.identity === "slack")).toMatchObject({ connected: source === "composio" });
    }
  });

  /**
   * A snapshot is an observation made by one person's credential, and it stays theirs.
   *
   * Open source has one person, so the scope matters only when an IDENTITY slot adds a second person. Then one
   * person's authorizations must not appear on every card. `docs/.../2026-10-21-who-may-do-what.md` is the list of why that matters.
   */
  it("does not show one operator's authorizations to another", async () => {
    const { companyId, apps } = await withComposio(["github"]);
    const connection = (await ctx.services.toolConnections.listConnections(companyId)).find((row) => row.applicationKey === "composio")!;
    const someoneElse = await ctx.db.insert(users).values({ id: newId(), slug: "colleague", displayName: "Colleague", email: "colleague@example.com", avatarSeed: "colleague" }).returning();

    await ctx.db.insert(connectorAppSnapshots).values({
      id: newId(), companyId, connectionId: connection.id, userId: someoneElse[0]!.id, credentialKey: "theirs", toolkit: "github", status: "connected", accounts: [], checkedAt: new Date(),
    });

    expect(await card(companyId, apps, "github")).toMatchObject({ connected: false });
    expect(await apps.connectedToolkits(companyId, someoneElse[0]!.id)).toEqual(new Set(["github"]));
  });

  /** An account that cannot be swept says which problem it is, so the page sends the operator to the right fix. */
  it("reports why a sweep cannot run, as a code and not a sentence", async () => {
    const company = await createCompany(ctx, { name: "Nothing Connected", slug: "nothing-connected" });
    const apps = createConnectorAppsService({ db: ctx.db, log, toolConnections: ctx.services.toolConnections, secrets: ctx.services.secrets, composioToolkits: ["github"] });
    expect(await apps.state(company.id, "composio", ctx.operator.id)).toMatchObject({ availability: "not_configured", messageCode: "no_account", status: "never" });

    const without = await withComposio(["github"], [{ name: "COMPOSIO_SEARCH_TOOLS" }]);
    expect(await without.apps.state(without.companyId, "composio", ctx.operator.id)).toMatchObject({ availability: "unsupported", messageCode: "no_management_tool" });
  });

  /**
   * Arcade's account list is on its REST admin API with a *project* key, which an OAuth sign-in never issues.
   * The honest answer is to say so. The alternative — sweeping by calling each toolkit's `ManageAuthorization` —
   * would start a hundred real sign-ins to find out whether any had already happened.
   */
  it("says Arcade needs its own project key rather than sweeping it", async () => {
    const company = await createCompany(ctx, { name: "Arcade Co", slug: "arcade-co" });
    ctx.fakeMcp.serveAll([{ name: "Slack_ManageAuthorization" }]);
    await ctx.services.aggregators.connect(company.id, "arcade", { apiKey: "arc_example", url: "https://api.arcade.dev/mcp/mine", userId: "chris@example.com" });
    const apps = createConnectorAppsService({ db: ctx.db, log, toolConnections: ctx.services.toolConnections, secrets: ctx.services.secrets });

    const before = ctx.fakeMcp.calls.length;
    const state = await apps.sync(company.id, "arcade", ctx.operator.id, true);
    await apps.settle();

    expect(state).toMatchObject({ availability: "setup_required", messageCode: "arcade_needs_project_key" });
    expect(ctx.fakeMcp.calls.length).toBe(before);
  });
});
