import { and, eq } from "drizzle-orm";
import { businessFunctions, caseTaskLinks, cases, routineRuns, routines, tasks, type Executor } from "@hindsight-os/db";

export interface FunctionOfTask {
  functionId: string;
  functionName: string;
  pipelineId: string | null;
  /** The work item this task does. Null for a routine's task. */
  caseId: string | null;
  caseIdentifier: string | null;
}

/**
 * Which business function a task works for.
 *
 * Two paths, and a task has at most one. A routine's task carries `routine_run_id`, and the routine names its
 * function. A work item's task is linked through `case_task_links`, and the work item names its function.
 */
export async function functionOfTask(db: Executor, companyId: string, taskId: string): Promise<FunctionOfTask | null> {
  const [viaCase] = await db
    .select({ functionId: cases.businessFunctionId, caseId: cases.id, caseIdentifier: cases.identifier })
    .from(caseTaskLinks)
    .innerJoin(cases, eq(cases.id, caseTaskLinks.caseId))
    .where(and(eq(caseTaskLinks.taskId, taskId), eq(cases.companyId, companyId)))
    .limit(1);
  const [viaRoutine] = viaCase
    ? []
    : await db
        .select({ functionId: routines.businessFunctionId })
        .from(tasks)
        .innerJoin(routineRuns, eq(routineRuns.id, tasks.routineRunId))
        .innerJoin(routines, eq(routines.id, routineRuns.routineId))
        .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)))
        .limit(1);
  const functionId = viaCase?.functionId ?? viaRoutine?.functionId ?? null;
  if (!functionId) return null;
  const [fn] = await db
    .select({ name: businessFunctions.name, pipelineId: businessFunctions.pipelineId })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId)))
    .limit(1);
  if (!fn) return null;
  return { functionId, functionName: fn.name, pipelineId: fn.pipelineId, caseId: viaCase?.caseId ?? null, caseIdentifier: viaCase?.caseIdentifier ?? null };
}
