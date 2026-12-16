import { Hono } from "hono";
import { ACCESS_COOKIE, ACCESS_HEADER, accessCookieValue } from "@hindsightai/shared";
import type { AppEnv } from "../../src/env";
import { accessGate, isDirectLocalCall, isOpenPath } from "../../src/auth/access-gate";

const TOKEN = "k3J9xQ2mVt8Lw5Zr1Np7Hb4Yc6Df0Gs3Ue9Ai2Ok5Ml";

function gated(token: string | undefined) {
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("requestId", "test");
    await next();
  });
  app.use("*", accessGate(token));
  app.all("*", (c) => c.text("in"));
  return app;
}

/** A request the way Caddy sends it: from loopback, with X-Forwarded-For. */
const throughProxy = (path: string, headers: Record<string, string> = {}) =>
  new Request(`http://flywheel.test${path}`, { headers: { "x-forwarded-for": "203.0.113.7", ...headers } });
const fromSocket = (remoteAddress: string) => ({ incoming: { socket: { remoteAddress } } });

describe("the access gate", () => {
  it("lets everything in when the instance has no access token", async () => {
    expect((await gated(undefined).fetch(throughProxy("/api/v1/companies"))).status).toBe(200);
  });

  it("refuses a browser through the proxy with no token, and names the fix", async () => {
    const res = await gated(TOKEN).fetch(throughProxy("/api/v1/companies"), fromSocket("127.0.0.1"));
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("access_token_required");
    expect((await gated(TOKEN).fetch(throughProxy("/mcp/public/oauth/authorize"), fromSocket("127.0.0.1"))).status).toBe(401);
  });

  it("lets in the cookie the web app set, or the header a script sends", async () => {
    const cookie = `${ACCESS_COOKIE}=${await accessCookieValue(TOKEN)}`;
    expect((await gated(TOKEN).fetch(throughProxy("/api/v1/companies", { cookie }), fromSocket("127.0.0.1"))).status).toBe(200);
    expect((await gated(TOKEN).fetch(throughProxy("/api/v1/companies", { [ACCESS_HEADER]: TOKEN }), fromSocket("127.0.0.1"))).status).toBe(200);
    expect((await gated(TOKEN).fetch(throughProxy("/api/v1/companies", { cookie: `${ACCESS_COOKIE}=wrong` }), fromSocket("127.0.0.1"))).status).toBe(401);
  });

  it("leaves an agent key on /api/v1 to the key check, and nothing else", async () => {
    const bearer = { authorization: "Bearer flywheel_agent_key" };
    expect((await gated(TOKEN).fetch(throughProxy("/api/v1/agents/me", bearer), fromSocket("127.0.0.1"))).status).toBe(200);
    expect((await gated(TOKEN).fetch(throughProxy("/_plugins/x/ui/index.html", bearer), fromSocket("127.0.0.1"))).status).toBe(401);
  });

  it("lets in a call from this computer that no proxy carried", async () => {
    const direct = new Request("http://127.0.0.1:4800/api/v1/instance");
    expect((await gated(TOKEN).fetch(direct, fromSocket("127.0.0.1"))).status).toBe(200);
    expect((await gated(TOKEN).fetch(direct, fromSocket("203.0.113.7"))).status).toBe(401);
  });

  it("keeps open the paths that prove the caller themselves", async () => {
    for (const path of ["/healthz", "/setup.md", "/.well-known/oauth-authorization-server", "/mcp/public", "/mcp/public/oauth/token", "/api/v1/chat/slack/events/abc"]) {
      expect(isOpenPath(path)).toBe(true);
      expect((await gated(TOKEN).fetch(throughProxy(path), fromSocket("127.0.0.1"))).status).toBe(200);
    }
    for (const path of ["/", "/api/v1/companies", "/mcp/public/oauth/authorize", "/mcp/public/oauth/consent", "/mcp/public/device"]) expect(isOpenPath(path)).toBe(false);
  });

  it("reads a forwarded request as a proxied one even from loopback", () => {
    expect(isDirectLocalCall({ socket: { remoteAddress: "127.0.0.1" } } as never, "203.0.113.7")).toBe(false);
    expect(isDirectLocalCall({ socket: { remoteAddress: "::1" } } as never, undefined)).toBe(true);
    expect(isDirectLocalCall(undefined, undefined)).toBe(true);
  });
});
