import { createHash, createHmac, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { publicMcpDeviceRequests, publicMcpGrants, publicMcpReceipts, publicMcpSubscriptions } from "@hindsightai/db";
import type { PublicMcpSubscription } from "@hindsightai/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createCompany, createTask } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

/**
 * The four things the door was missing: the device grant, receipts, subscriptions and file tickets. Each
 * keeps the door's rule — the person who consented is the subject and the scope is a cap — and each is
 * verified by breaking the line that enforces it.
 */
const deliveries: { url: string; headers: Record<string, string>; body: string }[] = [];
let answerWith = 200;

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext(
    {},
    {
      databaseSuffix: "mcpextras",
      publicMcpFetch: async (url, init) => {
        deliveries.push({ url, headers: init.headers, body: init.body });
        return { status: answerWith };
      },
    },
  );
}, 120_000);
afterAll(() => ctx.close());
beforeEach(async () => {
  await ctx.reset();
  deliveries.length = 0;
  answerWith = 200;
});

const REDIRECT = "https://assistant.test/oauth/callback";
const VERIFIER = "flywheel-test-verifier.0123456789_abcdefghijklmnopqrstuvwxyz~ABCDEFGHI";
const challengeFor = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");
const form = (path: string, fields: Record<string, string | string[]>) => {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) for (const one of Array.isArray(value) ? value : [value]) body.append(key, one);
  return ctx.app.request(path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: body.toString() });
};
const registerClient = async (): Promise<string> => {
  const res = await ctx.request("POST", "/mcp/public/oauth/register", { client_name: "Test Assistant", redirect_uris: [REDIRECT] });
  return ((await res.json()) as { client_id: string }).client_id;
};
const fromPage = (html: string) => ({ requestId: /name="requestId" value="([^"]+)"/.exec(html)?.[1] ?? "", nonce: /name="nonce" value="([^"]+)"/.exec(html)?.[1] ?? "", userCode: /name="userCode" value="([^"]+)"/.exec(html)?.[1] ?? "" });

