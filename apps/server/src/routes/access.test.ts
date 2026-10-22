import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { companyMembers, invites, newId, users } from "@hindsight-os/db";
import type { MemberRole } from "@hindsight-os/shared";
import { createCompany } from "../test/fixtures";
import { createTestContext, type TestContext } from "../test/harness";

let ctx: TestContext;
let companyId: string;
let owner: string;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  owner = cookieFrom(await ctx.request("POST", "/api/v1/bootstrap/claim", { displayName: "Chris", email: "chris@example.com", password: "a-long-enough-password" }));
});

function cookieFrom(res: Response): string {
  const header = res.headers.get("set-cookie");
  if (!header) throw new Error(`no set-cookie (status ${res.status})`);
  const value = header.split(";")[0];
  if (!value) throw new Error(`unreadable set-cookie: ${header}`);
  return value;
}
const as = (cookie: string) => ({ cookie });

/** A second person, already a member, signed in. Returns their cookie and id. */
async function joinAs(role: MemberRole, email: string): Promise<{ cookie: string; userId: string }> {
  const invite = await (await ctx.request("POST", `/api/v1/companies/${companyId}/invites`, { email, role }, as(owner))).json();
  const accepted = await ctx.request("POST", `/api/v1/invites/${invite.token}/accept`, { displayName: email.split("@")[0], password: "another-long-password" });
  expect(accepted.status).toBe(200);
  const body = await accepted.json();
  return { cookie: cookieFrom(accepted), userId: body.user.id };
}

describe("members", () => {
  it("lists who is in the company, with no credential of any kind", async () => {
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/members`, undefined, as(owner));
    expect(res.status).toBe(200);
    const text = JSON.stringify(await res.json());
    expect(text).not.toMatch(/passwordHash|tokenHash|scrypt\$/);
  });

  it("changes a role, and the new role takes effect on the next request", async () => {
    const colleague = await joinAs("viewer", "viewer@example.com");
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/goals`, { title: "A goal" }, as(colleague.cookie))).status).toBe(403);
    expect((await ctx.request("PATCH", `/api/v1/companies/${companyId}/members/${colleague.userId}`, { role: "member" }, as(owner))).status).toBe(200);
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/goals`, { title: "A goal" }, as(colleague.cookie))).status).toBe(201);
  });

  /** An unrecoverable state refused rather than a recovery path nobody will test. */
  it("refuses to demote or remove the last owner", async () => {
    const [me] = await ctx.db.select({ userId: companyMembers.userId }).from(companyMembers).where(eq(companyMembers.companyId, companyId));
    const demote = await ctx.request("PATCH", `/api/v1/companies/${companyId}/members/${me?.userId}`, { role: "member" }, as(owner));
    expect(demote.status).toBe(409);
    expect((await demote.json()).error.code).toBe("last_owner");
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/members/${me?.userId}/archive`, undefined, as(owner))).status).toBe(409);
  });

  /**
   * Reads are `company:read` for everybody, deliberately: a role that can see the company can see all of it,
   * and confidentiality below company level is a known gap rather than something this adds. So the grant is
   * tested against a write, which is where capabilities actually bite.
   */
  it("grants one capability without promoting, and the grant is visible in the listing", async () => {
    const colleague = await joinAs("member", "member@example.com");
    const write = () => ctx.request("PUT", `/api/v1/companies/${companyId}/secrets/openai_api_key`, { value: "sk-not-a-real-key", description: "" }, as(colleague.cookie));
    expect((await write()).status).toBe(403);
    const granted = await ctx.request("PATCH", `/api/v1/companies/${companyId}/members/${colleague.userId}/grants`, { grants: ["secrets:write"] }, as(owner));
    expect(granted.status).toBe(200);
    expect((await granted.json()).items.find((row: { userId: string }) => row.userId === colleague.userId).grants).toEqual(["secrets:write"]);
    expect((await write()).status).not.toBe(403);
  });

  it("does not let a member manage members", async () => {
    const colleague = await joinAs("member", "member@example.com");
    const res = await ctx.request("PATCH", `/api/v1/companies/${companyId}/members/${colleague.userId}`, { role: "admin" }, as(colleague.cookie));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("missing_capability");
  });

  it("shows a profile by handle, and never an email address", async () => {
    const colleague = await joinAs("member", "dana@example.com");
    const [row] = await ctx.db.select({ slug: users.slug }).from(users).where(eq(users.id, colleague.userId));
    const res = await ctx.request("GET", `/api/v1/companies/${companyId}/users/${row?.slug}/profile`, undefined, as(owner));
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toContain("dana@example.com");
  });
});

