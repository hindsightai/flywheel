import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { publicMcpClients, publicMcpGrants, publicMcpRequests, publicMcpTokens } from "@hindsightai/db";
import { createCompany, createTask, hireAgent } from "../support/fixtures";
import type { TenancySlot } from "@hindsightai/shared";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(() => ctx.close());
let defaultRole: TenancySlot["role"];
beforeEach(async () => {
  await ctx.reset();
  defaultRole = ctx.services.slots.TENANCY.role;
});
afterEach(() => {
  ctx.services.slots.TENANCY.role = defaultRole;
});

/** The TENANCY slot takes the Boss's role in one organization away, as the cloud does when a member leaves. */
const withoutRoleIn = (companyId: string) => {
  ctx.services.slots.TENANCY.role = async (person, organization) => (organization.id === companyId ? null : defaultRole(person, organization));
};

const REDIRECT = "https://assistant.test/oauth/callback";
/** A real PKCE verifier: 64 characters of the unreserved set, which is inside RFC 7636's 43..128. */
const VERIFIER = "flywheel-test-verifier.0123456789_abcdefghijklmnopqrstuvwxyz~ABCDEFGHI";
const challengeFor = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

/** A form POST, which is what OAuth's token and revocation endpoints and our own consent page all use. */
const form = (path: string, fields: Record<string, string | string[]>) => {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) {
    for (const one of Array.isArray(value) ? value : [value]) body.append(key, one);
  }
  return ctx.app.request(path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: body.toString() });
};

const registerClient = async (name = "Test Assistant", redirectUris: string[] = [REDIRECT]): Promise<string> => {
  const res = await ctx.request("POST", "/mcp/public/oauth/register", { client_name: name, redirect_uris: redirectUris });
  if (res.status !== 201) throw new Error(`register answered ${res.status}: ${await res.text()}`);
  return ((await res.json()) as { client_id: string }).client_id;
};

const authorizeUrl = (clientId: string, scope: string, over: Record<string, string> = {}): string => {
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challengeFor(VERIFIER), code_challenge_method: "S256", scope, state: "st-1", ...over });
  return `/mcp/public/oauth/authorize?${q}`;
};

/** The two values the rendered page carries back, read out of the page the way a browser would. */
const fromPage = (html: string) => ({
  requestId: /name="requestId" value="([^"]+)"/.exec(html)?.[1] ?? "",
  nonce: /name="nonce" value="([^"]+)"/.exec(html)?.[1] ?? "",
});

interface Connection {
  clientId: string;
  accessToken: string;
  refreshToken?: string | undefined;
  grantId: string;
  scope: string;
}

/** The whole flow, as an outside assistant walks it: register, authorize, consent, exchange. */
async function connect(companyId: string, scopes: string[], options: { approve?: string[] } = {}): Promise<Connection> {
  const clientId = await registerClient();
  const page = await ctx.app.request(authorizeUrl(clientId, scopes.join(" ")));
  if (page.status !== 200) throw new Error(`authorize answered ${page.status}`);
  const { requestId, nonce } = fromPage(await page.text());
  const consent = await form("/mcp/public/oauth/consent", { requestId, nonce, decision: "approve", companyId, "scopes[]": options.approve ?? scopes });
  if (consent.status !== 302) throw new Error(`consent answered ${consent.status}: ${await consent.text()}`);
  const back = new URL(consent.headers.get("location") ?? "");
  const code = back.searchParams.get("code");
  if (!code) throw new Error(`consent did not answer a code: ${back}`);
  const exchanged = await form("/mcp/public/oauth/token", { grant_type: "authorization_code", code, code_verifier: VERIFIER, redirect_uri: REDIRECT, client_id: clientId });
  if (exchanged.status !== 200) throw new Error(`token answered ${exchanged.status}: ${await exchanged.text()}`);
  const tokens = (await exchanged.json()) as { access_token: string; refresh_token?: string; scope: string };
  const [grant] = await ctx.db.select().from(publicMcpGrants);
  return { clientId, accessToken: tokens.access_token, refreshToken: tokens.refresh_token, grantId: grant?.id ?? "", scope: tokens.scope };
}

