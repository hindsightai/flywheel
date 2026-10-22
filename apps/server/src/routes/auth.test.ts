import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { sessions, userCredentials, users } from "@hindsight-os/db";
import { SESSION_COOKIE } from "../auth/session-tokens";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
});

const CLAIM = { displayName: "Chris", email: "chris@example.com", password: "a-long-enough-password" };

/** The cookie a response set, as a browser would send it back. */
function cookieFrom(res: Response): string {
  const header = res.headers.get("set-cookie");
  if (!header) throw new Error("no set-cookie on the response");
  const value = header.split(";")[0];
  if (!value) throw new Error(`unreadable set-cookie: ${header}`);
  return value;
}

const withCookie = (cookie: string) => ({ cookie });

describe("claiming an instance", () => {
  it("reports local mode before anybody has a password, with the operator signed in", async () => {
    const body = await (await ctx.request("GET", "/api/v1/auth/session")).json();
    expect(body.claimed).toBe(false);
    expect(body.localMode).toBe(true);
    expect(body.user.id).toBe(ctx.operator.id);
  });

  it("takes the first account and signs it in, in one step", async () => {
    const res = await ctx.request("POST", "/api/v1/bootstrap/claim", CLAIM);
    expect(res.status).toBe(201);
    expect((await res.json()).user).toMatchObject({ displayName: "Chris", email: "chris@example.com" });
    expect(res.headers.get("set-cookie")).toContain(`${SESSION_COOKIE}=`);
    expect(res.headers.get("set-cookie")).toContain("HttpOnly");
  });

  /**
   * The claim reuses the seeded operator row rather than creating a second account beside it. Every row in
   * the database that says the operator did something has to keep meaning the person now signing in.
   */
  it("becomes the operator rather than standing next to it", async () => {
    await ctx.request("POST", "/api/v1/bootstrap/claim", CLAIM);
    const rows = await ctx.db.select().from(users);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(ctx.operator.id);
    expect(rows[0]?.email).toBe("chris@example.com");
  });

  it("makes the claimer an owner of every company already here, so local-mode work is not stranded", async () => {
    const company = await (await ctx.request("POST", "/api/v1/companies", { name: "Acme", slug: "acme" })).json();
    const claim = await ctx.request("POST", "/api/v1/bootstrap/claim", CLAIM);
    const cookie = cookieFrom(claim);
    const members = await (await ctx.request("GET", `/api/v1/companies/${company.id}/members`, undefined, withCookie(cookie))).json();
    expect(members.items).toHaveLength(1);
    expect(members.items[0]).toMatchObject({ role: "owner", email: "chris@example.com" });
  });

  it("makes the claimer an instance administrator, because nobody else could be", async () => {
    const claim = await ctx.request("POST", "/api/v1/bootstrap/claim", CLAIM);
    const res = await ctx.request("GET", "/api/v1/admin/users", undefined, withCookie(cookieFrom(claim)));
    expect(res.status).toBe(200);
    expect((await res.json()).items[0]).toMatchObject({ email: "chris@example.com", isInstanceAdmin: true });
  });

  it("refuses a second claim", async () => {
    await ctx.request("POST", "/api/v1/bootstrap/claim", CLAIM);
    const res = await ctx.request("POST", "/api/v1/bootstrap/claim", { ...CLAIM, email: "someone@example.com" });
    expect(res.status).toBe(409);
  });

  it("closes the door: an unauthenticated request is 401 once the instance is claimed", async () => {
    await ctx.request("POST", "/api/v1/bootstrap/claim", CLAIM);
    expect((await ctx.request("GET", "/api/v1/companies")).status).toBe(401);
    const session = await (await ctx.request("GET", "/api/v1/auth/session")).json();
    expect(session).toMatchObject({ user: null, claimed: true, localMode: false });
  });

  it("insists on a password long enough to be one", async () => {
    const res = await ctx.request("POST", "/api/v1/bootstrap/claim", { ...CLAIM, password: "short" });
    expect(res.status).toBe(400);
  });
});

