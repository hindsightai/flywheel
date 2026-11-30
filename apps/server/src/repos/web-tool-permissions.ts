import { and, eq, isNull, sql } from "drizzle-orm";
import { newId, webToolPermissions, type Executor } from "@hindsight-os/db";
import type { WebTool, WebToolPermission } from "@hindsight-os/shared";

export type WebToolPermissionRow = typeof webToolPermissions.$inferSelect;

/** The id the unique index puts in place of a null team. It is the same value as in the index. */
const EVERY_TEAM = "00000000-0000-0000-0000-000000000000";

/** The scope of one row. A null team means every team of the organization. */
export interface WebToolScope {
  companyId: string;
  businessFunctionId: string | null;
  toolName: WebTool;
}

/** Every row of one organization. There are at most two for every team and two for each team. */
export async function listRows(db: Executor, companyId: string): Promise<WebToolPermissionRow[]> {
  return db.select().from(webToolPermissions).where(eq(webToolPermissions.companyId, companyId));
}

/** Writes the row of one scope, or replaces it. The unique index is on an expression, so the statement spells it. */
export async function upsertRow(db: Executor, scope: WebToolScope, permission: WebToolPermission, setById: string): Promise<void> {
  await db.execute(sql`
    insert into ${webToolPermissions} (id, company_id, business_function_id, tool_name, permission, set_by_id)
    values (${newId()}, ${scope.companyId}, ${scope.businessFunctionId}, ${scope.toolName}, ${permission}, ${setById})
    on conflict (company_id, tool_name, coalesce(business_function_id, ${EVERY_TEAM}::uuid))
    do update set permission = excluded.permission, set_by_id = excluded.set_by_id, updated_at = now()`);
}

/** Deletes the row of one scope. Nothing happens when no row exists. */
export async function deleteRow(db: Executor, scope: WebToolScope): Promise<void> {
  await db.delete(webToolPermissions).where(and(
    eq(webToolPermissions.companyId, scope.companyId),
    eq(webToolPermissions.toolName, scope.toolName),
    scope.businessFunctionId === null ? isNull(webToolPermissions.businessFunctionId) : eq(webToolPermissions.businessFunctionId, scope.businessFunctionId),
  ));
}
