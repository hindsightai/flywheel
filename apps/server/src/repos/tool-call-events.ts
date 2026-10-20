import { and, asc, eq } from "drizzle-orm";
import { newId, toolCallEvents, type Executor } from "@hindsight-os/db";

export type ToolCallEventRow = typeof toolCallEvents.$inferSelect;
export type NewToolCallEventRow = typeof toolCallEvents.$inferInsert;

/** The six kinds the table's own check constraint allows; a seventh would be a migration, not a string. */
export type ToolCallEventKind = "decided" | "credential_resolved" | "upstream_started" | "upstream_finished" | "denied" | "failed";

/**
 * One step of one call, numbered so a half-finished call reads in order afterwards. `data` holds shapes and
 * sizes — which key was resolved, how many bytes came back, why it was refused — and never an argument, a result
 * or a credential: this table is read by the operator's page.
 */
export async function insertCallEvent(tx: Executor, input: { companyId: string; invocationId: string; seq: number; kind: ToolCallEventKind; data?: Record<string, unknown> }): Promise<void> {
  await tx.insert(toolCallEvents).values({ id: newId(), companyId: input.companyId, invocationId: input.invocationId, seq: input.seq, kind: input.kind, data: input.data ?? {} });
}

/** In the order the call happened, which is the only order that explains it. */
export async function listCallEvents(db: Executor, companyId: string, invocationId: string): Promise<ToolCallEventRow[]> {
  return db
    .select()
    .from(toolCallEvents)
    .where(and(eq(toolCallEvents.companyId, companyId), eq(toolCallEvents.invocationId, invocationId)))
    .orderBy(asc(toolCallEvents.seq));
}
