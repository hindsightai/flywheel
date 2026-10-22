import { and, asc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { instanceUserRoles, sessions, userCredentials, users, type Executor } from "@hindsight-os/db";
import type { User } from "@hindsight-os/shared";
import { toUser } from "./users";

export interface SessionRecord {
  id: string;
  userId: string;
  expiresAt: Date;
  lastSeenAt: Date | null;
  userAgent: string | null;
  createdAt: Date;
}

export interface CreateSession {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  userAgent?: string | null;
  createdIp?: string | null;
}

export async function createSession(db: Executor, input: CreateSession): Promise<void> {
  await db.insert(sessions).values({
    id: input.id,
    userId: input.userId,
    tokenHash: input.tokenHash,
    expiresAt: input.expiresAt,
    userAgent: input.userAgent ?? null,
    createdIp: input.createdIp ?? null,
  });
}

/**
 * The user behind a presented token, or null.
 *
 * Three conditions, all in the query rather than in a branch afterwards: the hash matches, the session has not
 * been revoked, and it has not expired. Checking them in SQL is not an optimisation — it is what keeps "a
 * revoked session resolves to nobody" from depending on somebody remembering to write the `if`.
 *
 * An archived user resolves to nobody too. Archiving a person is how an operator removes them, and a live
 * session that outlived the archiving would make that act a suggestion.
 */
export async function findUserBySessionToken(db: Executor, tokenHash: string, now: Date): Promise<{ user: User; sessionId: string } | null> {
  const [row] = await db
    .select({ user: users, sessionId: sessions.id })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt), gt(sessions.expiresAt, now), isNull(users.archivedAt)))
    .limit(1);
  return row ? { user: toUser(row.user), sessionId: row.sessionId } : null;
}

/** Records that the session was used. Best-effort: a failure here must never fail the request it rode in on. */
export async function touchSession(db: Executor, sessionId: string, now: Date): Promise<void> {
  await db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, sessionId));
}

export async function revokeSession(db: Executor, sessionId: string, now: Date): Promise<void> {
  await db.update(sessions).set({ revokedAt: now }).where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
}

/** Every live session of one person, which is what a password change invalidates. */
export async function revokeAllSessionsForUser(db: Executor, userId: string, now: Date, except?: string): Promise<number> {
  const result = await db
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), except ? sql`${sessions.id} <> ${except}` : sql`true`))
    .returning({ id: sessions.id });
  return result.length;
}

export async function listSessionsForUser(db: Executor, userId: string, now: Date): Promise<SessionRecord[]> {
  return db
    .select({ id: sessions.id, userId: sessions.userId, expiresAt: sessions.expiresAt, lastSeenAt: sessions.lastSeenAt, userAgent: sessions.userAgent, createdAt: sessions.createdAt })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
    .orderBy(asc(sessions.createdAt));
}

/** Rows nobody can use any more. Deleted rather than kept: an expired session answers no question. */
export async function deleteExpiredSessions(db: Executor, now: Date): Promise<number> {
  const result = await db.delete(sessions).where(lt(sessions.expiresAt, now)).returning({ id: sessions.id });
  return result.length;
}

export async function findPasswordHash(db: Executor, userId: string): Promise<string | null> {
  const [row] = await db.select({ hash: userCredentials.passwordHash }).from(userCredentials).where(eq(userCredentials.userId, userId)).limit(1);
  return row?.hash ?? null;
}

export async function setPassword(db: Executor, userId: string, passwordHash: string, now: Date): Promise<void> {
  await db
    .insert(userCredentials)
    .values({ userId, passwordHash, passwordUpdatedAt: now })
    .onConflictDoUpdate({ target: userCredentials.userId, set: { passwordHash, passwordUpdatedAt: now } });
}

/**
 * Whether anybody can sign in yet.
 *
 * This is the switch between local mode and authenticated mode, and it is deliberately a fact about the data
 * rather than a setting: an instance is claimed the moment one person has a password, because that is the
 * moment leaving it open would be a hole. No configuration to forget, nothing to get wrong on a fresh install.
 */
export async function instanceIsClaimed(db: Executor): Promise<boolean> {
  const [row] = await db.select({ userId: userCredentials.userId }).from(userCredentials).limit(1);
  return row !== undefined;
}

export async function isInstanceAdmin(db: Executor, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ userId: instanceUserRoles.userId })
    .from(instanceUserRoles)
    .where(and(eq(instanceUserRoles.userId, userId), eq(instanceUserRoles.role, "instance_admin")))
    .limit(1);
  return row !== undefined;
}
