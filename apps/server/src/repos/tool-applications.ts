import { and, asc, eq, type SQL } from "drizzle-orm";
import { toolApplications, type Executor } from "@hindsight-os/db";

export type ToolApplicationRow = typeof toolApplications.$inferSelect;
export type NewToolApplicationRow = typeof toolApplications.$inferInsert;

export async function insertApplication(tx: Executor, row: NewToolApplicationRow): Promise<ToolApplicationRow> {
  const [inserted] = await tx.insert(toolApplications).values(row).returning();
  if (!inserted) throw new Error("insert into tool_applications returned no row");
  return inserted;
}

/** Ordered by key, so two runs of the same request read the same and the Apps page never reshuffles. */
export async function listApplications(db: Executor, companyId: string, status?: string | undefined): Promise<ToolApplicationRow[]> {
  const where: SQL[] = [eq(toolApplications.companyId, companyId)];
  if (status) where.push(eq(toolApplications.status, status));
  return db
    .select()
    .from(toolApplications)
    .where(and(...where))
    .orderBy(asc(toolApplications.key));
}

export async function findApplication(db: Executor, companyId: string, id: string): Promise<ToolApplicationRow | null> {
  const [row] = await db
    .select()
    .from(toolApplications)
    .where(and(eq(toolApplications.companyId, companyId), eq(toolApplications.id, id)))
    .limit(1);
  return row ?? null;
}

/** The 409 guard on create: the unique index would raise, but a named conflict reads better than a constraint. */
export async function findApplicationByKey(db: Executor, companyId: string, key: string): Promise<ToolApplicationRow | null> {
  const [row] = await db
    .select()
    .from(toolApplications)
    .where(and(eq(toolApplications.companyId, companyId), eq(toolApplications.key, key)))
    .limit(1);
  return row ?? null;
}

export async function updateApplication(tx: Executor, companyId: string, id: string, patch: Partial<NewToolApplicationRow>): Promise<ToolApplicationRow | null> {
  const [row] = await tx
    .update(toolApplications)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(toolApplications.companyId, companyId), eq(toolApplications.id, id)))
    .returning();
  return row ?? null;
}

export async function deleteApplication(tx: Executor, companyId: string, id: string): Promise<boolean> {
  const rows = await tx
    .delete(toolApplications)
    .where(and(eq(toolApplications.companyId, companyId), eq(toolApplications.id, id)))
    .returning({ id: toolApplications.id });
  return rows.length > 0;
}