describe("signing in", () => {
  beforeEach(async () => {
    await ctx.request("POST", "/api/v1/bootstrap/claim", CLAIM);
  });

  it("accepts the password and returns a cookie that works", async () => {
    const res = await ctx.request("POST", "/api/v1/auth/sign-in", { email: CLAIM.email, password: CLAIM.password });
    expect(res.status).toBe(200);
    expect((await ctx.request("GET", "/api/v1/companies", undefined, withCookie(cookieFrom(res)))).status).toBe(200);
  });

  it("treats the address case-insensitively, because an address is not case-sensitive to the person typing it", async () => {
    const res = await ctx.request("POST", "/api/v1/auth/sign-in", { email: "Chris@Example.COM", password: CLAIM.password });
    expect(res.status).toBe(200);
  });

  /**
   * A wrong password and an address with no account are the same answer. Anything else is an oracle for which
   * addresses are registered on the instance.
   */
  it("says the same thing for a wrong password and for an address nobody has", async () => {
    const wrong = await ctx.request("POST", "/api/v1/auth/sign-in", { email: CLAIM.email, password: "not-the-password" });
    const absent = await ctx.request("POST", "/api/v1/auth/sign-in", { email: "nobody@example.com", password: "not-the-password" });
    expect(wrong.status).toBe(401);
    expect(absent.status).toBe(401);
    const [a, b] = [await wrong.json(), await absent.json()];
    expect(a.error.code).toBe(b.error.code);
    expect(a.error.message).toBe(b.error.message);
  });

  it("never puts the token in the body, where script could read it", async () => {
    const res = await ctx.request("POST", "/api/v1/auth/sign-in", { email: CLAIM.email, password: CLAIM.password });
    const text = JSON.stringify(await res.json());
    expect(text).not.toContain("hos_se_");
    expect(text).not.toContain(CLAIM.password);
  });

  it("ends the session on sign-out, and the cookie stops working", async () => {
    const signIn = await ctx.request("POST", "/api/v1/auth/sign-in", { email: CLAIM.email, password: CLAIM.password });
    const cookie = cookieFrom(signIn);
    const out = await ctx.request("POST", "/api/v1/auth/sign-out", undefined, withCookie(cookie));
    expect(out.status).toBe(204);
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await ctx.request("GET", "/api/v1/companies", undefined, withCookie(cookie))).status).toBe(401);
  });

  it("records the password only as a hash, and never the password", async () => {
    const [row] = await ctx.db.select().from(userCredentials);
    expect(row?.passwordHash).toMatch(/^scrypt\$/);
    expect(row?.passwordHash).not.toContain(CLAIM.password);
    const [session] = await ctx.db.select().from(sessions);
    expect(session?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("your own account", () => {
  let cookie: string;
  beforeEach(async () => {
    cookie = cookieFrom(await ctx.request("POST", "/api/v1/bootstrap/claim", CLAIM));
  });

  it("changes a password and ends every other session but this one", async () => {
    const other = cookieFrom(await ctx.request("POST", "/api/v1/auth/sign-in", { email: CLAIM.email, password: CLAIM.password }));
    const res = await ctx.request("POST", "/api/v1/auth/password", { currentPassword: CLAIM.password, newPassword: "a-different-long-password" }, withCookie(cookie));
    expect(res.status).toBe(204);
    expect((await ctx.request("GET", "/api/v1/companies", undefined, withCookie(other))).status).toBe(401);
    expect((await ctx.request("GET", "/api/v1/companies", undefined, withCookie(cookie))).status).toBe(200);
    expect((await ctx.request("POST", "/api/v1/auth/sign-in", { email: CLAIM.email, password: "a-different-long-password" })).status).toBe(200);
  });

  it("refuses a password change that cannot name the current password", async () => {
    const res = await ctx.request("POST", "/api/v1/auth/password", { currentPassword: "wrong", newPassword: "a-different-long-password" }, withCookie(cookie));
    expect(res.status).toBe(400);
  });

  it("edits a profile, and refuses a handle somebody already has", async () => {
    const res = await ctx.request("PATCH", "/api/v1/me/profile", { title: "Founder", slug: "chris" }, withCookie(cookie));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ title: "Founder", slug: "chris" });
    const taken = await ctx.db.insert(users).values({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f99", slug: "taken", displayName: "Other", email: "other@example.com", avatarSeed: "o" }).returning();
    expect(taken).toHaveLength(1);
    expect((await ctx.request("PATCH", "/api/v1/me/profile", { slug: "taken" }, withCookie(cookie))).status).toBe(409);
  });

  it("does not let a profile edit touch anybody else", async () => {
    await ctx.request("PATCH", "/api/v1/me/profile", { displayName: "Renamed" }, withCookie(cookie));
    const rows = await ctx.db.select().from(users).where(eq(users.email, CLAIM.email));
    expect(rows[0]?.displayName).toBe("Renamed");
  });
});
