import { asc, eq, inArray, isNull } from "drizzle-orm";
import { users, type Executor } from "@hindsight-os/db";
import type { UpdateProfileRequest, User } from "@hindsight-os/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError } from "../errors";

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
 * The display names of the users named, by id, in one query. Work may be owned by people as well as agents, and
 * a reader of a whole list cannot look an owner up a row at a time.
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

/** Every person who is not archived, oldest first. The TENANCY slot decides who has a role in an organization. */
export async function listActiveUsers(db: Executor): Promise<User[]> {
  const rows = await db.select().from(users).where(isNull(users.archivedAt)).orderBy(asc(users.createdAt), asc(users.id));
  return rows.map(toUser);
}

export async function findUserBySlug(db: Executor, slug: string): Promise<User | null> {
  const [row] = await db.select().from(users).where(eq(users.slug, slug)).limit(1);
  return row ? toUser(row) : null;
}

/** A rename here renames the person on every screen: screens and prompts read the row when they render. */
export async function updateProfile(db: Executor, user: User, input: UpdateProfileRequest): Promise<User> {
  const changes: Partial<typeof users.$inferInsert> = {};
  if (input.displayName !== undefined) changes.displayName = input.displayName;
  if (input.slug !== undefined) changes.slug = input.slug;
  if (input.title !== undefined) changes.title = input.title;
  if (input.bio !== undefined) changes.bio = input.bio;
  if (input.timezone !== undefined) changes.timezone = input.timezone;
  if (Object.keys(changes).length === 0) return user;
  try {
    const [row] = await db.update(users).set(changes).where(eq(users.id, user.id)).returning();
    if (!row) throw new NotFoundError("User not found");
    return toUser(row);
  } catch (err) {
    if (isUniqueViolation(err)) throw new ConflictError("That handle is already taken", { field: "slug" });
    throw err;
  }
}
