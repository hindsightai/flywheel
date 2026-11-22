import { and, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { newId, toolPermissions, type Executor } from "@hindsight-os/db";
import type { ToolPermission } from "@hindsight-os/shared";

export type ToolPermissionRow = typeof toolPermissions.$inferSelect;

/** The id the unique index puts in place of a null team. It is the same value as in the index. */
const EVERY_TEAM = "00000000-0000-0000-0000-000000000000";

/** Who set a row. A person has an id. A migration has none. */
export interface ToolPermissionSetBy {
  kind: "person" | "migration";
  id: string | null;
}

/** The scope of one row. A null team means every team of the organization. */
export interface ToolPermissionScope {
  companyId: string;
  businessFunctionId: string | null;
  connectionId: string;
  toolName: string;
}

/**
 * The rows of one connection that can decide a call: each of `toolNames` and `*`, for every team and for each of
 * `functionIds`. One query, whatever the count of names.
 */
export async function listRowsForCall(
  db: Executor,
  input: { companyId: string; connectionId: string; functionIds: readonly string[]; toolNames: readonly string[] },
): Promise<ToolPermissionRow[]> {
  const team: SQL | undefined = input.functionIds.length > 0
    ? or(isNull(toolPermissions.businessFunctionId), inArray(toolPermissions.businessFunctionId, [...input.functionIds]))
    : isNull(toolPermissions.businessFunctionId);
  return db
    .select()
    .from(toolPermissions)
    .where(and(
      eq(toolPermissions.companyId, input.companyId),
      eq(toolPermissions.connectionId, input.connectionId),
      inArray(toolPermissions.toolName, [...new Set([...input.toolNames, "*"])]),
      team,
    ));
}

/** Every row of one organization. The Tools page reads them. */
export async function listRows(db: Executor, companyId: string): Promise<ToolPermissionRow[]> {
  return db.select().from(toolPermissions).where(eq(toolPermissions.companyId, companyId));
}

/**
 * Writes the row of one scope, or replaces it. The unique index is on an expression, which the ORM's upsert cannot
 * name, so the statement names it.
 */
export async function upsertRow(db: Executor, scope: ToolPermissionScope, permission: ToolPermission, setBy: ToolPermissionSetBy): Promise<void> {
  await db.execute(sql`
    insert into ${toolPermissions} (id, company_id, business_function_id, connection_id, tool_name, permission, set_by_kind, set_by_id)
    values (${newId()}, ${scope.companyId}, ${scope.businessFunctionId}, ${scope.connectionId}, ${scope.toolName}, ${permission}, ${setBy.kind}, ${setBy.id})
    on conflict (company_id, connection_id, tool_name, coalesce(business_function_id, ${EVERY_TEAM}::uuid))
    do update set permission = excluded.permission, set_by_kind = excluded.set_by_kind, set_by_id = excluded.set_by_id, updated_at = now()`);
}

/** Deletes the row of one scope. Nothing happens when no row exists. */
export async function deleteRow(db: Executor, scope: ToolPermissionScope): Promise<void> {
  await db.delete(toolPermissions).where(and(
    eq(toolPermissions.companyId, scope.companyId),
    eq(toolPermissions.connectionId, scope.connectionId),
    eq(toolPermissions.toolName, scope.toolName),
    scope.businessFunctionId === null ? isNull(toolPermissions.businessFunctionId) : eq(toolPermissions.businessFunctionId, scope.businessFunctionId),
  ));
}
