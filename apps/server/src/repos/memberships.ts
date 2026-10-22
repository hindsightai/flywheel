import { and, asc, eq } from "drizzle-orm";
import { companyMembers, principalPermissionGrants, users, type Executor } from "@hindsight-os/db";
import type { MemberRole } from "@hindsight-os/shared";

export interface MemberStanding {
  role: MemberRole;
  grants: string[];
}

export interface MemberListing {
  userId: string;
  slug: string;
  displayName: string;
  email: string | null;
  avatarSeed: string;
  title: string;
  role: MemberRole;
  grants: string[];
  archivedAt: string | null;
  createdAt: string;
}

/**
 * One person's standing in one company: their role and anything granted to them personally.
 *
 * Returns null for a non-member rather than an empty standing, because "member with nothing" and "not a member
 * at all" are different answers and only the caller knows which one deserves a 403 and which a 404.
 */
export async function findStanding(db: Executor, companyId: string, userId: string): Promise<MemberStanding | null> {
  const [member] = await db
    .select({ role: companyMembers.role })
    .from(companyMembers)
    .where(and(eq(companyMembers.companyId, companyId), eq(companyMembers.userId, userId)))
    .limit(1);
  if (!member) return null;
  const grants = await db
    .select({ capability: principalPermissionGrants.capability })
    .from(principalPermissionGrants)
    .where(and(eq(principalPermissionGrants.companyId, companyId), eq(principalPermissionGrants.userId, userId)));
  return { role: member.role, grants: grants.map((row) => row.capability) };
}

export async function listMembers(db: Executor, companyId: string): Promise<MemberListing[]> {
  const rows = await db
    .select({ user: users, role: companyMembers.role })
    .from(companyMembers)
    .innerJoin(users, eq(users.id, companyMembers.userId))
    .where(eq(companyMembers.companyId, companyId))
    .orderBy(asc(users.displayName));
  const grants = await db
    .select({ userId: principalPermissionGrants.userId, capability: principalPermissionGrants.capability })
    .from(principalPermissionGrants)
    .where(eq(principalPermissionGrants.companyId, companyId));
  const byUser = new Map<string, string[]>();
  for (const grant of grants) byUser.set(grant.userId, [...(byUser.get(grant.userId) ?? []), grant.capability]);
  return rows.map((row) => ({
    userId: row.user.id,
    slug: row.user.slug,
    displayName: row.user.displayName,
    email: row.user.email,
    avatarSeed: row.user.avatarSeed,
    title: row.user.title,
    role: row.role,
    grants: (byUser.get(row.user.id) ?? []).sort(),
    archivedAt: row.user.archivedAt?.toISOString() ?? null,
    createdAt: row.user.createdAt.toISOString(),
  }));
}

export async function setRole(db: Executor, companyId: string, userId: string, role: MemberRole): Promise<boolean> {
  const updated = await db
    .update(companyMembers)
    .set({ role })
    .where(and(eq(companyMembers.companyId, companyId), eq(companyMembers.userId, userId)))
    .returning({ userId: companyMembers.userId });
  return updated.length > 0;
}

/** Replaces the whole grant set in one transaction-safe pair, because a partial update is a partial authority. */
export async function replaceGrants(db: Executor, companyId: string, userId: string, capabilities: readonly string[], grantedByUserId: string | null, newId: () => string): Promise<void> {
  await db.delete(principalPermissionGrants).where(and(eq(principalPermissionGrants.companyId, companyId), eq(principalPermissionGrants.userId, userId)));
  if (capabilities.length === 0) return;
  await db.insert(principalPermissionGrants).values(
    [...new Set(capabilities)].map((capability) => ({ id: newId(), companyId, userId, capability, grantedByUserId })),
  );
}

export async function countOwners(db: Executor, companyId: string): Promise<number> {
  const rows = await db
    .select({ userId: companyMembers.userId })
    .from(companyMembers)
    .innerJoin(users, eq(users.id, companyMembers.userId))
    .where(and(eq(companyMembers.companyId, companyId), eq(companyMembers.role, "owner")));
  return rows.length;
}
