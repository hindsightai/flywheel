import type { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { eq, sql } from "drizzle-orm";
import { newId, pendingConnects, users } from "@hindsightai/db";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

type AuthFn = typeof auth;
/** An `auth()` that never dials out: the first call hands back a sign-in URL, the one with a code says done. */
const fakeAuth: AuthFn = (async (provider, options) => {
  if (options.authorizationCode) {
    await provider.saveTokens({ access_token: "tok-" + options.authorizationCode, token_type: "Bearer" });
    return "AUTHORIZED";
  }
  if (await provider.tokens()) return "AUTHORIZED";
  await provider.saveCodeVerifier("verifier-1");
  await provider.redirectToAuthorization(new URL(`https://login.example.test/authorize?state=${await provider.state?.()}`));
  return "REDIRECT";
}) as AuthFn;

const ARCADE_URL = "https://api.arcade.dev/mcp/mine";
const RETURN = "/c/acme/tasks/ACME-3";
/** The web app. The API answers on `publicUrl`, a different origin. */
const WEB = "https://app.flywheel.test";
const GITHUB_SIGN_IN = "https://github.com/login/oauth/authorize?state=arcade-test";

let ctx: TestContext;
let companyId: string;
beforeAll(async () => {
  ctx = await createTestContext({ publicUrl: "https://flywheel.test", webUrl: WEB }, { databaseSuffix: "pendingconnects", oauthAuth: fakeAuth });
}, 120_000);
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
});
afterAll(() => ctx.close());

const create = (body: Record<string, unknown>, company = companyId) => ctx.request("POST", `/api/v1/companies/${company}/pending-connects`, body);
const rows = () => ctx.db.select().from(pendingConnects);

/** The Arcade sign-in started with a pending connect, and the state the callback carries. */
async function startArcadeSignIn(pendingId: string | undefined): Promise<string> {
  ctx.fakeMcp.serveAll([{ name: "Github_ManageAuthorization" }]);
  const started = await ctx.request("POST", `/api/v1/companies/${companyId}/aggregators/arcade/oauth/start`, { url: ARCADE_URL, ...(pendingId ? { pendingId } : {}) });
  expect(started.status).toBe(200);
  return new URL(((await started.json()) as { authorizationUrl: string }).authorizationUrl).searchParams.get("state")!;
}

