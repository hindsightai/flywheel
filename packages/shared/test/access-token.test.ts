import { ACCESS_COOKIE, accessCookieValue, carriesAccess, readCookie } from "../src/access-token";

const TOKEN = "k3J9xQ2mVt8Lw5Zr1Np7Hb4Yc6Df0Gs3Ue9Ai2Ok5Ml";

describe("the access token", () => {
  it("keeps a hash of the token in the cookie, which a new token does not match", async () => {
    const value = await accessCookieValue(TOKEN);
    expect(value).not.toContain(TOKEN);
    // SHA-256 of "hindsight-os access:" and the token, in base64url, as Node's createHash gives it.
    expect(value).toBe("UtyrVk5q69VuHI_0UpshKHaS_q_xMYEm92oqI7NY75s");
    expect(await accessCookieValue(`${TOKEN}x`)).not.toBe(value);
  });

  it("accepts the cookie or the header, and nothing else", async () => {
    const cookie = `other=1; ${ACCESS_COOKIE}=${await accessCookieValue(TOKEN)}`;
    expect(await carriesAccess(TOKEN, { cookie, header: null })).toBe(true);
    expect(await carriesAccess(TOKEN, { cookie: null, header: TOKEN })).toBe(true);
    expect(await carriesAccess(TOKEN, { cookie: `${ACCESS_COOKIE}=${TOKEN}`, header: null })).toBe(false);
    expect(await carriesAccess(TOKEN, { cookie: null, header: "wrong" })).toBe(false);
    expect(await carriesAccess(TOKEN, { cookie: null, header: null })).toBe(false);
  });

  it("reads one cookie out of a Cookie header", () => {
    expect(readCookie("a=1; b=2", "b")).toBe("2");
    expect(readCookie("ab=1", "b")).toBeNull();
    expect(readCookie(undefined, "b")).toBeNull();
  });
});