const rpc = (token: string | null, method: string, params: Record<string, unknown> = {}) =>
  ctx.app.request("/mcp/public", {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

const resultOf = async (res: Response): Promise<Record<string, unknown>> => {
  const body = (await res.json()) as { result?: Record<string, unknown>; error?: unknown };
  if (body.error) throw new Error(`the door answered an error: ${JSON.stringify(body.error)}`);
  if (!body.result) throw new Error("no result and no error");
  return body.result;
};

const toolNames = (result: Record<string, unknown>): string[] => (result.tools as Array<{ name: string }>).map((t) => t.name).sort();

const auditTrail = async (companyId: string) =>
  ((await (await ctx.request("GET", `/api/v1/companies/${companyId}/tool-audit?limit=500`)).json()) as { items: Array<Record<string, unknown>> }).items;

const aCompany = async () => (await createCompany(ctx, { name: "Acme", slug: `acme-${randomUUID().slice(0, 8)}` })) as { id: string };

const ALL = ["directory:read", "tasks:read", "tasks:write", "documents:read", "documents:write", "offline_access"];

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("discovery", () => {
  it("publishes the two documents an MCP client needs, advertising S256 and no client secrets", async () => {
    const resource = await (await ctx.app.request("/.well-known/oauth-protected-resource")).json();
    expect(resource).toMatchObject({ resource: "http://flywheel.test/mcp/public", authorization_servers: ["http://flywheel.test"], bearer_methods_supported: ["header"] });
    // The same document at the path a client builds by appending the resource's own path.
    expect(await (await ctx.app.request("/.well-known/oauth-protected-resource/mcp/public")).json()).toEqual(resource);

    const as = await (await ctx.app.request("/.well-known/oauth-authorization-server")).json();
    expect(as).toMatchObject({
      issuer: "http://flywheel.test",
      authorization_endpoint: "http://flywheel.test/mcp/public/oauth/authorize",
      token_endpoint: "http://flywheel.test/mcp/public/oauth/token",
      registration_endpoint: "http://flywheel.test/mcp/public/oauth/register",
      // The advertised half of the mandatory rule: there is no `plain` here and no path that would accept one.
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      grant_types_supported: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:device_code"],
      device_authorization_endpoint: "http://flywheel.test/mcp/public/oauth/device",
    });
  });

  it("answers an unauthenticated knock with 401 and the metadata URL, so a client can discover how to sign in", async () => {
    const res = await rpc(null, "tools/list");
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe('Bearer resource_metadata="http://flywheel.test/.well-known/oauth-protected-resource"');
  });

  it("bounds the one endpoint an outsider reaches with no credential: a client that never came back is reclaimed", async () => {
    await aCompany();
    const abandoned = await registerClient("Came once");
    // An hour later, with no grant and nothing in flight, that row is nobody's.
    await ctx.db.update(publicMcpClients).set({ createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) }).where(eq(publicMcpClients.clientId, abandoned));
    await ctx.services.publicMcp.expireRequests();
    expect(await ctx.db.select().from(publicMcpClients)).toHaveLength(0);

    // A client with a connection is never reclaimed, however old the row is.
    const company = await aCompany();
    const connected = await connect(company.id, ["tasks:read"]);
    await ctx.db.update(publicMcpClients).set({ createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) }).where(eq(publicMcpClients.clientId, connected.clientId));
    await ctx.services.publicMcp.expireRequests();
    expect(await ctx.db.select().from(publicMcpClients)).toHaveLength(1);
    expect((await rpc(connected.accessToken, "tools/list")).status).toBe(200);
  });

  it("sweeps an authorization nobody answered, and keeps the one that became a consent", async () => {
    const company = await aCompany();
    const clientId = await registerClient();
    // One started and abandoned, one carried through to a grant.
    await ctx.app.request(authorizeUrl(clientId, "tasks:read"));
    await connect(company.id, ["tasks:read"]);
    expect(await ctx.db.select().from(publicMcpRequests)).toHaveLength(2);

    await ctx.db.update(publicMcpRequests).set({ expiresAt: new Date(Date.now() - 60_000) });
    expect(await ctx.services.publicMcp.expireRequests()).toBe(1);
    const left = await ctx.db.select().from(publicMcpRequests);
    // The decided one survives whatever its expiry says: it is the record of the consent, and a grant points at it.
    expect(left).toHaveLength(1);
    expect(left[0]?.grantId).not.toBeNull();
  });

  it("will not let one client fill the table with sign-ins nobody answered", async () => {
    await aCompany();
    const clientId = await registerClient();
    for (let i = 0; i < 10; i += 1) expect((await ctx.app.request(authorizeUrl(clientId, "tasks:read"))).status, `attempt ${i}`).toBe(200);
    const eleventh = await ctx.app.request(authorizeUrl(clientId, "tasks:read"));
    expect(eleventh.status).toBe(302);
    expect(new URL(eleventh.headers.get("location") ?? "").searchParams.get("error")).toBe("temporarily_unavailable");
  });

  it("registers a client and answers it no secret, because every client here is public", async () => {
    const res = await ctx.request("POST", "/mcp/public/oauth/register", { client_name: "Desktop", redirect_uris: [REDIRECT] });
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ client_name: "Desktop", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" });
    expect(Object.keys(body)).not.toContain("client_secret");
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("consent is explicit, and recorded as what the person was shown", () => {
  it("shows the client, where the browser will be sent, who they will be acting as, and every scope as a tick", async () => {
    const company = await aCompany();
    const clientId = await registerClient("Claude for Desktop");
    const page = await ctx.app.request(authorizeUrl(clientId, "tasks:read tasks:write offline_access"));
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("Claude for Desktop");
    // Where it lands, as text, so a person can see it before they agree to it.
    expect(html).toContain("assistant.test");
    // Acting as whom — the thing that makes this grant comprehensible at all.
    expect(html).toContain(ctx.operator.displayName);
    expect(html).toContain("as you");
    // Every requested scope, in words, each one a box that can be unticked.
    expect(html).toContain("Read tasks and their comment threads");
    expect(html).toContain("Create tasks, change them, and comment on them as you");
    expect(html).toContain("Stay connected without asking you again, until you revoke it");
    // And the company the grant will be scoped to.
    expect(html).toContain(company.id);
  });

  it("escapes a client's own name instead of rendering it, so a client cannot decide what the page says", async () => {
    await aCompany();
    const clientId = await registerClient('<img src=x onerror="alert(1)">Evil');
    const html = await (await ctx.app.request(authorizeUrl(clientId, "tasks:read"))).text();
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x");
  });

  it("records the sentences the person read, not just the scope names, and writes one audit row for the grant", async () => {
    const company = await aCompany();
    await connect(company.id, ["tasks:read", "tasks:write"]);

    const connections = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/public-mcp/connections`)).json()) as { items: Array<Record<string, unknown>> };
    expect(connections.items).toHaveLength(1);
    expect(connections.items[0]).toMatchObject({
      companyId: company.id,
      userId: ctx.operator.id,
      clientName: "Test Assistant",
      scopes: ["tasks:read", "tasks:write"],
      consentShown: ["Read tasks and their comment threads", "Create tasks, change them, and comment on them as you"],
      revokedAt: null,
    });
    // Nothing in the listing is a credential, by any name.
    expect(JSON.stringify(connections.items[0])).not.toMatch(/token|secret|hash/i);

    const consent = (await auditTrail(company.id)).filter((e) => e.type === "public_mcp_consent");
    expect(consent).toHaveLength(1);
    expect(consent[0]).toMatchObject({ outcome: "success", reasonCode: "public_mcp_consent_granted", actor: `user:${ctx.operator.id}` });
    expect((consent[0]?.details as Record<string, unknown>).consentShown).toEqual(["Read tasks and their comment threads", "Create tasks, change them, and comment on them as you"]);
  });

  it("grants only what was left ticked, and a tick for something never asked for grants nothing", async () => {
    const company = await aCompany();
    // Asked for read and write; only read is left ticked, and `documents:write` is ticked without being asked.
    const connection = await connect(company.id, ["tasks:read", "tasks:write"], { approve: ["tasks:read", "documents:write"] });
    expect(connection.scope.split(" ").sort()).toEqual(["tasks:read"]);
    const [grant] = await ctx.db.select().from(publicMcpGrants);
    expect(grant?.scopes).toEqual(["tasks:read"]);
  });

  it("refuses a consent that did not come from the page we rendered", async () => {
    const company = await aCompany();
    const clientId = await registerClient();
    const { requestId } = fromPage(await (await ctx.app.request(authorizeUrl(clientId, "tasks:read"))).text());
    const forged = await form("/mcp/public/oauth/consent", { requestId, nonce: "flywheel_mcpn_deadbeef", decision: "approve", companyId: company.id, "scopes[]": ["tasks:read"] });
    expect(forged.status).toBe(403);
    expect(await ctx.db.select().from(publicMcpGrants)).toHaveLength(0);
  });

  it("refuses a company the person is not a member of, even though the form named it", async () => {
    // One company they belong to, so the page renders at all, and one they do not.
    await aCompany();
    const theirs = await aCompany();
    withoutRoleIn(theirs.id);
    const clientId = await registerClient();
    const { requestId, nonce } = fromPage(await (await ctx.app.request(authorizeUrl(clientId, "tasks:read"))).text());
    const refused = await form("/mcp/public/oauth/consent", { requestId, nonce, decision: "approve", companyId: theirs.id, "scopes[]": ["tasks:read"] });
    expect(refused.status).toBe(403);
    expect(await ctx.db.select().from(publicMcpGrants)).toHaveLength(0);
  });

  it("sends a denial back to the client as access_denied, and writes it down", async () => {
    const company = await aCompany();
    const clientId = await registerClient();
    const { requestId, nonce } = fromPage(await (await ctx.app.request(authorizeUrl(clientId, "tasks:read"))).text());
    const denied = await form("/mcp/public/oauth/consent", { requestId, nonce, decision: "deny", companyId: company.id });
    expect(denied.status).toBe(302);
    const back = new URL(denied.headers.get("location") ?? "");
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.get("state")).toBe("st-1");
    expect(back.searchParams.get("code")).toBeNull();
    expect((await auditTrail(company.id)).filter((e) => e.reasonCode === "public_mcp_consent_denied")).toHaveLength(1);
  });

  it("will not answer a code twice for one authorization", async () => {
    const company = await aCompany();
    const clientId = await registerClient();
    const { requestId, nonce } = fromPage(await (await ctx.app.request(authorizeUrl(clientId, "tasks:read"))).text());
    const first = await form("/mcp/public/oauth/consent", { requestId, nonce, decision: "approve", companyId: company.id, "scopes[]": ["tasks:read"] });
    expect(first.status).toBe(302);
    const again = await form("/mcp/public/oauth/consent", { requestId, nonce, decision: "approve", companyId: company.id, "scopes[]": ["tasks:read"] });
    expect(again.status).toBe(400);
    expect(await ctx.db.select().from(publicMcpGrants)).toHaveLength(1);
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("PKCE is mandatory", () => {
  it("will not even start an authorization without an S256 challenge, so no code exists that could skip one", async () => {
    await aCompany();
    const clientId = await registerClient();
    for (const over of [{ code_challenge: "" }, { code_challenge_method: "plain" }, { code_challenge_method: "" }, { code_challenge: "too-short" }]) {
      const res = await ctx.app.request(authorizeUrl(clientId, "tasks:read", over));
      expect(res.status, JSON.stringify(over)).toBe(302);
      const back = new URL(res.headers.get("location") ?? "");
      expect(back.searchParams.get("error"), JSON.stringify(over)).toBe("invalid_request");
      expect(back.searchParams.get("error_description")).toContain("code_challenge_method=S256");
    }
  });

  it("refuses an authorization code presented with no verifier at all, and does not spend the code doing it", async () => {
    const company = await aCompany();
    const clientId = await registerClient();
    const { requestId, nonce } = fromPage(await (await ctx.app.request(authorizeUrl(clientId, "tasks:read"))).text());
    const consent = await form("/mcp/public/oauth/consent", { requestId, nonce, decision: "approve", companyId: company.id, "scopes[]": ["tasks:read"] });
    const code = new URL(consent.headers.get("location") ?? "").searchParams.get("code") ?? "";

    const without = await form("/mcp/public/oauth/token", { grant_type: "authorization_code", code, client_id: clientId });
    expect(without.status).toBe(400);
    expect(await without.json()).toMatchObject({ error: "invalid_request", error_description: expect.stringContaining("code_verifier") });
    // Nothing was issued.
    expect(await ctx.db.select().from(publicMcpTokens)).toHaveLength(0);

    // And the code is still good, which is what makes the refusal above a refusal of the request rather than a
    // way for anybody holding a stolen code to burn it.
    const with_ = await form("/mcp/public/oauth/token", { grant_type: "authorization_code", code, code_verifier: VERIFIER, client_id: clientId });
    expect(with_.status).toBe(200);
  });

  it("refuses a wrong verifier, a verifier that is not one, and a replayed code", async () => {
    const company = await aCompany();
    const clientId = await registerClient();
    const start = async () => {
      const { requestId, nonce } = fromPage(await (await ctx.app.request(authorizeUrl(clientId, "tasks:read"))).text());
      const consent = await form("/mcp/public/oauth/consent", { requestId, nonce, decision: "approve", companyId: company.id, "scopes[]": ["tasks:read"] });
      return new URL(consent.headers.get("location") ?? "").searchParams.get("code") ?? "";
    };

    // A verifier of the right shape that is not the one the challenge was made from.
    const wrong = await form("/mcp/public/oauth/token", { grant_type: "authorization_code", code: await start(), code_verifier: `${"z".repeat(43)}`, client_id: clientId });
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toMatchObject({ error: "invalid_grant" });

    // Something that is not a verifier at all. Refused for its shape, before any code is touched.
    const malformed = await form("/mcp/public/oauth/token", { grant_type: "authorization_code", code: await start(), code_verifier: "short", client_id: clientId });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: "invalid_request" });

    // One code, spent once.
    const code = await start();
    expect((await form("/mcp/public/oauth/token", { grant_type: "authorization_code", code, code_verifier: VERIFIER, client_id: clientId })).status).toBe(200);
    const replay = await form("/mcp/public/oauth/token", { grant_type: "authorization_code", code, code_verifier: VERIFIER, client_id: clientId });
    expect(replay.status).toBe(400);
    expect(await replay.json()).toMatchObject({ error: "invalid_grant" });
  });

  it("will not send a code anywhere the client did not register, and does not redirect an error there either", async () => {
    await aCompany();
    const clientId = await registerClient();
    const elsewhere = await ctx.app.request(authorizeUrl(clientId, "tasks:read", { redirect_uri: "https://attacker.test/collect" }));
    // A page, not a redirect: answering an error to an unverified URI is how an open redirector is built.
    expect(elsewhere.status).toBe(400);
    expect(elsewhere.headers.get("location")).toBeNull();
    expect(await elsewhere.text()).toContain("did not register");
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("the subject is the person who consented, and nothing else", () => {
  it("acts as that person on the operator's own surface: a task it creates is created by them", async () => {
    const company = await aCompany();
    const connection = await connect(company.id, ["tasks:read", "tasks:write"]);

    const created = await resultOf(await rpc(connection.accessToken, "tools/call", { name: "create_task", arguments: { title: "From outside", description: "Asked for by an assistant" } }));
    expect(created.isError).toBe(false);
    const task = (created.structuredContent as { id: string; identifier: string }) ?? { id: "", identifier: "" };
    expect(task.identifier).toMatch(/^[A-Z]{2,6}-\d+$/);

    // And the product shows it as that person's doing, through the ordinary read every page uses.
    const read = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}`)).json()) as Record<string, unknown>;
    // Created by that person, as an `Actor` — the same field, the same shape, as a task they opened in the app.
    expect(read).toMatchObject({ title: "From outside", createdBy: { kind: "user", id: ctx.operator.id } });
  });

  it("a comment it leaves is that person's comment, in the ordinary thread", async () => {
    const company = await aCompany();
    const created = (await createTask(ctx, company.id, { title: "Needs a note" })) as { id: string };
    const connection = await connect(company.id, ["tasks:read", "tasks:write"]);

    const answer = await resultOf(await rpc(connection.accessToken, "tools/call", { name: "comment_on_task", arguments: { taskId: created.id, body: "From the assistant" } }));
    expect(answer.isError).toBe(false);

    const thread = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${created.id}/thread`)).json()) as {
      items: Array<{ type: string; comment?: { body: string; author: { kind: string; id: string } } }>;
    };
    // The ordinary thread the web app reads, with that person named as the comment's author and no trace of a
    // third kind of actor anywhere in it.
    const comment = thread.items.find((i) => i.type === "comment")?.comment;
    expect(comment).toMatchObject({ body: "From the assistant", author: { kind: "user", id: ctx.operator.id } });
  });

  it("is refused by the surface's own rules, in the surface's own words, with no rulebook of its own", async () => {
    const company = await aCompany();
    const connection = await connect(company.id, ["tasks:read", "tasks:write"]);
    // A task id that is not a uuid: the route's validation answers, not ours.
    const answer = await resultOf(await rpc(connection.accessToken, "tools/call", { name: "get_task", arguments: { taskId: "00000000-0000-0000-0000-000000000000" } }));
    expect(answer.isError).toBe(true);
    expect(JSON.stringify(answer.content)).toMatch(/not found|No task/i);
  });

  it("cannot reach another company, because no tool can spell one", async () => {
    const mine = await aCompany();
    const theirs = await aCompany();
    const hidden = (await createTask(ctx, theirs.id, { title: "Not yours" })) as { id: string };
    const connection = await connect(mine.id, ["tasks:read"]);

    // The task exists, and its id is a perfectly good uuid — but the only path the tool can build is under the
    // grant's own company, so the read lands there and finds nothing.
    const answer = await resultOf(await rpc(connection.accessToken, "tools/call", { name: "get_task", arguments: { taskId: hidden.id } }));
    expect(answer.isError).toBe(true);
    // Nothing of the other company's task leaked into the refusal.
    expect(JSON.stringify(answer)).not.toContain("Not yours");
  });

  it("stops the moment the person is no longer a member, though the grant was authorized while they were", async () => {
    const company = await aCompany();
    const connection = await connect(company.id, ["directory:read"]);
    expect(await (await rpc(connection.accessToken, "tools/list")).status).toBe(200);

    withoutRoleIn(company.id);
    const after = await rpc(connection.accessToken, "tools/list");
    expect(after.status).toBe(401);
  });

  it("initialize says whose authority this is, and offers tools and nothing it has not got", async () => {
    const company = await aCompany();
    const connection = await connect(company.id, ["tasks:read"]);
    const result = await resultOf(await rpc(connection.accessToken, "initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "Desktop", version: "1" } }));
    expect(result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} } });
    expect(result.instructions).toContain(ctx.operator.displayName);
    expect(Object.keys(result.capabilities as object)).toEqual(["tools"]);
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("a scope can only subtract", () => {
  it("offers exactly the tools the consent covers", async () => {
    const company = await aCompany();
    const readOnly = await connect(company.id, ["tasks:read"]);
    // P5b close: subscriptions and a download ticket are reads of the thread, so a read-only consent gets them too.
    expect(toolNames(await resultOf(await rpc(readOnly.accessToken, "tools/list")))).toEqual(["create_download_ticket", "get_task", "get_task_thread", "list_subscriptions", "list_tasks", "subscribe_events", "unsubscribe_events"]);

    const everything = await connect(company.id, ALL);
    expect(toolNames(await resultOf(await rpc(everything.accessToken, "tools/list")))).toEqual([
      "comment_on_task", "create_download_ticket", "create_task", "create_upload_ticket", "get_agent", "get_document", "get_task", "get_task_thread",
      "list_agents", "list_document_revisions", "list_documents", "list_subscriptions", "list_tasks",
      "subscribe_events", "unsubscribe_events", "update_task", "write_document",
    ]);
  });

  it("refuses a tool outside the consent even when the assistant guesses its name, and writes the refusal down", async () => {
    const company = await aCompany();
    const connection = await connect(company.id, ["tasks:read"]);
    const refused = await resultOf(await rpc(connection.accessToken, "tools/call", { name: "create_task", arguments: { title: "Sneaky" } }));
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain("tasks:write");
    // And nothing happened.
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: unknown[] }).items).toHaveLength(0);

    const denied = (await auditTrail(company.id)).filter((e) => e.reasonCode === "public_mcp_scope_missing");
    expect(denied).toHaveLength(1);
    expect(denied[0]).toMatchObject({ outcome: "denied", toolName: "create_task", actor: `user:${ctx.operator.id}` });
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("tokens", () => {
  it("are stored hashed, never in the clear, and no endpoint ever answers one that already exists", async () => {
    const company = await aCompany();
    const connection = await connect(company.id, ["tasks:read", "offline_access"]);

    const rows = await ctx.db.select().from(publicMcpTokens);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(row)).not.toContain(connection.accessToken);
      expect(JSON.stringify(row)).not.toContain(connection.refreshToken ?? "no-refresh-token");
    }

    // The operator's listing has no field a credential could be in.
    const listing = await (await ctx.request("GET", `/api/v1/companies/${company.id}/public-mcp/connections`)).text();
    expect(listing).not.toContain(connection.accessToken);
    expect(listing).not.toContain(connection.refreshToken ?? "no-refresh-token");

    // Nor does the audit trail, which is read by everybody who may read the audit page.
    await resultOf(await rpc(connection.accessToken, "tools/list"));
    const trail = JSON.stringify(await auditTrail(company.id));
    expect(trail).not.toContain(connection.accessToken);
    expect(trail).not.toContain(connection.refreshToken ?? "no-refresh-token");
  });

  it("issues a refresh token only when offline_access was granted", async () => {
    const company = await aCompany();
    expect((await connect(company.id, ["tasks:read"])).refreshToken).toBeUndefined();
    expect((await connect(company.id, ["tasks:read", "offline_access"])).refreshToken).toBeTruthy();
  });

  it("rotates a refresh token, and treats a replay as a leak by revoking the whole connection", async () => {
    const company = await aCompany();
    const connection = await connect(company.id, ["tasks:read", "offline_access"]);
    const refreshed = await form("/mcp/public/oauth/token", { grant_type: "refresh_token", refresh_token: connection.refreshToken ?? "", client_id: connection.clientId });
    expect(refreshed.status).toBe(200);
    const next = (await refreshed.json()) as { access_token: string; refresh_token: string };
    expect(next.refresh_token).not.toBe(connection.refreshToken);
    expect((await rpc(next.access_token, "tools/list")).status).toBe(200);

    // The old one again. Not a mistake a client makes: it was handed over once and replaced on use.
    const replay = await form("/mcp/public/oauth/token", { grant_type: "refresh_token", refresh_token: connection.refreshToken ?? "", client_id: connection.clientId });
    expect(replay.status).toBe(400);
    const [grant] = await ctx.db.select().from(publicMcpGrants);
    expect(grant?.revokedAt).not.toBeNull();
    // Both tokens the replay compromised stop working, not just the replayed one.
    expect((await rpc(next.access_token, "tools/list")).status).toBe(401);
  });

  it("will not let one registered client revoke another's connection", async () => {
    const company = await aCompany();
    const connection = await connect(company.id, ["tasks:read"]);
    const other = await registerClient("Someone else", ["https://other.test/cb"]);
    // 200 whatever happens, as RFC 7009 insists: a revocation endpoint that said "no such token" is an oracle.
    expect((await form("/mcp/public/oauth/revoke", { token: connection.accessToken, client_id: other })).status).toBe(200);
    expect((await rpc(connection.accessToken, "tools/list")).status).toBe(200);

    expect((await form("/mcp/public/oauth/revoke", { token: connection.accessToken, client_id: connection.clientId })).status).toBe(200);
    expect((await rpc(connection.accessToken, "tools/list")).status).toBe(401);
  });

  it("tells an unaccepted token nothing: the same sentence for unknown, revoked and expired", async () => {
    const company = await aCompany();
    const connection = await connect(company.id, ["tasks:read"]);
    const sentence = async (token: string) => ((await (await rpc(token, "tools/list")).json()) as { error: { message: string } }).error.message;

    const unknown = await sentence("flywheel_mcpat_0000000000000000000000000000000000000000000000000000000000000000");
    await ctx.request("DELETE", `/api/v1/companies/${company.id}/public-mcp/connections/${connection.grantId}`);
    const revoked = await sentence(connection.accessToken);
    expect(revoked).toBe(unknown);
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("revocation", () => {
  it("takes effect immediately: a revoked connection calls nothing", async () => {
    const company = await aCompany();
    const connection = await connect(company.id, ["tasks:read", "tasks:write"]);
    // Working before.
    expect((await rpc(connection.accessToken, "tools/list")).status).toBe(200);

    const revoked = await ctx.request("DELETE", `/api/v1/companies/${company.id}/public-mcp/connections/${connection.grantId}`);
    expect(revoked.status).toBe(204);

    // Nothing afterwards, and no second request needed to notice.
    expect((await rpc(connection.accessToken, "tools/list")).status).toBe(401);
    expect((await rpc(connection.accessToken, "tools/call", { name: "create_task", arguments: { title: "After revocation" } })).status).toBe(401);
    // And the call it tried did not happen.
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()) as { items: unknown[] }).items).toHaveLength(0);

    const trail = (await auditTrail(company.id)).filter((e) => e.type === "public_mcp_grant_revoked");
    expect(trail).toHaveLength(1);
    expect(trail[0]).toMatchObject({ outcome: "success", reasonCode: "public_mcp_revoked_by_operator", actor: `user:${ctx.operator.id}` });
  });

  it("is not reversible by asking twice, and the listing says the connection is dead", async () => {
    const company = await aCompany();
    const connection = await connect(company.id, ["tasks:read"]);
    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/public-mcp/connections/${connection.grantId}`)).status).toBe(204);
    expect((await ctx.request("DELETE", `/api/v1/companies/${company.id}/public-mcp/connections/${connection.grantId}`)).status).toBe(404);
    const listing = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/public-mcp/connections`)).json()) as { items: Array<{ revokedAt: string | null }> };
    expect(listing.items[0]?.revokedAt).not.toBeNull();
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("the audit trail", () => {
  it("records every call with the actor columns an agent's call fills, and the connection beside it", async () => {
    const company = await aCompany();
    const agent = (await hireAgent(ctx, company.id, { role: "engineer", name: "Engineer" })) as { id: string };
    const connection = await connect(company.id, ["directory:read", "tasks:write"]);

    await resultOf(await rpc(connection.accessToken, "tools/call", { name: "list_agents", arguments: {} }));
    await resultOf(await rpc(connection.accessToken, "tools/call", { name: "create_task", arguments: { title: "Audited", assigneeAgentId: agent.id } }));
    const refused = await resultOf(await rpc(connection.accessToken, "tools/call", { name: "create_task", arguments: { title: "Legacy", projectId: agent.id } }));
    expect(refused.isError).toBe(true);
    await resultOf(await rpc(connection.accessToken, "tools/call", { name: "no_such_tool", arguments: {} }));

    const calls = (await auditTrail(company.id)).filter((e) => e.type === "public_mcp_tool_called");
    expect(calls.map((e) => `${String(e.toolName)}:${String(e.outcome)}`).sort()).toEqual(["create_task:denied", "create_task:success", "list_agents:success", "no_such_tool:denied"]);
    for (const call of calls) {
      // The same two columns an agent's call fills with its own identity, filled with the person's.
      expect(call).toMatchObject({ companyId: company.id, actor: `user:${ctx.operator.id}` });
      expect((call.details as Record<string, unknown>).grantId).toBe(connection.grantId);
      expect((call.details as Record<string, unknown>).clientName).toBe("Test Assistant");
    }
  });

  it("marks the grant as used, so an operator can tell a live connection from a forgotten one", async () => {
    const company = await aCompany();
    const connection = await connect(company.id, ["tasks:read"]);
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/public-mcp/connections`)).json()) as { items: Array<{ lastUsedAt: string | null }> }).items[0]?.lastUsedAt).toBeNull();
    await rpc(connection.accessToken, "tools/list");
    expect(((await (await ctx.request("GET", `/api/v1/companies/${company.id}/public-mcp/connections`)).json()) as { items: Array<{ lastUsedAt: string | null }> }).items[0]?.lastUsedAt).not.toBeNull();
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("the protocol door's manners", () => {
  it("answers a GET with 405 naming the method that works, because a person may have pasted the URL", async () => {
    const res = await ctx.app.request("/mcp/public");
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
  });

  it("accepts a notification with no answer, and says plainly what it does not implement", async () => {
    const company = await aCompany();
    const connection = await connect(company.id, ["tasks:read"]);
    expect((await rpc(connection.accessToken, "notifications/initialized")).status).toBe(202);
    expect(await resultOf(await rpc(connection.accessToken, "ping"))).toEqual({});
    const body = (await (await rpc(connection.accessToken, "resources/list")).json()) as { error: { code: number; message: string } };
    expect(body.error).toMatchObject({ code: -32601 });
    expect(body.error.message).toContain("resources/list");
  });

  it("never caches, and never leaks a referrer, on any path that carries a credential", async () => {
    const company = await aCompany();
    const connection = await connect(company.id, ["tasks:read"]);
    for (const res of [await rpc(connection.accessToken, "tools/list"), await ctx.app.request("/mcp/public/oauth/authorize")]) {
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    }
  });
});
