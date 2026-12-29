import { and, eq } from "drizzle-orm";
import { businessFunctions, tasks, taskActivity, type Executor } from "@hindsightai/db";
import { type FunctionMode } from "@hindsightai/skills-catalog";
import { originSql } from "../repos/assignment-origin";

export async function installedSkillMode(tx: Executor, companyId: string, functionId: string): Promise<FunctionMode | null> {
  const [fn] = await tx
    .select({ optional: businessFunctions.optionalPlanning })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId)));
  if (!fn) return null;
  const [commission] = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .innerJoin(
      taskActivity,
      and(eq(taskActivity.taskId, tasks.id), eq(taskActivity.companyId, companyId), eq(taskActivity.kind, "created")),
    )
    .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, functionId), eq(originSql, "commissioned")))
    .limit(1);
  if (fn.optional !== !!commission) return null;
  return fn.optional ? "direct" : "configured";
}