describe("invites", () => {
  it("returns the token once, on create, and never in a listing", async () => {
    const created = await (await ctx.request("POST", `/api/v1/companies/${companyId}/invites`, { email: "new@example.com", role: "member" }, as(owner))).json();
    expect(created.token).toMatch(/^[0-9a-f]{48}$/);
    const listed = await (await ctx.request("GET", `/api/v1/companies/${companyId}/invites`, undefined, as(owner))).json();
    expect(JSON.stringify(listed)).not.toContain(created.token);
  });

  it("stores the token as a hash, so the database is not a list of working links", async () => {
    const created = await (await ctx.request("POST", `/api/v1/companies/${companyId}/invites`, { email: "new@example.com" }, as(owner))).json();
    const [row] = await ctx.db.select().from(invites);
    expect(row?.tokenHash).not.toBe(created.token);
    expect(row?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("shows the holder the company and who invited them, and nothing about its contents", async () => {
    const created = await (await ctx.request("POST", `/api/v1/companies/${companyId}/invites`, { email: "new@example.com" }, as(owner))).json();
    const landing = await (await ctx.request("GET", `/api/v1/invites/${created.token}`)).json();
    expect(landing).toMatchObject({ companyName: "Acme", invitedBy: "Chris", role: "member", emailHasAccount: false });
    expect(Object.keys(landing).sort()).toEqual(["companyName", "companySlug", "email", "emailHasAccount", "invitedBy", "role", "type"]);
  });

  it("accepts, creates the account, joins the company, and signs them in — one step, not three", async () => {
    const created = await (await ctx.request("POST", `/api/v1/companies/${companyId}/invites`, { email: "new@example.com", role: "operator" }, as(owner))).json();
    const res = await ctx.request("POST", `/api/v1/invites/${created.token}/accept`, { displayName: "New Person", password: "another-long-password" });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("hos_session=");
    const cookie = cookieFrom(res);
    const members = await (await ctx.request("GET", `/api/v1/companies/${companyId}/members`, undefined, as(cookie))).json();
    expect(members.items.find((row: { email: string }) => row.email === "new@example.com")).toMatchObject({ role: "operator" });
  });

  it("is single use", async () => {
    const created = await (await ctx.request("POST", `/api/v1/companies/${companyId}/invites`, { email: "new@example.com" }, as(owner))).json();
    await ctx.request("POST", `/api/v1/invites/${created.token}/accept`, { displayName: "New", password: "another-long-password" });
    const again = await ctx.request("POST", `/api/v1/invites/${created.token}/accept`, { displayName: "Again", password: "another-long-password" });
    expect(again.status).toBe(410);
  });

  it("stops working when withdrawn, and when expired", async () => {
    const created = await (await ctx.request("POST", `/api/v1/companies/${companyId}/invites`, { email: "a@example.com" }, as(owner))).json();
    expect((await ctx.request("POST", `/api/v1/invites/${created.invite.id}/revoke`, undefined, as(owner))).status).toBe(204);
    expect((await ctx.request("GET", `/api/v1/invites/${created.token}`)).status).toBe(410);

    const second = await (await ctx.request("POST", `/api/v1/companies/${companyId}/invites`, { email: "b@example.com" }, as(owner))).json();
    await ctx.db.update(invites).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(invites.id, second.invite.id));
    expect((await ctx.request("GET", `/api/v1/invites/${second.token}`)).status).toBe(410);
  });

  it("refuses a token nobody minted", async () => {
    expect((await ctx.request("GET", `/api/v1/invites/${"0".repeat(48)}`)).status).toBe(404);
  });

  it("does not let a member invite", async () => {
    const colleague = await joinAs("member", "member@example.com");
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/invites`, { email: "x@example.com" }, as(colleague.cookie))).status).toBe(403);
  });
});

describe("join requests", () => {
  it("queues a request and lets an owner approve it into a membership", async () => {
    const outsider = newId();
    await ctx.db.insert(users).values({ id: outsider, slug: "outsider", displayName: "Outsider", email: "outsider@example.com", avatarSeed: outsider });
    // Signed in but not a member: the only route an outsider may call on this company.
    const invite = await (await ctx.request("POST", `/api/v1/companies/${companyId}/invites`, { email: "throwaway@example.com" }, as(owner))).json();
    expect(invite.token).toBeDefined();
    const theirCookie = await signInAsNewUser("outsider2@example.com");
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/join-requests`, { kind: "human", note: "please" }, as(theirCookie.cookie))).status).toBe(204);
    const queue = await (await ctx.request("GET", `/api/v1/companies/${companyId}/join-requests`, undefined, as(owner))).json();
    expect(queue.items).toHaveLength(1);
    expect(queue.items[0]).toMatchObject({ kind: "human", note: "please", status: "pending" });
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/join-requests/${queue.items[0].id}/approve`, { role: "member" }, as(owner))).status).toBe(204);
    const members = await (await ctx.request("GET", `/api/v1/companies/${companyId}/members`, undefined, as(owner))).json();
    expect(members.items.some((row: { email: string }) => row.email === "outsider2@example.com")).toBe(true);
  });

  it("refuses a second open request from the same person", async () => {
    const them = await signInAsNewUser("twice@example.com");
    await ctx.request("POST", `/api/v1/companies/${companyId}/join-requests`, { kind: "human", note: "" }, as(them.cookie));
    expect((await ctx.request("POST", `/api/v1/companies/${companyId}/join-requests`, { kind: "human", note: "" }, as(them.cookie))).status).toBe(409);
  });
});

describe("keys that act as a person", () => {
  it("returns the token once and lists only its last four", async () => {
    const created = await (await ctx.request("POST", "/api/v1/board-api-keys", { name: "laptop", companyId: null }, as(owner))).json();
    expect(created.token).toMatch(/^hos_bk_[0-9a-f]{32}$/);
    const listed = await (await ctx.request("GET", "/api/v1/board-api-keys", undefined, as(owner))).json();
    expect(listed.items[0]).toMatchObject({ name: "laptop", lastFour: created.token.slice(-4) });
    expect(JSON.stringify(listed)).not.toContain(created.token);
  });

  it("revokes, and a revoked key disappears from the listing", async () => {
    const created = await (await ctx.request("POST", "/api/v1/board-api-keys", { name: "laptop", companyId: null }, as(owner))).json();
    expect((await ctx.request("DELETE", `/api/v1/board-api-keys/${created.key.id}`, undefined, as(owner))).status).toBe(204);
    expect((await (await ctx.request("GET", "/api/v1/board-api-keys", undefined, as(owner))).json()).items).toEqual([]);
  });

  it("does not let one person revoke another person's key", async () => {
    const created = await (await ctx.request("POST", "/api/v1/board-api-keys", { name: "mine", companyId: null }, as(owner))).json();
    const them = await signInAsNewUser("thief@example.com");
    expect((await ctx.request("DELETE", `/api/v1/board-api-keys/${created.key.id}`, undefined, as(them.cookie))).status).toBe(404);
  });
});

describe("device login", () => {
  it("hands a terminal a session only after a person approves, and only once", async () => {
    const started = await (await ctx.request("POST", "/api/v1/cli-auth/challenges", { label: "my laptop" })).json();
    expect(started.challenge.userCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(started.deviceCode).toMatch(/^[0-9a-f]{64}$/);

    // Polling before approval tells the terminal to keep waiting, and hands over nothing.
    const waiting = await (await ctx.request("POST", "/api/v1/cli-auth/collect", { deviceCode: started.deviceCode })).json();
    expect(waiting).toMatchObject({ status: "pending", token: null });

    expect((await ctx.request("POST", `/api/v1/cli-auth/challenges/${started.challenge.userCode}/approve`, undefined, as(owner))).status).toBe(204);
    const collected = await (await ctx.request("POST", "/api/v1/cli-auth/collect", { deviceCode: started.deviceCode })).json();
    expect(collected.status).toBe("approved");
    expect(collected.token).toMatch(/^hos_se_[0-9a-f]{64}$/);
    expect(collected.user.email).toBe("chris@example.com");
    // That token is a working session.
    expect((await ctx.request("GET", "/api/v1/companies", undefined, { cookie: `hos_session=${collected.token}` })).status).toBe(200);

    // And a second collection gets nothing: the row is already spent.
    const again = await (await ctx.request("POST", "/api/v1/cli-auth/collect", { deviceCode: started.deviceCode })).json();
    expect(again).toMatchObject({ status: "collected", token: null });
  });

  it("never shows the short code to anyone who did not start the login, and never the device code to a browser", async () => {
    const started = await (await ctx.request("POST", "/api/v1/cli-auth/challenges", { label: "x" })).json();
    // The browser-facing approve route takes the short code; nothing anywhere returns the device code again.
    const approved = await ctx.request("POST", `/api/v1/cli-auth/challenges/${started.challenge.userCode}/approve`, undefined, as(owner));
    expect(approved.status).toBe(204);
    expect(await approved.text()).toBe("");
  });

  it("refuses a device code nobody minted, without saying so differently", async () => {
    const res = await (await ctx.request("POST", "/api/v1/cli-auth/collect", { deviceCode: "0".repeat(64) })).json();
    expect(res).toMatchObject({ status: "expired", token: null, user: null });
  });
});

describe("instance administration", () => {
  it("is not implied by owning a company", async () => {
    const colleague = await joinAs("owner", "coowner@example.com");
    expect((await ctx.request("GET", "/api/v1/admin/users", undefined, as(colleague.cookie))).status).toBe(403);
  });

  it("promotes and demotes, and refuses to leave the instance with none", async () => {
    const colleague = await joinAs("member", "second@example.com");
    expect((await ctx.request("POST", `/api/v1/admin/users/${colleague.userId}/promote`, undefined, as(owner))).status).toBe(204);
    expect((await ctx.request("GET", "/api/v1/admin/users", undefined, as(colleague.cookie))).status).toBe(200);
    expect((await ctx.request("POST", `/api/v1/admin/users/${colleague.userId}/demote`, undefined, as(owner))).status).toBe(204);
    expect((await ctx.request("GET", "/api/v1/admin/users", undefined, as(colleague.cookie))).status).toBe(403);
    const me = await (await ctx.request("GET", "/api/v1/admin/users", undefined, as(owner))).json();
    const admin = me.items.find((row: { isInstanceAdmin: boolean }) => row.isInstanceAdmin);
    const res = await ctx.request("POST", `/api/v1/admin/users/${admin.userId}/demote`, undefined, as(owner));
    expect(res.status).toBe(409);
  });

  it("sets which companies somebody can reach, and removing access takes effect immediately", async () => {
    const colleague = await joinAs("member", "moved@example.com");
    const res = await ctx.request("PUT", `/api/v1/admin/users/${colleague.userId}/company-access`, { entries: [{ companyId, role: null }] }, as(owner));
    expect(res.status).toBe(200);
    expect((await res.json()).items.find((row: { companyId: string }) => row.companyId === companyId).role).toBeNull();
    expect((await ctx.request("GET", `/api/v1/companies/${companyId}/members`, undefined, as(colleague.cookie))).status).toBe(403);
  });
});

/** A new signed-in person who is not a member of anything. */
async function signInAsNewUser(email: string): Promise<{ cookie: string; userId: string }> {
  const id = newId();
  await ctx.db.insert(users).values({ id, slug: `u-${id.slice(0, 8)}`, displayName: email.split("@")[0] ?? "Someone", email, avatarSeed: id });
  const { createAuthService } = await import("../services/auth");
  const service = createAuthService({ db: ctx.db, publicUrl: "http://localhost" });
  // Their password is set directly: there is no sign-up route, by design — an account is made by invitation.
  const { setPassword } = await import("../repos/auth-sessions");
  const { hashPassword } = await import("../auth/passwords");
  await setPassword(ctx.db, id, await hashPassword("yet-another-long-password"), new Date());
  const res = await ctx.request("POST", "/api/v1/auth/sign-in", { email, password: "yet-another-long-password" });
  expect(res.status, `sign-in for ${email}`).toBe(200);
  void service;
  return { cookie: cookieFrom(res), userId: id };
}
