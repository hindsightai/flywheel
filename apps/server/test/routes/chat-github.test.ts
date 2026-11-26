import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { chatConversations, chatDeliveries, chatEndpoints, chatExternalPrincipals, chatIdentityLinks, chatMessageLinks, taskComments } from "@hindsight-os/db";
import type { ChatEndpoint } from "@hindsight-os/shared";
import { createCompany, hireAgent } from "../support/fixtures";
import { FAKE_GITHUB_WEBHOOK_SECRET } from "../support/fake-github";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  // A suite of its own, for the reason the Slack suite has one: the inbound path holds a transaction across
  // several awaits. Each worker now has its own database too, so no other file can stall on it.
  ctx = await createTestContext({}, { databaseSuffix: "ghchannels" });
});
beforeEach(() => ctx.reset());
afterAll(() => ctx.close());

/** A slug per company, so a test that needs two of them is not refused by the one it already made. */
let nextSlug = 0;
const aCompany = () => createCompany(ctx, { name: `Acme ${++nextSlug}`, slug: `acme-${nextSlug}` }) as Promise<{ id: string }>;
beforeEach(() => {
  nextSlug = 0;
});

/**
 * A company with a GitHub channel installed, the way an operator gets one: start the install, let the browser
 * submit the manifest, let GitHub come back with a code, then let it come back again once the App is on an
 * account. Nothing here reaches GitHub — `ctx.fakeGithub` is the account.
 */