/** The browser flow, as the other suite walks it, to get a token for the tools below. */
async function connect(companyId: string, scopes: string[]): Promise<{ accessToken: string; grantId: string; clientId: string }> {
  const clientId = await registerClient();
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challengeFor(VERIFIER), code_challenge_method: "S256", scope: scopes.join(" "), state: "s" });
  const page = await ctx.app.request(`/mcp/public/oauth/authorize?${q}`);
  const { requestId, nonce } = fromPage(await page.text());
  const consent = await form("/mcp/public/oauth/consent", { requestId, nonce, decision: "approve", companyId, "scopes[]": scopes });
  const code = new URL(consent.headers.get("location") ?? "").searchParams.get("code")!;
  const exchanged = await form("/mcp/public/oauth/token", { grant_type: "authorization_code", code, code_verifier: VERIFIER, redirect_uri: REDIRECT, client_id: clientId });
  const tokens = (await exchanged.json()) as { access_token: string };
  const [grant] = await ctx.db.select().from(publicMcpGrants);
  return { accessToken: tokens.access_token, grantId: grant!.id, clientId };
}
const rpc = (token: string, method: string, params: Record<string, unknown> = {}) =>
  ctx.app.request("/mcp/public", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
const call = async (token: string, name: string, args: Record<string, unknown> = {}) => {
  const body = (await (await rpc(token, "tools/call", { name, arguments: args })).json()) as { result: { isError: boolean; structuredContent?: Record<string, unknown>; content: { text: string }[] } };
  return { ok: !body.result.isError, value: body.result.structuredContent ?? null, text: body.result.content[0]?.text ?? "" };
};
const aCompany = async () => (await createCompany(ctx, { name: "Acme", slug: `acme-${randomUUID().slice(0, 8)}` })) as { id: string };

describe("the device-code grant", () => {
  it("issues two codes, waits while nobody has decided, and turns into tokens once a person types the code and consents", async () => {
    const company = await aCompany();
    const clientId = await registerClient();
    const issued = await form("/mcp/public/oauth/device", { client_id: clientId, scope: "tasks:read tasks:write" });
    expect(issued.status, await issued.clone().text()).toBe(200);
    const codes = (await issued.json()) as { device_code: string; user_code: string; verification_uri: string; verification_uri_complete: string; interval: number; expires_in: number };
    expect(codes.user_code).toMatch(/^[BCDFGHJKLMNPQRSTVWXYZ2-9]{4}-[BCDFGHJKLMNPQRSTVWXYZ2-9]{4}$/);
    expect(codes.verification_uri).toBe("http://flywheel.test/mcp/public/device");
    expect(codes.verification_uri_complete).toBe(`http://flywheel.test/mcp/public/device?user_code=${codes.user_code}`);
    expect(codes).toMatchObject({ interval: 5, expires_in: 600 });

    // Pending: the RFC's word, and the next poll inside the interval is told to slow down.
    const pending = await form("/mcp/public/oauth/token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: codes.device_code, client_id: clientId });
    expect(pending.status).toBe(400);
    expect(await pending.json()).toMatchObject({ error: "authorization_pending" });
    const tooFast = await form("/mcp/public/oauth/token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: codes.device_code, client_id: clientId });
    expect(await tooFast.json()).toMatchObject({ error: "slow_down" });

    // The person: the page for the typed code shows the same consent, in the same words; typed carelessly still finds it.
    const page = await ctx.app.request(`/mcp/public/device?user_code=${codes.user_code.toLowerCase().replace("-", " ")}`);
    expect(page.status, await page.clone().text()).toBe(200);
    const html = await page.text();
    expect(html).toContain("Test Assistant");
    expect(html).toContain("Read tasks and their comment threads");
    const { nonce, userCode } = fromPage(html);
    const decided = await form("/mcp/public/device", { userCode, nonce, decision: "approve", companyId: company.id, "scopes[]": ["tasks:read"] });
    expect(decided.status, await decided.clone().text()).toBe(200);
    expect(await decided.text()).toContain("Connected");

    // The device: past the interval, the poll turns into tokens with only what was ticked; a second poll is refused.
    await ctx.db.update(publicMcpDeviceRequests).set({ nextPollAt: new Date(0) });
    const tokens = await form("/mcp/public/oauth/token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: codes.device_code, client_id: clientId });
    expect(tokens.status, await tokens.clone().text()).toBe(200);
    const issuedTokens = (await tokens.json()) as { access_token: string; scope: string };
    expect(issuedTokens.scope).toBe("tasks:read");
    const again = await form("/mcp/public/oauth/token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: codes.device_code, client_id: clientId });
    expect(await again.json()).toMatchObject({ error: "invalid_grant" });
    // And the token works, as the person, within the cap.
    const listed = await (await rpc(issuedTokens.access_token, "tools/list")).json();
    expect((listed as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name)).toContain("list_tasks");
    expect((listed as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name)).not.toContain("create_task");
  });

  it("says no when the person does, expires, and refuses a code it did not issue or a nonce it did not render", async () => {
    const company = await aCompany();
    const clientId = await registerClient();
    const codes = (await (await form("/mcp/public/oauth/device", { client_id: clientId, scope: "tasks:read" })).json()) as { device_code: string; user_code: string };
    const page = await ctx.app.request(`/mcp/public/device?user_code=${codes.user_code}`);
    const { nonce, userCode } = fromPage(await page.text());
    expect((await form("/mcp/public/device", { userCode, nonce: "forged", decision: "approve", companyId: company.id, "scopes[]": ["tasks:read"] })).status).toBe(403);
    expect((await form("/mcp/public/device", { userCode, nonce, decision: "deny", companyId: company.id })).status).toBe(200);
    await ctx.db.update(publicMcpDeviceRequests).set({ nextPollAt: new Date(0) });
    expect(await (await form("/mcp/public/oauth/token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: codes.device_code, client_id: clientId })).json()).toMatchObject({ error: "access_denied" });
    // Expired: the RFC's word for it.
    const second = (await (await form("/mcp/public/oauth/device", { client_id: clientId, scope: "tasks:read" })).json()) as { device_code: string };
    await ctx.db.update(publicMcpDeviceRequests).set({ expiresAt: new Date(0), nextPollAt: new Date(0) });
    expect(await (await form("/mcp/public/oauth/token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: second.device_code, client_id: clientId })).json()).toMatchObject({ error: "expired_token" });
    expect((await ctx.app.request("/mcp/public/device?user_code=ZZZZ-ZZZZ")).status).toBe(400);
    expect((await form("/mcp/public/oauth/device", { client_id: "nobody", scope: "tasks:read" })).status).toBe(400);
  });
});

describe("mutation receipts", () => {
  it("runs a write once per requestId: the same id and arguments answer the recorded result, different arguments are refused", async () => {
    const company = await aCompany();
    const { accessToken, grantId } = await connect(company.id, ["tasks:read", "tasks:write"]);
    const requestId = randomUUID();
    const first = await call(accessToken, "create_task", { requestId, title: "Write the brief" });
    expect(first.ok, first.text).toBe(true);
    const second = await call(accessToken, "create_task", { requestId, title: "Write the brief" });
    expect(second.ok).toBe(true);
    expect(second.value).toEqual(first.value);
    const tasks = (await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks`)).json()).items;
    expect(tasks).toHaveLength(1);
    const changed = await call(accessToken, "create_task", { requestId, title: "Something else" });
    expect(changed.ok).toBe(false);
    expect(changed.text).toContain("already used for create_task with different arguments");
    expect(await ctx.db.select().from(publicMcpReceipts).where(eq(publicMcpReceipts.grantId, grantId))).toHaveLength(1);
    // The surface never saw the request id: the task carries none.
    expect(JSON.stringify(tasks[0])).not.toContain(requestId);
    // A write that was refused leaves no receipt, so the same id can be tried again once the arguments are right.
    const refused = await call(accessToken, "create_task", { requestId: randomUUID(), title: "" });
    expect(refused.ok).toBe(false);
    expect(await ctx.db.select().from(publicMcpReceipts).where(eq(publicMcpReceipts.grantId, grantId))).toHaveLength(1);
  });
});

describe("event subscriptions", () => {
  it("delivers a task's new activity to the URL, signed, and stops after three failed deliveries saying so", async () => {
    const company = await aCompany();
    const task = (await createTask(ctx, company.id, { title: "Watch me" })) as { id: string };
    const { accessToken } = await connect(company.id, ["tasks:read", "tasks:write"]);
    const made = await call(accessToken, "subscribe_events", { url: "https://hooks.assistant.test/in", taskId: task.id, ttlMinutes: 60 });
    expect(made.ok, made.text).toBe(true);
    const { subscriptionId, secret } = made.value as { subscriptionId: string; secret: string };
    expect(secret).toMatch(/^hossub_/);
    // The secret is answered once: no listing carries it.
    const listed = await call(accessToken, "list_subscriptions");
    expect(JSON.stringify(listed.value)).not.toContain(secret);
    expect((listed.value as { items: PublicMcpSubscription[] }).items[0]).toMatchObject({ id: subscriptionId, taskId: task.id, urlOrigin: "https://hooks.assistant.test", stoppedAt: null });

    // Nothing new yet: the activity that was there before the subscription is not replayed.
    expect(await ctx.services.publicMcpExtras.sweep(new Date())).toEqual({ queued: 0, delivered: 0, failed: 0 });
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/comments`, { body: "A comment to deliver" });
    const swept = await ctx.services.publicMcpExtras.sweep(new Date());
    expect(swept.queued).toBeGreaterThanOrEqual(1);
    expect(swept.delivered).toBe(swept.queued);
    const delivery = deliveries.at(-1)!;
    expect(delivery.url).toBe("https://hooks.assistant.test/in");
    expect(delivery.headers["x-flywheel-subscription"]).toBe(subscriptionId);
    expect(delivery.headers["x-flywheel-signature"]).toBe(`sha256=${createHmac("sha256", secret).update(delivery.body).digest("hex")}`);
    expect(JSON.parse(delivery.body)).toMatchObject({ kind: "task.activity", subscriptionId, activity: { taskId: task.id } });

    // A URL that stops answering: three attempts, then the subscription is stopped with the reason.
    answerWith = 503;
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/comments`, { body: "Another" });
    const t0 = new Date();
    await ctx.services.publicMcpExtras.sweep(t0);
    await ctx.services.publicMcpExtras.sweep(new Date(t0.getTime() + 61_000));
    await ctx.services.publicMcpExtras.sweep(new Date(t0.getTime() + 61_000 + 301_000));
    const [row] = await ctx.db.select().from(publicMcpSubscriptions).where(eq(publicMcpSubscriptions.id, subscriptionId));
    expect(row?.stoppedAt).not.toBeNull();
    expect(row?.stopReason).toBe("3 deliveries to https://hooks.assistant.test failed");
    const operator = await (await ctx.request("GET", `/api/v1/companies/${company.id}/public-mcp/subscriptions`)).json();
    expect(operator.items[0]).toMatchObject({ id: subscriptionId, stopReason: "3 deliveries to https://hooks.assistant.test failed" });
    // The one that failed three times, and anything queued behind it: stopping is stopping.
    expect(operator.items[0].failed).toBeGreaterThanOrEqual(1);
    // Stopped is stopped: nothing more leaves for it.
    const sent = deliveries.length;
    await ctx.request("POST", `/api/v1/companies/${company.id}/tasks/${task.id}/comments`, { body: "Unheard" });
    await ctx.services.publicMcpExtras.sweep(new Date(t0.getTime() + 999_000));
    expect(deliveries.length).toBe(sent);
  });

  it("refuses a plain-http URL off this machine, a task from another company, and lets the operator stop one", async () => {
    const company = await aCompany();
    const other = await aCompany();
    const theirs = (await createTask(ctx, other.id, { title: "Not yours" })) as { id: string };
    const { accessToken } = await connect(company.id, ["tasks:read"]);
    const insecure = await call(accessToken, "subscribe_events", { url: "http://hooks.assistant.test/in" });
    expect(insecure.ok).toBe(false);
    expect(insecure.text).toContain("must be https");
    // This computer and private networks are refused: a POST from loopback with no proxy once reached the API as the Boss.
    for (const url of ["http://127.0.0.1:4800/api/v1/companies", "http://localhost:4800/in", "https://127.0.0.1/in", "https://[::ffff:127.0.0.1]/in", "https://169.254.169.254/latest", "https://10.0.0.5/in"]) {
      const local = await call(accessToken, "subscribe_events", { url });
      expect(local.ok, url).toBe(false);
      expect(local.text).toContain("public internet");
    }
    const foreign = await call(accessToken, "subscribe_events", { url: "https://hooks.assistant.test/in", taskId: theirs.id });
    expect(foreign.ok).toBe(false);
    expect(foreign.text).toContain("no task");
    const made = await call(accessToken, "subscribe_events", { url: "https://hooks.assistant.test/in" });
    const { subscriptionId } = made.value as { subscriptionId: string };
    const stopped = await ctx.request("DELETE", `/api/v1/companies/${company.id}/public-mcp/subscriptions/${subscriptionId}`);
    expect(stopped.status).toBe(200);
    expect(await stopped.json()).toMatchObject({ stopReason: "stopped by the operator" });
    const own = await call(accessToken, "unsubscribe_events", { subscriptionId: randomUUID() });
    expect(own.ok).toBe(false);
  });
});

describe("file tickets", () => {
  it("an upload ticket takes the bytes once, as the type it was made for, and attaches them to the task; a download ticket hands them back", async () => {
    const company = await aCompany();
    const task = (await createTask(ctx, company.id, { title: "With a file" })) as { id: string };
    const { accessToken } = await connect(company.id, ["tasks:read", "tasks:write"]);
    const ticket = await call(accessToken, "create_upload_ticket", { taskId: task.id, contentType: "text/plain", filename: "notes.txt", maxBytes: 100 });
    expect(ticket.ok, ticket.text).toBe(true);
    const { url, method } = ticket.value as { url: string; method: string };
    expect(method).toBe("PUT");
    expect(url).toMatch(/^http:\/\/flywheel\.test\/mcp\/public\/files\/upload\?ticket=hostkt_/);
    const path = url.replace("http://flywheel.test", "");
    const wrongType = await ctx.app.request(path, { method: "PUT", headers: { "content-type": "image/png" }, body: "hello" });
    expect(wrongType.status).toBe(400);
    const tooBig = await ctx.app.request(path, { method: "PUT", headers: { "content-type": "text/plain" }, body: "x".repeat(101) });
    expect(tooBig.status).toBe(400);
    const put = await ctx.app.request(path, { method: "PUT", headers: { "content-type": "text/plain", "x-filename": "notes.txt" }, body: "hello there" });
    expect(put.status, await put.clone().text()).toBe(201);
    const { attachmentId } = (await put.json()) as { attachmentId: string };
    // Once: the same URL is dead now.
    expect((await ctx.app.request(path, { method: "PUT", headers: { "content-type": "text/plain" }, body: "again" })).status).toBe(404);
    const attachments = await (await ctx.request("GET", `/api/v1/companies/${company.id}/tasks/${task.id}/attachments`)).json();
    expect(attachments.items.map((a: { id: string; asset: { filename: string | null } }) => [a.id, a.asset.filename])).toEqual([[attachmentId, "notes.txt"]]);

    const down = await call(accessToken, "create_download_ticket", { attachmentId });
    expect(down.ok, down.text).toBe(true);
    const get = await ctx.app.request((down.value as { url: string }).url.replace("http://flywheel.test", ""));
    expect(get.status).toBe(200);
    expect(get.headers.get("content-type")).toContain("text/plain");
    expect(await get.text()).toBe("hello there");
    expect((await ctx.app.request((down.value as { url: string }).url.replace("http://flywheel.test", ""))).status).toBe(404);
    // Another company's attachment is not something a ticket can be made for.
    const other = await aCompany();
    const theirs = await connect(other.id, ["tasks:read"]);
    const refused = await call(theirs.accessToken, "create_download_ticket", { attachmentId });
    expect(refused.ok).toBe(false);
  });
});
