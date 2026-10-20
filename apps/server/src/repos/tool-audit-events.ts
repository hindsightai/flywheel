import { and, desc, eq, type SQL } from "drizzle-orm";
import { toolAuditEvents, type Executor } from "@hindsight-os/db";

export type ToolAuditEventRow = typeof toolAuditEvents.$inferSelect;
export type NewToolAuditEventRow = typeof toolAuditEvents.$inferInsert;

/** The trail every decision leaves. Never a credential and never a command line: see the service that writes it. */
export async function insertAuditEvent(tx: Executor, row: NewToolAuditEventRow): Promise<ToolAuditEventRow> {
  const [inserted] = await tx.insert(toolAuditEvents).values(row).returning();
  if (!inserted) throw new Error("insert into tool_access_audit_events returned no row");
  return inserted;
}

/** Newest first, because the question a reader has is always "what just happened". */
export async function listAuditEvents(
  db: Executor,
  companyId: string,
  filter: { connectionId?: string | undefined; type?: string | undefined; invocationId?: string | undefined; limit?: number | undefined } = {},
): Promise<ToolAuditEventRow[]> {
  const where: SQL[] = [eq(toolAuditEvents.companyId, companyId)];
  if (filter.connectionId) where.push(eq(toolAuditEvents.connectionId, filter.connectionId));
  if (filter.type) where.push(eq(toolAuditEvents.type, filter.type));
  if (filter.invocationId) where.push(eq(toolAuditEvents.invocationId, filter.invocationId));
  return db
    .select()
    .from(toolAuditEvents)
    .where(and(...where))
    .orderBy(desc(toolAuditEvents.createdAt))
    .limit(filter.limit ?? 100);
}