async function aChannel(over: Partial<ReturnType<typeof installBody>> = {}) {
  const company = await aCompany();
  const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Ada" })) as { id: string; name: string };
  const started = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/github/install`, { ...installBody({ agentId: agent.id }), ...over });
  if (started.status !== 200) throw new Error(`install start failed with ${started.status}: ${await started.text()}`);
  const { registrationUrl } = (await started.json()) as { endpointId: string; registrationUrl: string };
  const state = new URL(registrationUrl).pathname.split("/").pop()!;

  const registered = await ctx.app.request(`/api/v1/chat/github/registered?state=${encodeURIComponent(state)}&code=the-manifest-code`);
  if (registered.status !== 302) throw new Error(`registration failed with ${registered.status}`);
  const [draft] = await ctx.db.select().from(chatEndpoints).where(eq(chatEndpoints.companyId, company.id));
  // GitHub's own setup URL, which names the channel because GitHub round-trips nothing to it.
  const installed = await ctx.app.request(`/api/v1/chat/github/installed/${draft!.publicId}?installation_id=99001&setup_action=install`);
  if (installed.status !== 200) throw new Error(`install callback failed with ${installed.status}`);
  const [endpoint] = await ctx.db.select().from(chatEndpoints).where(eq(chatEndpoints.companyId, company.id));
  return { company, agent, endpoint: endpoint!, state, registrationUrl };
}

function installBody(over: { agentId: string; requireAtMention?: boolean; allowUnlinkedPeople?: boolean; allowGroupChats?: boolean }) {
  return {
    agentId: over.agentId,
    appName: "Acme Review",
    requireAtMention: over.requireAtMention ?? false,
    allowUnlinkedPeople: over.allowUnlinkedPeople ?? true,
    allowGroupChats: over.allowGroupChats ?? true,
    allowDirectMessages: false,
  };
}

/** A signed GitHub webhook, the way GitHub makes one: the signature covers the body bytes and nothing else. */
async function githubEvent(publicId: string, payload: unknown, over: { signature?: string; secret?: string; event?: string; delivery?: string } = {}) {
  const rawBody = JSON.stringify(payload);
  const signature = over.signature ?? `sha256=${createHmac("sha256", over.secret ?? FAKE_GITHUB_WEBHOOK_SECRET).update(rawBody).digest("hex")}`;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-hub-signature-256": signature,
    "x-github-event": over.event ?? "pull_request_review_comment",
  };
  if (over.delivery !== "") headers["x-github-delivery"] = over.delivery ?? `d-${Math.random().toString(36).slice(2, 10)}`;
  return ctx.app.request(`/api/v1/chat/github/events/${publicId}`, { method: "POST", headers, body: rawBody });
}

/** A review comment on a pull request, as GitHub sends it. */
const reviewComment = (over: Record<string, unknown> = {}, commentOver: Record<string, unknown> = {}) => ({
  action: "created",
  installation: { id: 99001 },
  repository: { full_name: "Acme/Web", name: "Web", owner: { login: "Acme" } },
  pull_request: { number: 7, title: "Cache the catalogue", html_url: "https://github.com/acme/web/pull/7" },
  comment: { id: 11001, body: "this allocates on every request", path: "src/catalogue.ts", user: { login: "dana", id: 7001, type: "User" }, ...commentOver },
  sender: { login: "dana", id: 7001, type: "User" },
  ...over,
});

describe("installing a GitHub channel", () => {
  it("puts the App's private key and webhook secret in the vault, and neither of them in the row", async () => {
    const { company, endpoint } = await aChannel();
    /**
     * The assertion this slice was asked for, and the same one the Slack suite makes. Not "the API does not
     * return the key" — the whole stored row, serialised, must not contain any credential GitHub handed over. A
     * column added later that quietly carries one fails here.
     */
    const serialised = JSON.stringify(endpoint);
    expect(serialised).not.toContain("BEGIN RSA PRIVATE KEY");
    expect(serialised).not.toContain(FAKE_GITHUB_WEBHOOK_SECRET);
    expect(serialised).not.toContain("the-github-client-secret");
    // There is no bot token for this provider, and the column says so rather than naming something else.
    expect(endpoint.botTokenSecretKey).toBeNull();

    // And the connection the key is bound to carries no value either; `config` is read back by every page.
    const connections = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tool-connections`)).json()) as { items: Array<{ id: string; credentialKeys: string[]; config: unknown }> };
    const body = JSON.stringify(connections);
    expect(body).not.toContain("BEGIN RSA PRIVATE KEY");
    expect(body).not.toContain(FAKE_GITHUB_WEBHOOK_SECRET);
    const connection = connections.items.find((candidate) => candidate.id === endpoint.connectionId);
    expect(connection?.credentialKeys).toEqual([endpoint.appPrivateKeySecretKey]);

    // The vault holds it, bound to that connection, which is the same story every tool's credential has.
    const bindings = await ctx.services.secrets.bindings(company.id, { targetType: "tool_connection", targetId: endpoint.connectionId });
    expect(bindings.map((binding) => binding.key)).toContain(endpoint.appPrivateKeySecretKey);
    // And the listing endpoint, which is the one an operator's browser sees.
    const listed = await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).text();
    expect(listed).not.toContain("BEGIN RSA PRIVATE KEY");
    expect(listed).not.toContain(FAKE_GITHUB_WEBHOOK_SECRET);
  });

  it("hands GitHub a manifest to create the App from, and names this channel's own webhook in it", async () => {
    const { endpoint, state } = await aChannel();
    // A second install, because the first one's state is spent by the time the helper returns.
    const page = await ctx.app.request(`/api/v1/chat/github/register/${state}`);
    expect(page.status).toBe(404);

    const company = await aCompany();
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Grace" })) as { id: string };
    const started = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/github/install`, installBody({ agentId: agent.id }));
    const { registrationUrl } = (await started.json()) as { registrationUrl: string };
    const form = await (await ctx.app.request(new URL(registrationUrl).pathname)).text();
    expect(form).toContain('action="https://github.com/settings/apps/new?state=');
    const [draft] = await ctx.db.select().from(chatEndpoints).where(eq(chatEndpoints.companyId, company.id));
    // The manifest is JSON in a form field, so its quotes are escaped; the webhook URL is this channel's own.
    expect(form).toContain(`/api/v1/chat/github/events/${draft!.publicId}`);
    expect(form).toContain(`/api/v1/chat/github/installed/${draft!.publicId}`);
    // The App asks for code access and review access. It never asks for workflows, so GitHub rejects a push to CI files.
    expect(form).toContain("pull_requests");
    expect(form).toContain("contents&quot;:&quot;write");
    expect(form).not.toContain("workflows");
    expect(endpoint.id).toBeTruthy();
  });

  it("creates the App under an organization when one is named", async () => {
    const company = await aCompany();
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Ada" })) as { id: string };
    const started = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/github/install`, { ...installBody({ agentId: agent.id }), organization: "acme" });
    const { registrationUrl } = (await started.json()) as { registrationUrl: string };
    const form = await (await ctx.app.request(new URL(registrationUrl).pathname)).text();
    expect(form).toContain('action="https://github.com/organizations/acme/settings/apps/new?state=');
  });

  it("does not list the channel while the install is unfinished, and lists it with its agent once it is", async () => {
    const company = await aCompany();
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Ada" })) as { id: string };
    const started = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/github/install`, installBody({ agentId: agent.id }));
    const { registrationUrl } = (await started.json()) as { registrationUrl: string };
    let list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).json()) as { items: ChatEndpoint[] };
    expect(list.items).toHaveLength(0);

    const state = new URL(registrationUrl).pathname.split("/").pop()!;
    // The App exists now, but it is on nobody's account: still a draft, still listed nowhere.
    await ctx.app.request(`/api/v1/chat/github/registered?state=${encodeURIComponent(state)}&code=c1`);
    list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).json()) as { items: ChatEndpoint[] };
    expect(list.items).toHaveLength(0);

    const [draft] = await ctx.db.select().from(chatEndpoints).where(eq(chatEndpoints.companyId, company.id));
    await ctx.app.request(`/api/v1/chat/github/installed/${draft!.publicId}`);
    list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).json()) as { items: ChatEndpoint[] };
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ provider: "github", status: "active", messageCode: "listening", agentName: "Ada", providerAccountLabel: "dana", botExternalId: "acme-review[bot]", repositorySelection: "selected" });
  });

  /**
   * The one-shot rule. The manifest exchange creates an App on somebody's GitHub account and the code is single
   * use, so a replayed callback must not reach GitHub a second time — a second App nobody asked for, that
   * nothing here would own, is the worst outcome this flow has.
   */
  it("spends the registration state before calling GitHub, so a replayed callback creates no second App", async () => {
    const company = await aCompany();
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Ada" })) as { id: string };
    const started = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/github/install`, installBody({ agentId: agent.id }));
    const { registrationUrl } = (await started.json()) as { registrationUrl: string };
    const state = new URL(registrationUrl).pathname.split("/").pop()!;
    expect((await ctx.app.request(`/api/v1/chat/github/registered?state=${encodeURIComponent(state)}&code=c1`)).status).toBe(302);
    expect((await ctx.app.request(`/api/v1/chat/github/registered?state=${encodeURIComponent(state)}&code=c2`)).status).toBe(400);
    expect(ctx.fakeGithub.conversions).toHaveLength(1);
  });

  it("refuses to hand a channel to an agent that does not exist", async () => {
    const company = await aCompany();
    const res = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/github/install`, installBody({ agentId: "00000000-0000-4000-8000-000000000000" }));
    expect(res.status).toBe(404);
  });

  /** An install that has not happened is not a failure; the operator may still be waiting on an owner. */
  it("does not activate the channel when GitHub reports no installation", async () => {
    const company = await aCompany();
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Ada" })) as { id: string };
    const started = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/github/install`, installBody({ agentId: agent.id }));
    const { registrationUrl } = (await started.json()) as { registrationUrl: string };
    const state = new URL(registrationUrl).pathname.split("/").pop()!;
    await ctx.app.request(`/api/v1/chat/github/registered?state=${encodeURIComponent(state)}&code=c1`);
    const [draft] = await ctx.db.select().from(chatEndpoints).where(eq(chatEndpoints.companyId, company.id));
    ctx.fakeGithub.installedOn([]);
    expect((await ctx.app.request(`/api/v1/chat/github/installed/${draft!.publicId}`)).status).toBe(400);
    const [still] = await ctx.db.select().from(chatEndpoints).where(eq(chatEndpoints.id, draft!.id));
    expect(still!.status).toBe("draft");
  });

  it("lists the repositories the installation reaches, read live rather than stored", async () => {
    const { company, endpoint } = await aChannel();
    ctx.fakeGithub.repositoriesAre([
      { fullName: "acme/web", private: true },
      { fullName: "acme/docs", private: false },
    ]);
    const res = await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/repositories`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ selection: "selected", items: [{ fullName: "acme/web", private: true }, { fullName: "acme/docs", private: false }] });
  });
});

describe("the signature on an inbound GitHub request", () => {
  /**
   * The first refusal this task is judged on. The proof that nothing is parsed before the check is that a body
   * which *would* have opened a task does not: no delivery row, no principal, no task.
   */
  it("refuses an unsigned request before reading the payload", async () => {
    const { company, endpoint } = await aChannel();
    // The install links whoever it went onto, so a principal already exists before any event arrives. What this
    // test is about is that the *unsigned request* adds nothing, which is a delta and not a total.
    const before = (await ctx.db.select().from(chatExternalPrincipals)).length;
    const rawBody = JSON.stringify(reviewComment());
    const res = await ctx.app.request(`/api/v1/chat/github/events/${endpoint.publicId}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-github-event": "pull_request_review_comment", "x-github-delivery": "d-unsigned" },
      body: rawBody,
    });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
    expect(await ctx.db.select().from(chatExternalPrincipals)).toHaveLength(before);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: unknown[] };
    expect(tasks.items).toHaveLength(0);
  });

  it("refuses a request signed with the wrong secret", async () => {
    const { company, endpoint } = await aChannel();
    const res = await githubEvent(endpoint.publicId, reviewComment(), { secret: "the-secret-an-attacker-guessed" });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: unknown[] };
    expect(tasks.items).toHaveLength(0);
  });

  /** Every refusal answers identically. Which endpoints exist, and why one said no, is not ours to leak. */
  it("answers an unsigned, a wrongly signed and an unknown address with the same body", async () => {
    const { endpoint } = await aChannel();
    const rawBody = JSON.stringify(reviewComment());
    const unsigned = await ctx.app.request(`/api/v1/chat/github/events/${endpoint.publicId}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-github-event": "pull_request_review_comment" },
      body: rawBody,
    });
    const forged = await githubEvent(endpoint.publicId, reviewComment(), { secret: "wrong" });
    const unknown = await githubEvent("0".repeat(26), reviewComment());
    expect([unsigned.status, forged.status, unknown.status]).toEqual([401, 401, 401]);
    // Everything but the request id, which is this instance's own correlation handle and says nothing about why.
    const said = async (res: Response) => {
      const { error } = (await res.json()) as { error: Record<string, unknown> };
      const { requestId: _requestId, ...rest } = error;
      return JSON.stringify(rest);
    };
    const bodies = [await said(unsigned), await said(forged), await said(unknown)];
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[0]).not.toContain("unknown");
    expect(bodies[0]).not.toContain("signature");
    expect(bodies[0]).not.toContain("secret");
  });

  it("refuses a valid signature over a body that was changed afterwards", async () => {
    const { endpoint } = await aChannel();
    const signed = reviewComment();
    const signature = `sha256=${createHmac("sha256", FAKE_GITHUB_WEBHOOK_SECRET).update(JSON.stringify(signed)).digest("hex")}`;
    const tampered = { ...signed, comment: { ...signed.comment, body: "delete the production database" } };
    const res = await githubEvent(endpoint.publicId, tampered, { signature });
    expect(res.status).toBe(401);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });

  it("refuses a signature of the wrong length without comparing it", async () => {
    const { endpoint } = await aChannel();
    expect((await githubEvent(endpoint.publicId, reviewComment(), { signature: "sha256=00" })).status).toBe(401);
    expect((await githubEvent(endpoint.publicId, reviewComment(), { signature: "" })).status).toBe(401);
  });
});

describe("who may make these agents work, through GitHub", () => {
  /**
   * The second refusal. `allowUnlinkedPeople` off is the whole security posture: somebody with a GitHub login
   * may leave a review comment, and that is all. The principal is kept — an operator needs to see who knocked.
   */
  it("refuses an unlinked login when allowUnlinkedPeople is off", async () => {
    const { company, endpoint } = await aChannel({ allowUnlinkedPeople: false });
    const res = await githubEvent(endpoint.publicId, reviewComment({ sender: { login: "stranger", id: 8001, type: "User" } }, { user: { login: "stranger", id: 8001, type: "User" } }));
    // 200, because a channel whose rules are working must not look to GitHub like a channel that is broken.
    expect(res.status).toBe(200);
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "filtered", outcomeCode: "unlinked_person_refused" });
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: unknown[] };
    expect(tasks.items).toHaveLength(0);
    // Knocking is recorded, so the operator can link the person they recognise.
    const principals = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/principals`)).json()) as { items: Array<{ handle: string | null }> };
    expect(principals.items.map((principal) => principal.handle)).toContain("stranger");
  });

  /**
   * GitHub's equivalent of Slack's auto-link, and it works in exactly one case: an App installed on somebody's
   * own account. Then the account *is* the installer, and that answer came back over an App-authenticated call.
   */
  it("links whoever installed it when the App went onto their own account", async () => {
    const { company, endpoint } = await aChannel({ allowUnlinkedPeople: false });
    const [link] = await ctx.db.select().from(chatIdentityLinks).where(eq(chatIdentityLinks.endpointId, endpoint.id));
    expect(link).toMatchObject({ status: "linked", userId: ctx.operator.id });

    // And the channel answers them without anybody calling an API by hand: `dana` is who the fake installed as.
    await githubEvent(endpoint.publicId, reviewComment());
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: Array<{ createdBy: { kind: string; id: string } | null }> };
    expect(tasks.items).toHaveLength(1);
    expect(tasks.items[0]?.createdBy).toMatchObject({ kind: "user", id: ctx.operator.id });
  });

  /**
   * And on an organization GitHub names the organization and no human at all, so nobody is linked. The one
   * payload that does name the installer is the `installation` webhook's sender, which is a claim arriving at an
   * unauthenticated door — this product does not turn one of those into an identity.
   */
  it("links nobody when the App went onto an organization, and the door stays closed", async () => {
    const company = await aCompany();
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Ada" })) as { id: string };
    const started = await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/github/install`, { ...installBody({ agentId: agent.id }), allowUnlinkedPeople: false });
    const { registrationUrl } = (await started.json()) as { registrationUrl: string };
    const state = new URL(registrationUrl).pathname.split("/").pop()!;
    await ctx.app.request(`/api/v1/chat/github/registered?state=${encodeURIComponent(state)}&code=c1`);
    const [draft] = await ctx.db.select().from(chatEndpoints).where(eq(chatEndpoints.companyId, company.id));
    ctx.fakeGithub.installedOn([ctx.fakeGithub.organizationInstall()]);
    await ctx.app.request(`/api/v1/chat/github/installed/${draft!.publicId}`);

    expect(await ctx.db.select().from(chatIdentityLinks).where(eq(chatIdentityLinks.endpointId, draft!.id))).toHaveLength(0);
    await githubEvent(draft!.publicId, reviewComment({ installation: { id: 99002 } }));
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "filtered", outcomeCode: "unlinked_person_refused" });
  });

  /** And once an operator links them, the same comment gets through — and arrives as that user. */
  it("lets a linked login through, as the user they are linked to", async () => {
    const { company, endpoint } = await aChannel({ allowUnlinkedPeople: false });
    await githubEvent(endpoint.publicId, reviewComment({ sender: { login: "grace", id: 8002, type: "User" } }, { id: 11009, user: { login: "grace", id: 8002, type: "User" } }));
    const principals = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/principals`)).json()) as { items: Array<{ id: string; handle: string | null }> };
    const grace = principals.items.find((principal) => principal.handle === "grace")!;
    expect((await ctx.request("POST", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}/identity-links`, { principalId: grace.id, userId: ctx.operator.id })).status).toBe(204);

    await githubEvent(endpoint.publicId, reviewComment({ sender: { login: "grace", id: 8002, type: "User" } }, { id: 11010, user: { login: "grace", id: 8002, type: "User" } }));
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: Array<{ createdBy: { kind: string; id: string } | null }> };
    expect(tasks.items).toHaveLength(1);
    expect(tasks.items[0]?.createdBy).toMatchObject({ kind: "user", id: ctx.operator.id });
  });

  /**
   * The third refusal. `requireAtMention` is what keeps an agent out of a review conversation between two people
   * who were not talking to it, and it matches the App's own login — a name GitHub owns, so nobody can take it.
   */
  it("ignores a review comment that does not name the bot when requireAtMention is on", async () => {
    const { company, endpoint } = await aChannel({ requireAtMention: true });
    expect((await githubEvent(endpoint.publicId, reviewComment())).status).toBe(200);
    const [ignored] = await ctx.db.select().from(chatDeliveries);
    expect(ignored).toMatchObject({ state: "filtered", outcomeCode: "at_mention_required" });
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);

    // Named, it gets through — by the bare slug and by the bot login alike.
    expect((await githubEvent(endpoint.publicId, reviewComment({}, { id: 11002, body: "@acme-review is this allocation needed?" }))).status).toBe(200);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(1);
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: unknown[] };
    expect(tasks.items).toHaveLength(1);
  });

  /** A near miss is a miss: `@acme-review-two` is a different bot and must not satisfy the rule. */
  it("does not let a longer login satisfy the mention rule", async () => {
    const { endpoint } = await aChannel({ requireAtMention: true });
    await githubEvent(endpoint.publicId, reviewComment({}, { body: "@acme-review-two take a look" }));
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ outcomeCode: "at_mention_required" });
  });

  it("reads nothing while the channel is paused", async () => {
    const { company, endpoint } = await aChannel();
    await ctx.request("PATCH", `/api/v1/companies/${company.id}/chat/endpoints/${endpoint.id}`, { status: "paused" });
    await githubEvent(endpoint.publicId, reviewComment());
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "filtered", outcomeCode: "endpoint_not_active" });
  });

  it("does not answer a bot, including itself", async () => {
    const { endpoint } = await aChannel();
    await githubEvent(endpoint.publicId, reviewComment({ sender: { login: "acme-review[bot]", id: 9, type: "Bot" } }, { user: { login: "acme-review[bot]", id: 9, type: "Bot" } }));
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "filtered", outcomeCode: "author_is_a_bot" });
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(0);
  });

  /**
   * Somebody else's installation of the same App. A GitHub App has one webhook URL for every account it is on,
   * so this arrives here legitimately signed — and it is still not this channel's work.
   */
  it("refuses an event from a different installation of the same App", async () => {
    const { company, endpoint } = await aChannel();
    await githubEvent(endpoint.publicId, reviewComment({ installation: { id: 123456 }, repository: { full_name: "someone/else", name: "else", owner: { login: "someone" } } }));
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ state: "filtered", outcomeCode: "foreign_installation" });
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: unknown[] };
    expect(tasks.items).toHaveLength(0);
  });

  it("refuses a review comment when the channel does not take group conversations", async () => {
    const { endpoint } = await aChannel({ allowGroupChats: false });
    await githubEvent(endpoint.publicId, reviewComment());
    const [delivery] = await ctx.db.select().from(chatDeliveries);
    expect(delivery).toMatchObject({ outcomeCode: "group_chats_refused" });
  });

  /**
   * An unlinked person who *is* allowed in is still not an operator. The comment they write has no author at
   * all, which is the only honest answer and the one thing nothing downstream can mistake for the operator.
   */
  it("writes an allowed stranger's words with no author", async () => {
    const { company, endpoint } = await aChannel({ allowUnlinkedPeople: true });
    const stranger = { login: "stranger", id: 8003, type: "User" };
    await githubEvent(endpoint.publicId, reviewComment({ sender: stranger }, { user: stranger }));
    await githubEvent(endpoint.publicId, reviewComment({ sender: stranger }, { id: 11003, in_reply_to_id: 11001, body: "and here too", user: stranger }));

    const [conversation] = await ctx.db.select().from(chatConversations);
    const comments = await ctx.db.select().from(taskComments).where(eq(taskComments.taskId, conversation!.taskId));
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({ authorKind: null, authorId: null, body: "and here too" });
    expect(company.id).toBeTruthy();
  });
});

describe("a review comment becoming work, and work becoming a review comment", () => {
  it("turns a pull request into a task assigned to the channel's agent", async () => {
    const { company, endpoint, agent } = await aChannel();
    expect((await githubEvent(endpoint.publicId, reviewComment())).status).toBe(200);

    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: Array<{ id: string; title: string; description: string; assignee: { kind: string; id: string } | null }> };
    expect(tasks.items).toHaveLength(1);
    expect(tasks.items[0]).toMatchObject({ title: "this allocates on every request", assignee: { kind: "agent", id: agent.id } });
    // The pull request it came from is in the task, so the agent has somewhere to go and read it.
    expect(tasks.items[0]?.description).toContain("https://github.com/acme/web/pull/7");
    const [conversation] = await ctx.db.select().from(chatConversations);
    // Keyed by the repository lower-cased, because GitHub's casing is not stable between payloads.
    expect(conversation).toMatchObject({ taskId: tasks.items[0]!.id, externalConversationId: "acme/web", externalThreadId: "7", externalLabel: "dana", isDirectMessage: false });
    const [link] = await ctx.db.select().from(chatMessageLinks);
    expect(link).toMatchObject({ direction: "inbound", providerMessageId: "11001" });
  });

  it("turns a second review comment on the same pull request into a comment on the same task", async () => {
    const { company, endpoint } = await aChannel();
    await githubEvent(endpoint.publicId, reviewComment());
    await githubEvent(endpoint.publicId, reviewComment({ repository: { full_name: "acme/web", name: "web", owner: { login: "acme" } } }, { id: 11004, body: "same here", in_reply_to_id: 11001 }));

    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: Array<{ id: string }> };
    expect(tasks.items).toHaveLength(1);
    const thread = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${tasks.items[0]!.id}/thread`)).json()) as { items: Array<{ type: string; comment?: { body: string } }> };
    expect(thread.items.filter((entry) => entry.type === "comment").map((entry) => entry.comment?.body)).toEqual(["same here"]);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(1);
  });

  it("opens a second task for a different pull request in the same repository", async () => {
    const { company, endpoint } = await aChannel();
    await githubEvent(endpoint.publicId, reviewComment());
    await githubEvent(endpoint.publicId, reviewComment({ pull_request: { number: 8, title: "Another", html_url: "https://github.com/acme/web/pull/8" } }, { id: 11005 }));
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: unknown[] };
    expect(tasks.items).toHaveLength(2);
    expect(await ctx.db.select().from(chatConversations)).toHaveLength(2);
  });

  /** GitHub retries an event it got no answer for, and an operator can redeliver one by hand. */
  it("ignores a replayed delivery", async () => {
    const { company, endpoint } = await aChannel();
    const payload = reviewComment();
    expect((await githubEvent(endpoint.publicId, payload, { delivery: "d-same" })).status).toBe(200);
    expect((await githubEvent(endpoint.publicId, payload, { delivery: "d-same" })).status).toBe(200);
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: unknown[] };
    expect(tasks.items).toHaveLength(1);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(1);
  });

  /** And with no delivery id at all, the bytes are the key, so the same bytes twice are still one event. */
  it("falls back to the body when GitHub sends no delivery id", async () => {
    const { endpoint } = await aChannel();
    const payload = reviewComment();
    await githubEvent(endpoint.publicId, payload, { delivery: "" });
    await githubEvent(endpoint.publicId, payload, { delivery: "" });
    const deliveries = await ctx.db.select().from(chatDeliveries);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]?.providerEventId.startsWith("sha256:")).toBe(true);
  });

  /** GitHub delivers its own lifecycle events whether or not the App asked for them. */
  it("acknowledges an event it has no use for without recording a delivery", async () => {
    const { endpoint } = await aChannel();
    expect((await githubEvent(endpoint.publicId, { zen: "Keep it logically awesome." }, { event: "ping" })).status).toBe(200);
    expect((await githubEvent(endpoint.publicId, { action: "created", installation: { id: 99001 }, sender: { login: "dana", id: 7001, type: "User" } }, { event: "installation" })).status).toBe(200);
    expect((await githubEvent(endpoint.publicId, reviewComment({ action: "deleted" }))).status).toBe(200);
    expect(await ctx.db.select().from(chatDeliveries)).toHaveLength(0);
  });

  it("sends an agent's comment back as a review comment, and records the pair", async () => {
    const { company, endpoint } = await aChannel();
    await githubEvent(endpoint.publicId, reviewComment());
    const [conversation] = await ctx.db.select().from(chatConversations);
    const comment = (await (await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "It is reused; the allocation is on the cold path." })).json()) as { id: string };

    // The comment write awaits the publish, so by the time it has answered the reply is already on the PR.
    expect(ctx.fakeGithub.replies).toHaveLength(1);
    expect(ctx.fakeGithub.replies[0]).toMatchObject({
      owner: "acme",
      repo: "web",
      pullNumber: 7,
      // Replied into the thread of the review comment that arrived, which is why the inbound link is recorded.
      commentId: "11001",
      body: "It is reused; the allocation is on the cold path.",
      installationId: "99001",
    });
    const links = await ctx.db.select().from(chatMessageLinks).where(eq(chatMessageLinks.direction, "outbound"));
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ commentId: comment.id, conversationId: conversation!.id, providerMessageId: "500000" });
    expect(endpoint.id).toBeTruthy();
  });

  /** The echo test: what came in from GitHub must not be written straight back to GitHub. */
  it("does not post an arriving review comment back to the pull request", async () => {
    const { endpoint } = await aChannel();
    await githubEvent(endpoint.publicId, reviewComment());
    await githubEvent(endpoint.publicId, reviewComment({}, { id: 11006, body: "still here", in_reply_to_id: 11001 }));
    expect(ctx.fakeGithub.replies).toHaveLength(0);
  });

  it("marks the channel for attention when GitHub rejects the key, and says so as a code", async () => {
    const { company, endpoint } = await aChannel();
    await githubEvent(endpoint.publicId, reviewComment());
    const [conversation] = await ctx.db.select().from(chatConversations);
    ctx.fakeGithub.failReplies(401);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "anyone there?" });
    const list = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/chat/endpoints`)).json()) as { items: ChatEndpoint[] };
    expect(list.items[0]).toMatchObject({ status: "attention", messageCode: "token_rejected", messageParams: { provider: "github" } });
    expect(endpoint.id).toBeTruthy();
  });

  /** A refused credential on one channel is not a refused credential on every channel. */
  it("marks only the channel whose credential was refused", async () => {
    const { company, endpoint } = await aChannel();
    // A second App on a second account: one bot identity backs one live channel, which the database enforces.
    ctx.fakeGithub.registerAs({ appId: "4243", slug: "acme-review-two" });
    ctx.fakeGithub.installedOn([{ ...ctx.fakeGithub.personalInstall(), installationId: "99003", accountLogin: "grace", accountExternalId: "7002", installerLogin: "grace", installerExternalId: "7002" }]);
    const other = await aChannel();
    await githubEvent(endpoint.publicId, reviewComment());
    const [conversation] = await ctx.db.select().from(chatConversations);
    ctx.fakeGithub.failReplies(401);
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${conversation!.taskId}/comments`, { body: "anyone there?" });
    const [untouched] = await ctx.db.select().from(chatEndpoints).where(eq(chatEndpoints.id, other.endpoint.id));
    expect(untouched!.status).toBe("active");
  });
});
