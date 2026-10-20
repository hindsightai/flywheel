import { and, asc, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import { toolProfileBindings, toolProfileEntries, toolProfiles, type Executor } from "@hindsight-os/db";

export type ToolProfileRow = typeof toolProfiles.$inferSelect;
export type NewToolProfileRow = typeof toolProfiles.$inferInsert;
export type ToolProfileEntryRow = typeof toolProfileEntries.$inferSelect;
export type NewToolProfileEntryRow = typeof toolProfileEntries.$inferInsert;
export type ToolProfileBindingRow = typeof toolProfileBindings.$inferSelect;
export type NewToolProfileBindingRow = typeof toolProfileBindings.$inferInsert;

// ---- Profiles ----

export async function insertProfile(tx: Executor, row: NewToolProfileRow): Promise<ToolProfileRow> {
  const [inserted] = await tx.insert(toolProfiles).values(row).returning();
  if (!inserted) throw new Error("insert into tool_profiles returned no row");
  return inserted;
}

/** By key, which is the only ordering a reader of the Tools page can predict. */
export async function listProfiles(db: Executor, companyId: string): Promise<ToolProfileRow[]> {
  return db.select().from(toolProfiles).where(eq(toolProfiles.companyId, companyId)).orderBy(asc(toolProfiles.key));
}

export async function findProfile(db: Executor, companyId: string, id: string): Promise<ToolProfileRow | null> {
  const [row] = await db
    .select()
    .from(toolProfiles)
    .where(and(eq(toolProfiles.companyId, companyId), eq(toolProfiles.id, id)))
    .limit(1);
  return row ?? null;
}

export async function findProfileByKey(db: Executor, companyId: string, key: string): Promise<ToolProfileRow | null> {
  const [row] = await db
    .select()
    .from(toolProfiles)
    .where(and(eq(toolProfiles.companyId, companyId), eq(toolProfiles.key, key)))
    .limit(1);
  return row ?? null;
}

/** The keys already taken, so `duplicate` can pick the first free `-copy` without a query per candidate. */
export async function takenKeys(db: Executor, companyId: string): Promise<string[]> {
  const rows = await db.select({ key: toolProfiles.key }).from(toolProfiles).where(eq(toolProfiles.companyId, companyId));
  return rows.map((r) => r.key);
}

export async function updateProfile(tx: Executor, companyId: string, id: string, patch: Partial<NewToolProfileRow>): Promise<ToolProfileRow | null> {
  const [row] = await tx
    .update(toolProfiles)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(toolProfiles.companyId, companyId), eq(toolProfiles.id, id)))
    .returning();
  return row ?? null;
}

/** The entries and the bindings go with it: both tables cascade on `profile_id`. */
export async function deleteProfile(tx: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await tx
    .delete(toolProfiles)
    .where(and(eq(toolProfiles.companyId, companyId), eq(toolProfiles.id, id)))
    .returning({ id: toolProfiles.id });
  return rows.length > 0;
}

// ---- Entries: one rule each ----

export async function insertEntry(tx: Executor, row: NewToolProfileEntryRow): Promise<ToolProfileEntryRow> {
  const [inserted] = await tx.insert(toolProfileEntries).values(row).returning();
  if (!inserted) throw new Error("insert into tool_profile_entries returned no row");
  return inserted;
}

/** Oldest first: a profile reads as the order the operator wrote it in. */
export async function listEntries(db: Executor, companyId: string, profileIds: readonly string[]): Promise<ToolProfileEntryRow[]> {
  if (profileIds.length === 0) return [];
  return db
    .select()
    .from(toolProfileEntries)
    .where(and(eq(toolProfileEntries.companyId, companyId), inArray(toolProfileEntries.profileId, [...profileIds])))
    .orderBy(asc(toolProfileEntries.createdAt), asc(toolProfileEntries.id));
}

export async function deleteEntry(tx: Executor, companyId: string, profileId: string, entryId: string): Promise<boolean> {
  const rows = await tx
    .delete(toolProfileEntries)
    .where(and(eq(toolProfileEntries.companyId, companyId), eq(toolProfileEntries.profileId, profileId), eq(toolProfileEntries.id, entryId)))
    .returning({ id: toolProfileEntries.id });
  return rows.length > 0;
}

// ---- Bindings: who the profile applies to ----

export async function insertBinding(tx: Executor, row: NewToolProfileBindingRow): Promise<ToolProfileBindingRow> {
  const [inserted] = await tx.insert(toolProfileBindings).values(row).returning();
  if (!inserted) throw new Error("insert into tool_profile_bindings returned no row");
  return inserted;
}

export async function listBindings(db: Executor, companyId: string, profileIds: readonly string[]): Promise<ToolProfileBindingRow[]> {
  if (profileIds.length === 0) return [];
  return db
    .select()
    .from(toolProfileBindings)
    .where(and(eq(toolProfileBindings.companyId, companyId), inArray(toolProfileBindings.profileId, [...profileIds])))
    .orderBy(asc(toolProfileBindings.priority), asc(toolProfileBindings.createdAt), asc(toolProfileBindings.id));
}

export async function findBindingFor(db: Executor, companyId: string, profileId: string, targetType: string, targetId: string | null): Promise<ToolProfileBindingRow | null> {
  const [row] = await db
    .select()
    .from(toolProfileBindings)
    .where(
      and(
        eq(toolProfileBindings.companyId, companyId),
        eq(toolProfileBindings.profileId, profileId),
        eq(toolProfileBindings.targetType, targetType),
        targetId === null ? isNull(toolProfileBindings.targetId) : eq(toolProfileBindings.targetId, targetId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function deleteBinding(tx: Executor, companyId: string, profileId: string, bindingId: string): Promise<boolean> {
  const rows = await tx
    .delete(toolProfileBindings)
    .where(and(eq(toolProfileBindings.companyId, companyId), eq(toolProfileBindings.profileId, profileId), eq(toolProfileBindings.id, bindingId)))
    .returning({ id: toolProfileBindings.id });
  return rows.length > 0;
}

/**
 * Every binding that reaches this agent: the company's, the agent's own, and one per project it is working in.
 * In binding priority then creation order, which is the order `effectiveProfiles` hands to the decision.
 */
export async function listBindingsForAgent(db: Executor, companyId: string, agentId: string, projectIds: readonly string[]): Promise<ToolProfileBindingRow[]> {
  const reaches: SQL[] = [
    and(eq(toolProfileBindings.targetType, "company"), isNull(toolProfileBindings.targetId))!,
    and(eq(toolProfileBindings.targetType, "agent"), eq(toolProfileBindings.targetId, agentId))!,
  ];
  if (projectIds.length > 0) reaches.push(and(eq(toolProfileBindings.targetType, "project"), inArray(toolProfileBindings.targetId, [...projectIds]))!);
  return db
    .select()
    .from(toolProfileBindings)
    .where(and(eq(toolProfileBindings.companyId, companyId), or(...reaches)))
    .orderBy(asc(toolProfileBindings.priority), asc(toolProfileBindings.createdAt), asc(toolProfileBindings.id));
}

/** The agents a profile is bound to directly — the ones an entry added now would widen. */
export async function agentIdsBoundTo(db: Executor, companyId: string, profileId: string): Promise<string[]> {
  const rows = await db
    .select({ targetId: toolProfileBindings.targetId })
    .from(toolProfileBindings)
    .where(and(eq(toolProfileBindings.companyId, companyId), eq(toolProfileBindings.profileId, profileId), eq(toolProfileBindings.targetType, "agent")));
  return rows.flatMap((r) => (r.targetId ? [r.targetId] : []));
}
