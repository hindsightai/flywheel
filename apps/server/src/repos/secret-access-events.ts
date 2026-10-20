import { and, desc, eq } from "drizzle-orm";
import { secretAccessEvents, type Executor } from "@hindsight-os/db";

export type SecretAccessEventRow = typeof secretAccessEvents.$inferSelect;
export type NewSecretAccessEventRow = typeof secretAccessEvents.$inferInsert;

export async function insertAccessEvent(tx: Executor, row: NewSecretAccessEventRow): Promise<SecretAccessEventRow> {
  const [inserted] = await tx.insert(secretAccessEvents).values(row).returning();
  if (!inserted) throw new Error("insert into secret_access_events returned no row");
  return inserted;
}

/** The usage trail, newest first. There is no column here that can carry a value, so there is nothing to redact. */
export async function listAccessEvents(db: Executor, companyId: string, filter: { key?: string | undefined; limit: number }): Promise<SecretAccessEventRow[]> {
  const where = filter.key ? and(eq(secretAccessEvents.companyId, companyId), eq(secretAccessEvents.key, filter.key)) : eq(secretAccessEvents.companyId, companyId);
  return db.select().from(secretAccessEvents).where(where).orderBy(desc(secretAccessEvents.createdAt)).limit(filter.limit);
}
