import { and, asc, eq } from "drizzle-orm";
import { userSecretDefinitions, type Executor } from "@hindsight-os/db";

export type UserSecretDefinitionRow = typeof userSecretDefinitions.$inferSelect;
export type NewUserSecretDefinitionRow = typeof userSecretDefinitions.$inferInsert;

export async function insertDefinition(tx: Executor, row: NewUserSecretDefinitionRow): Promise<UserSecretDefinitionRow> {
  const [inserted] = await tx.insert(userSecretDefinitions).values(row).returning();
  if (!inserted) throw new Error("insert into user_secret_definitions returned no row");
  return inserted;
}

/** Only what is still declared: an archived definition is a question nobody is asked any more. */
export async function listDefinitions(db: Executor, companyId: string): Promise<UserSecretDefinitionRow[]> {
  return db
    .select()
    .from(userSecretDefinitions)
    .where(and(eq(userSecretDefinitions.companyId, companyId), eq(userSecretDefinitions.status, "active")))
    .orderBy(asc(userSecretDefinitions.key));
}

export async function findDefinitionByKey(db: Executor, companyId: string, key: string): Promise<UserSecretDefinitionRow | null> {
  const [row] = await db
    .select()
    .from(userSecretDefinitions)
    .where(and(eq(userSecretDefinitions.companyId, companyId), eq(userSecretDefinitions.key, key)))
    .limit(1);
  return row ?? null;
}

/** Archived, never deleted: a member's stored value keeps pointing at the declaration that asked for it. */
export async function archiveDefinition(tx: Executor, companyId: string, key: string): Promise<boolean> {
  const rows = await tx
    .update(userSecretDefinitions)
    .set({ status: "archived", updatedAt: new Date() })
    .where(and(eq(userSecretDefinitions.companyId, companyId), eq(userSecretDefinitions.key, key), eq(userSecretDefinitions.status, "active")))
    .returning({ id: userSecretDefinitions.id });
  return rows.length > 0;
}