describe("a pending connect", () => {
  it("saves the tool and the page to return to, for this organization only", async () => {
    const made = await create({ provider: "arcade", identity: "github", returnPath: RETURN });
    expect(made.status).toBe(201);
    const id = ((await made.json()) as { id: string }).id;
    const other = (await createCompany(ctx, { name: "Northwind", slug: "northwind" })).id;
    expect((await ctx.request("GET", `/api/v1/companies/${other}/pending-connects/${id}`)).status).toBe(404);
  });

  it("reads as not connected while the organization has no account on the aggregator", async () => {
    const id = ((await (await create({ provider: "composio", identity: "googlesearchconsole", returnPath: RETURN })).json()) as { id: string }).id;
    const read = await ctx.request("GET", `/api/v1/companies/${companyId}/pending-connects/${id}`);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ id, provider: "composio", identity: "googlesearchconsole", status: "not_connected" });
    expect(await rows()).toHaveLength(1);
  });

  it("refuses a return path that leaves the app, and a tool the aggregator does not offer", async () => {
    expect((await create({ provider: "arcade", identity: "github", returnPath: "https://evil.example/x" })).status).toBe(400);
    expect((await create({ provider: "arcade", identity: "github", returnPath: "//evil.example/x" })).status).toBe(400);
    expect((await create({ provider: "arcade", identity: "github", returnPath: "/\\evil.example/x" })).status).toBe(400);
    expect((await create({ provider: "arcade", identity: "github", returnPath: "/\t/evil.example/x" })).status).toBe(400);
    expect((await create({ provider: "arcade", identity: "github", returnPath: "javascript:x" })).status).toBe(400);
    expect((await create({ provider: "arcade", identity: "googleanalytics", returnPath: RETURN })).status).toBe(400);
  });

  it("on the OAuth way, writes the state on the row and resumes from the callback with a redirect to the tool's authorization link", async () => {
    const id = ((await (await create({ provider: "arcade", identity: "github", returnPath: RETURN })).json()) as { id: string }).id;
    const state = await startArcadeSignIn(id);
    expect((await rows())[0]?.oauthState).toBe(state);
    ctx.fakeMcp.answer("Github_ManageAuthorization", { result: { isError: true, content: [{ type: "text", text: JSON.stringify({ authorization_url: GITHUB_SIGN_IN, message: "Not executed; authorize first" }) }] } });
    const back = await ctx.app.request(`/api/v1/oauth/callback?state=${state}&code=c`);
    expect(back.status).toBe(302);
    expect(back.headers.get("location")).toBe(GITHUB_SIGN_IN);
    // The row stays: the tool is not connected yet.
    expect(await rows()).toHaveLength(1);
  });

  it("on the OAuth way, redirects to the return path and deletes the row when the tool is already connected", async () => {
    const id = ((await (await create({ provider: "arcade", identity: "github", returnPath: RETURN })).json()) as { id: string }).id;
    const state = await startArcadeSignIn(id);
    ctx.fakeMcp.answer("Github_ManageAuthorization", { result: { structuredContent: { results: { github: { toolkit: "github", status: "ACTIVE" } } } } });
    const back = await ctx.app.request(`/api/v1/oauth/callback?state=${state}&code=c`);
    expect(back.status).toBe(302);
    expect(back.headers.get("location")).toBe(WEB + RETURN);
    expect(await rows()).toHaveLength(0);
  });

  it("on the OAuth way, shows the signed-in page and does not redirect when the saved return path leaves the web app", async () => {
    const id = ((await (await create({ provider: "arcade", identity: "github", returnPath: RETURN })).json()) as { id: string }).id;
    // The database check lets this one through. A browser reads the backslash as a slash: `//evil.example/x`.
    await ctx.db.update(pendingConnects).set({ returnPath: "/\\evil.example/x" }).where(eq(pendingConnects.id, id));
    const state = await startArcadeSignIn(id);
    ctx.fakeMcp.answer("Github_ManageAuthorization", { result: { structuredContent: { results: { github: { toolkit: "github", status: "ACTIVE" } } } } });
    const back = await ctx.app.request(`/api/v1/oauth/callback?state=${state}&code=c`);
    expect(back.status).toBe(200);
    expect(back.headers.get("location")).toBeNull();
    expect(await back.text()).toContain("Signed in");
  });

  it("on the API key way, finishes by its id in the same tab", async () => {
    const id = ((await (await create({ provider: "composio", identity: "googleanalytics", returnPath: RETURN })).json()) as { id: string }).id;
    ctx.fakeMcp.serveAll([{ name: "COMPOSIO_MANAGE_CONNECTIONS" }, { name: "COMPOSIO_SEARCH_TOOLS" }]);
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/aggregators/composio`, { apiKey: "ck_example" })).status).toBe(200);
    ctx.fakeMcp.answer("COMPOSIO_MANAGE_CONNECTIONS", { result: { structuredContent: { data: { results: { google_analytics: { toolkit: "google_analytics", status: "ACTIVE" } } } } } });
    const finished = await ctx.request("POST", `/api/v1/companies/${companyId}/pending-connects/${id}/finish`);
    expect(finished.status).toBe(200);
    expect(await finished.json()).toMatchObject({ identity: "googleanalytics", provider: "composio", status: "connected" });
    expect(await rows()).toHaveLength(0);
  });

  it("answers 404 when another person finishes the connect, and keeps the row", async () => {
    const id = ((await (await create({ provider: "composio", identity: "googleanalytics", returnPath: RETURN })).json()) as { id: string }).id;
    const [maker] = await ctx.db.insert(users).values({ id: newId(), slug: "colleague", displayName: "Colleague", email: "colleague@example.com", avatarSeed: "colleague" }).returning();
    await ctx.db.update(pendingConnects).set({ userId: maker!.id }).where(eq(pendingConnects.id, id));
    ctx.fakeMcp.serveAll([{ name: "COMPOSIO_MANAGE_CONNECTIONS" }, { name: "COMPOSIO_SEARCH_TOOLS" }]);
    expect((await ctx.request("PUT", `/api/v1/companies/${companyId}/aggregators/composio`, { apiKey: "ck_example" })).status).toBe(200);
    ctx.fakeMcp.answer("COMPOSIO_MANAGE_CONNECTIONS", { result: { structuredContent: { data: { results: { google_analytics: { toolkit: "google_analytics", status: "ACTIVE" } } } } } });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/pending-connects/${id}/finish`)).status).toBe(404);
    expect(await rows()).toHaveLength(1);
  });

  it("deletes a row that is 1 hour old, and answers 404 for it", async () => {
    const id = ((await (await create({ provider: "arcade", identity: "github", returnPath: RETURN })).json()) as { id: string }).id;
    await ctx.db.update(pendingConnects).set({ createdAt: sql`now() - interval '61 minutes'` }).where(eq(pendingConnects.id, id));
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/pending-connects/${id}`)).status).toBe(404);
    expect(await rows()).toHaveLength(0);
  });

  it("keeps the callback a page with no link when no pending connect has the state", async () => {
    const state = await startArcadeSignIn(undefined);
    const back = await ctx.app.request(`/api/v1/oauth/callback?state=${state}&code=c`);
    expect(back.status).toBe(200);
    expect(back.headers.get("location")).toBeNull();
    const page = await back.text();
    expect(page).toContain("Signed in");
    expect(page).not.toContain("<a");
  });
});
