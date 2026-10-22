import { describe, expect, it } from "vitest";
import {
  SESSION_COOKIE,
  clearedSessionCookie,
  generateSessionToken,
  hashSessionToken,
  sessionCookie,
  sessionTokenFromCookies,
  wantsSecureCookie,
} from "./session-tokens";

describe("session tokens", () => {
  it("mints an unguessable token and never repeats one", () => {
    const tokens = new Set(Array.from({ length: 200 }, () => generateSessionToken().token));
    expect(tokens.size).toBe(200);
    const [first] = tokens;
    expect(first).toMatch(/^hos_se_[0-9a-f]{64}$/);
  });

  it("hashes deterministically, and the hash is not the token", () => {
    const { token, tokenHash } = generateSessionToken();
    expect(tokenHash).toBe(hashSessionToken(token));
    expect(tokenHash).not.toContain(token.slice(SESSION_COOKIE.length));
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("writes a cookie script cannot read and a cross-site post cannot use", () => {
    const cookie = sessionCookie("hos_se_abc", { secure: true });
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("Secure");
  });

  it("omits Secure only for loopback, because a Secure cookie over plain HTTP is silently never stored", () => {
    expect(wantsSecureCookie("http://localhost:8888/api/v1/auth/sign-in")).toBe(false);
    expect(wantsSecureCookie("http://127.0.0.1:8888/x")).toBe(false);
    expect(wantsSecureCookie("http://app.localhost/x")).toBe(false);
    expect(wantsSecureCookie("https://hos.example.com/x")).toBe(true);
    expect(wantsSecureCookie("http://hos.example.com/x")).toBe(true);
    // Not a URL at all: keep the attribute rather than drop it on a guess.
    expect(wantsSecureCookie("not a url")).toBe(true);
    expect(sessionCookie("t", { secure: false })).not.toContain("Secure");
  });

  it("clears with the same attributes, or the browser keeps the old cookie beside the empty one", () => {
    const cleared = clearedSessionCookie({ secure: true });
    expect(cleared).toContain("Max-Age=0");
    expect(cleared).toContain("Path=/");
    expect(cleared).toContain("HttpOnly");
    expect(cleared).toContain("SameSite=Lax");
  });

  it("reads the token out of a header full of other cookies", () => {
    expect(sessionTokenFromCookies(`theme=dark; ${SESSION_COOKIE}=hos_se_abc; locale=en`)).toBe("hos_se_abc");
    expect(sessionTokenFromCookies(undefined)).toBeNull();
    expect(sessionTokenFromCookies("theme=dark")).toBeNull();
    expect(sessionTokenFromCookies(`${SESSION_COOKIE}=`)).toBeNull();
  });

  /**
   * The cookie-shadowing attack: a header can carry one name twice, and whoever takes the last one lets an
   * attacker who can write a cookie on a sibling subdomain replace the real session with theirs.
   */
  it("refuses a header carrying two different session cookies rather than picking one", () => {
    expect(sessionTokenFromCookies(`${SESSION_COOKIE}=real; ${SESSION_COOKIE}=attacker`)).toBeNull();
    // The same value twice is not an attack, it is a browser being a browser.
    expect(sessionTokenFromCookies(`${SESSION_COOKIE}=same; ${SESSION_COOKIE}=same`)).toBe("same");
  });

  it("does not match a cookie whose name merely starts the same way", () => {
    expect(sessionTokenFromCookies(`${SESSION_COOKIE}_other=nope`)).toBeNull();
  });
});
