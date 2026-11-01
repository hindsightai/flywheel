import { and, asc, eq, inArray, lt, sql } from "drizzle-orm";
import { taskInteractions, toolActionRequests, toolCatalogEntries, toolConnections, toolInvocations, type Executor } from "@hindsight-os/db";
import type { ToolActionRequest, ToolRiskLevel } from "@hindsight-os/shared";

export type ToolActionRequestRow = typeof toolActionRequests.$inferSelect;
export type NewToolActionRequestRow = typeof toolActionRequests.$inferInsert;

/** The statuses a request can still be decided from. Everything else is history. */
export const OPEN_ACTION_REQUEST_STATUSES = ["pending"] as const;

/**
 * The row plus what the operator's card has to name: the tool as the harness sees it, the connection by name, and
 * the effect the call has. None of the three lives on this table — they belong to the invocation, the connection
 * and the catalog entry — so the one read joins them rather than copying them and letting them drift.
 */
export interface ToolActionRequestView {
  row: ToolActionRequestRow;
  /** The harness-facing name (`notion__create_page`). */
  toolName: string;
  /** The upstream name the connector is called with (`create_page`). */
  upstreamToolName: string | null;
  connectionId: string | null;
  connectionName: string | null;
  catalogEntryId: string | null;
  riskLevel: ToolRiskLevel | null;
  agentId: string | null;
  runId: string | null;
  /** The `approve` request the held call waits on. Null for a call that never asked. */
  requestId: string | null;
}

export function toToolActionRequest(view: ToolActionRequestView): ToolActionRequest {
  const { row } = view;
  return {
    id: row.id,
    companyId: row.companyId,
    invocationId: row.invocationId,
    requestId: view.requestId,
    taskId: row.taskId,
    status: row.status as ToolActionRequest["status"],
    toolName: view.toolName,
    connectionName: view.connectionName ?? "",
    argumentsPreview: row.argumentsPreview,
    riskLevel: view.riskLevel ?? "read",
    expiresAt: row.expiresAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

const joined = (db: Executor) =>
  db
    .select({
      row: toolActionRequests,
      toolName: toolInvocations.toolName,
      upstreamToolName: toolCatalogEntries.toolName,
      connectionId: toolInvocations.connectionId,
      connectionName: toolConnections.name,
      catalogEntryId: toolInvocations.catalogEntryId,
      riskLevel: toolCatalogEntries.riskLevel,
      agentId: toolInvocations.agentId,
      runId: toolInvocations.runId,
      requestId: taskInteractions.id,
    })
    .from(toolActionRequests)
    .innerJoin(toolInvocations, eq(toolInvocations.id, toolActionRequests.invocationId))
    .leftJoin(toolConnections, eq(toolConnections.id, toolInvocations.connectionId))
    .leftJoin(toolCatalogEntries, eq(toolCatalogEntries.id, toolInvocations.catalogEntryId))
    // Task 3.16: a held call waits on one `approve` request. Its effect names the call.
    .leftJoin(
      taskInteractions,
      and(
        eq(taskInteractions.companyId, toolActionRequests.companyId),
        eq(taskInteractions.kind, "approve"),
        sql`${taskInteractions.payload}->'effect'->>'kind' = 'run_tool_call'`,
        sql`${taskInteractions.payload}->'effect'->>'toolActionRequestId' = ${toolActionRequests.id}::text`,
      ),
    );

const asView = (r: Awaited<ReturnType<ReturnType<typeof joined>["where"]>>[number]): ToolActionRequestView => ({
  row: r.row,
  toolName: r.toolName,
  upstreamToolName: r.upstreamToolName ?? null,
  connectionId: r.connectionId,
  connectionName: r.connectionName,
  catalogEntryId: r.catalogEntryId,
  riskLevel: (r.riskLevel as ToolRiskLevel | null) ?? null,
  agentId: r.agentId,
  runId: r.runId,
  requestId: r.requestId ?? null,
});

export async function insertActionRequest(tx: Executor, row: NewToolActionRequestRow): Promise<ToolActionRequestRow> {
  const [inserted] = await tx.insert(toolActionRequests).values(row).returning();
  if (!inserted) throw new Error("insert into tool_action_requests returned no row");
  return inserted;
}

export async function updateActionRequest(tx: Executor, id: string, patch: Partial<NewToolActionRequestRow>): Promise<ToolActionRequestRow | null> {
  const [row] = await tx
    .update(toolActionRequests)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(toolActionRequests.id, id))
    .returning();
  return row ?? null;
}

/** Oldest first: the inbox answers the thing that has waited longest, and this list is read beside it. */
export async function listActionRequests(db: Executor, companyId: string, status: "pending" | "all"): Promise<ToolActionRequestView[]> {
  const where = [eq(toolActionRequests.companyId, companyId)];
  if (status === "pending") where.push(inArray(toolActionRequests.status, [...OPEN_ACTION_REQUEST_STATUSES]));
  const rows = await joined(db)
    .where(and(...where))
    .orderBy(asc(toolActionRequests.createdAt), asc(toolActionRequests.id));
  return rows.map(asView);
}

export async function findActionRequest(db: Executor, companyId: string, id: string): Promise<ToolActionRequestView | null> {
  const [r] = await joined(db)
    .where(and(eq(toolActionRequests.companyId, companyId), eq(toolActionRequests.id, id)))
    .limit(1);
  return r ? asView(r) : null;
}

/** `for update`, because two decisions on the same call must not both make the call. */
export async function lockActionRequest(tx: Executor, companyId: string, id: string): Promise<ToolActionRequestRow | null> {
  const [row] = await tx
    .select()
    .from(toolActionRequests)
    .where(and(eq(toolActionRequests.companyId, companyId), eq(toolActionRequests.id, id)))
    .limit(1)
    .for("update");
  return row ?? null;
}

/** The governance provider's read: the oldest request still waiting on this task. */
export async function findPendingForTask(db: Executor, companyId: string, taskId: string): Promise<ToolActionRequestView | null> {
  const rows = await joined(db)
    .where(and(eq(toolActionRequests.companyId, companyId), eq(toolActionRequests.taskId, taskId), eq(toolActionRequests.status, "pending")))
    .orderBy(asc(toolActionRequests.createdAt), asc(toolActionRequests.id))
    .limit(1);
  return rows[0] ? asView(rows[0]) : null;
}

/** Every pending request past its deadline, across companies: the expiry phase sweeps the instance, not one company. */
export async function listDueActionRequests(db: Executor, now: Date): Promise<ToolActionRequestRow[]> {
  return db
    .select()
    .from(toolActionRequests)
    .where(and(eq(toolActionRequests.status, "pending"), lt(toolActionRequests.expiresAt, now)))
    .orderBy(asc(toolActionRequests.expiresAt));
}
