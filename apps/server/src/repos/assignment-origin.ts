import { and, eq, sql } from "drizzle-orm";
import { taskActivity, tasks, type Executor } from "@hindsightai/db";

/** The original assignee survives later task reassignment and changes to the team roster. */
export async function originalAssignmentLead(db: Executor, companyId: string, functionId: string) {
  const rows = await db.select({ data: taskActivity.data }).from(taskActivity)
    .innerJoin(tasks, and(eq(tasks.companyId, companyId), eq(tasks.id, taskActivity.taskId)))
    .where(and(eq(taskActivity.companyId, companyId), eq(tasks.businessFunctionId, functionId),
      eq(taskActivity.kind, "created"), sql`${taskActivity.data}->>'directAssignment' = 'true'`))
    .limit(2);
  if (rows.length !== 1 || rows[0]!.data.directAssignment !== true) return null;
  const assignee = rows[0]!.data.assignee as { kind?: unknown; id?: unknown } | null;
  return assignee?.kind === "agent" && typeof assignee.id === "string" ? assignee.id : null;
}
