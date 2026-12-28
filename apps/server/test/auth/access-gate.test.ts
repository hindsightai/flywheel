import { Hono } from "hono";
import { ACCESS_COOKIE, ACCESS_HEADER, accessCookieValue } from "@hindsightai/shared";
import type { AppEnv } from "../../src/env";
import { accessGate, crossSiteWriteGuard, isInProcessCall, isOpenPath } from "../../src/auth/access-gate";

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

  it("asks a call from this computer for the token too, because an agent's shell and browser call from here", async () => {
    const direct = (path: string, headers: Record<string, string> = {}, method = "GET") => new Request(`http://127.0.0.1:4800${path}`, { method, headers });
    for (const remote of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      expect((await gated(TOKEN).fetch(direct("/api/v1/instance"), fromSocket(remote))).status).toBe(401);
      expect((await gated(TOKEN).fetch(direct("/api/v1/companies/x/tool-action-requests/y/approve", {}, "POST"), fromSocket(remote))).status).toBe(401);
    }
    expect((await gated(TOKEN).fetch(direct("/api/v1/instance", { [ACCESS_HEADER]: TOKEN }), fromSocket("127.0.0.1"))).status).toBe(200);
  });

  it("answers the health check of a process on this computer with no token, and nothing else", async () => {
    const health = new Request("http://127.0.0.1:4800/api/v1/health");
    expect((await gated(TOKEN).fetch(health, fromSocket("127.0.0.1"))).status).toBe(200);
    expect((await gated(TOKEN).fetch(health, fromSocket("203.0.113.7"))).status).toBe(401);
    expect((await gated(TOKEN).fetch(throughProxy("/api/v1/health"), fromSocket("127.0.0.1"))).status).toBe(401);
    expect((await gated(TOKEN).fetch(new Request("http://127.0.0.1:4800/api/v1/health", { method: "POST" }), fromSocket("127.0.0.1"))).status).toBe(401);
  });

  it("lets in a request the server sends inside its own process, which has no socket", async () => {
    expect((await gated(TOKEN).fetch(new Request("http://127.0.0.1:4800/api/v1/instance"))).status).toBe(200);
    expect(isInProcessCall(undefined)).toBe(true);
    expect(isInProcessCall({ socket: { remoteAddress: "127.0.0.1" } } as never)).toBe(false);
  });

  it("keeps open the paths that prove the caller themselves", async () => {
    for (const path of ["/healthz", "/setup.md", "/.well-known/oauth-authorization-server", "/mcp/public", "/mcp/public/oauth/token", "/api/v1/chat/slack/events/abc"]) {
      expect(isOpenPath(path)).toBe(true);
      expect((await gated(TOKEN).fetch(throughProxy(path), fromSocket("127.0.0.1"))).status).toBe(200);
    }
    for (const path of ["/", "/api/v1/companies", "/mcp/public/oauth/authorize", "/mcp/public/oauth/consent", "/mcp/public/device"]) expect(isOpenPath(path)).toBe(false);
  });

});

describe("the cross-site write guard", () => {
  const guarded = () => {
    const app = new Hono<AppEnv>();
    app.use("*", async (c, next) => {
      c.set("requestId", "test");
      await next();
    });
    app.use("*", crossSiteWriteGuard());
    app.all("*", (c) => c.text("in"));
    return app;
  };
  const request = (method: string, site?: string) => new Request("http://127.0.0.1:4800/api/v1/companies/x/agents/y/approve", { method, headers: site ? { "sec-fetch-site": site } : {} });

  it("refuses a write that a page on another site sent", async () => {
    for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
      const res = await guarded().fetch(request(method, "cross-site"));
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("cross_site_request");
    }
  });

  it("lets in a read from anywhere, a write from the web app, and a client that is not a browser", async () => {
    expect((await guarded().fetch(request("GET", "cross-site"))).status).toBe(200);
    expect((await guarded().fetch(request("POST", "same-origin"))).status).toBe(200);
    expect((await guarded().fetch(request("POST", "none"))).status).toBe(200);
    expect((await guarded().fetch(request("POST"))).status).toBe(200);
  });
});
