import { asc, eq, inArray } from "drizzle-orm";
import { companies, companyMembers, users, type Executor } from "@hindsight-os/db";
import type { Membership, User } from "@hindsight-os/shared";

type UserRow = typeof users.$inferSelect;

export function toUser(row: UserRow): User {
  return {
    id: row.id,
    slug: row.slug,
    displayName: row.displayName,
    email: row.email,
    avatarSeed: row.avatarSeed,
    title: row.title,
    bio: row.bio,
    timezone: row.timezone,
    lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function findUserById(db: Executor, id: string): Promise<User | null> {
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return row ? toUser(row) : null;
}

/**
 * The display names of the users named, by id, in one query. P10b: a goal tree may be owned by people as well as
 * agents, and a reader of the whole tree cannot look an owner up a node at a time.
 */
export async function listUserNames(db: Executor, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: users.id, displayName: users.displayName })
    .from(users)
    .where(inArray(users.id, [...ids]));
  return new Map(rows.map((row) => [row.id, row.displayName]));
}

/** The earliest user is the operator; local mode seeds exactly one. */
export async function findOperator(db: Executor): Promise<User | null> {
  const [row] = await db.select().from(users).orderBy(asc(users.createdAt), asc(users.id)).limit(1);
  return row ? toUser(row) : null;
}

export async function listMemberships(db: Executor, userId: string): Promise<Membership[]> {
  return db
    .select({
      companyId: companyMembers.companyId,
      companySlug: companies.slug,
      companyName: companies.name,
      role: companyMembers.role,
    })
    .from(companyMembers)
    .innerJoin(companies, eq(companies.id, companyMembers.companyId))
    .where(eq(companyMembers.userId, userId))
    .orderBy(asc(companies.name));
}
