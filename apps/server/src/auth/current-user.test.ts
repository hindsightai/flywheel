import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { newId, sessions, userCredentials, users } from "@hindsight-os/db";
import { UnauthorizedError } from "../errors";
import { createTestContext, type TestContext } from "../test/harness";
import { sessionResolver } from "./current-user";
import { SESSION_COOKIE, generateSessionToken } from "./session-tokens";

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
beforeEach(async () => {
  await ctx.reset();
});

/** A Hono context is a large object; the resolver reads exactly two things off one, so the test provides two. */
function request(cookie?: string) {
  const variables = new Map<string, unknown>();
  return {
    req: { header: (name: string) => (name.toLowerCase() === "cookie" ? cookie : undefined) },
    set: (key: string, value: unknown) => variables.set(key, value),
    get: (key: string) => variables.get(key),
  } as never;
}

/** Claiming the instance is exactly "one person has a password" — there is no other switch. */
async function claim(): Promise<string> {
  const id = newId();
  await ctx.db.insert(users).values({ id, slug: `claimer-${id.slice(0, 8)}`, displayName: "Claimer", email: `claimer-${id.slice(0, 8)}@example.com`, avatarSeed: id });
  await ctx.db.insert(userCredentials).values({ userId: id, passwordHash: "scrypt$32768$8$1$c2FsdA$aGFzaA" });
  return id;
}

async function session(userId: string, { expiresAt = new Date(Date.now() + 60_000), revokedAt = null as Date | null } = {}): Promise<string> {
  const { token, tokenHash } = generateSessionToken();
  await ctx.db.insert(sessions).values({ id: newId(), userId, tokenHash, expiresAt, revokedAt });
  return token;
}

describe("the acting user", () => {
  it("is the seeded operator while nobody has claimed the instance, with no credential presented", async () => {
    await expect(sessionResolver(ctx.db)(request())).resolves.toMatchObject({ id: ctx.operator.id });
  });

  it("stops being the operator the moment somebody has a password, with no restart", async () => {
    // One resolver instance across the change: a cached "unclaimed" would leave the door open until a restart.
    const resolve = sessionResolver(ctx.db);
    await expect(resolve(request())).resolves.toMatchObject({ id: ctx.operator.id });
    await claim();
    await expect(resolve(request())).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("resolves the user behind a live session cookie", async () => {
    const userId = await claim();
    const token = await session(userId);
    await expect(sessionResolver(ctx.db)(request(`${SESSION_COOKIE}=${token}`))).resolves.toMatchObject({ id: userId });
  });

  it("refuses an expired session rather than falling back to the operator", async () => {
    const userId = await claim();
    const token = await session(userId, { expiresAt: new Date(Date.now() - 1000) });
    await expect(sessionResolver(ctx.db)(request(`${SESSION_COOKIE}=${token}`))).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("refuses a revoked session rather than falling back to the operator", async () => {
    const userId = await claim();
    const token = await session(userId, { revokedAt: new Date() });
    await expect(sessionResolver(ctx.db)(request(`${SESSION_COOKIE}=${token}`))).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("refuses a session belonging to an archived person, so archiving is not a suggestion", async () => {
    const userId = await claim();
    const token = await session(userId);
    await ctx.db.update(users).set({ archivedAt: new Date() }).where(eq(users.id, userId));
    await expect(sessionResolver(ctx.db)(request(`${SESSION_COOKIE}=${token}`))).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("refuses a token that was never minted, and one that is a near miss of a real one", async () => {
    const userId = await claim();
    const token = await session(userId);
    const resolve = sessionResolver(ctx.db);
    await expect(resolve(request(`${SESSION_COOKIE}=hos_se_${"0".repeat(64)}`))).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(resolve(request(`${SESSION_COOKIE}=${token.slice(0, -1)}`))).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("records that the session was used, so a device list can say when", async () => {
    const userId = await claim();
    const token = await session(userId);
    await sessionResolver(ctx.db)(request(`${SESSION_COOKIE}=${token}`));
    const [row] = await ctx.db.select({ lastSeenAt: sessions.lastSeenAt }).from(sessions).where(eq(sessions.userId, userId));
    expect(row?.lastSeenAt).toBeInstanceOf(Date);
  });
});
