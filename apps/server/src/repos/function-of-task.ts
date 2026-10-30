import { and, eq } from "drizzle-orm";
import { agents, businessFunctions, caseTaskLinks, cases, deliverableTypes, routineRuns, routines, tasks, type Executor } from "@hindsight-os/db";
import { findSolution } from "@hindsight-os/shared";

export interface FunctionOfTask {
  functionId: string;
  functionName: string;
  pipelineId: string | null;
  /** The work item this task does. Null for a routine's task. */
  caseId: string | null;
  caseIdentifier: string | null;
  /** The types this function sends out, as the solution declared them. An agent files a work item of one of these. */
  deliverables: FunctionDeliverable[];
}

export interface FunctionDeliverable {
  id: string;
  label: string;
  completedBy: string | null;
  /** The solution role that files one. Null when the solution names none, so every agent may file it. */
  filedBy: string | null;
  fields: Array<{ name: string; required: boolean }>;
}

/**
 * Which business function a task works for.
 *
 * Three paths, tried in order. A work item's task is linked through `case_task_links`, and the work item names its
 * function. A routine's task carries `routine_run_id`, and the routine names its function. A task filed by hand
 * for a team agent finds the function its team owns.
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
  // Third path: a task filed by hand for a team agent. The agent sits on a team, and a team owns its functions.
  // Two functions on one team is a choice this cannot make, so it answers null and the prompt says nothing.
  const viaTeamRows =
    viaCase || viaRoutine
      ? []
      : await db
          .select({ functionId: businessFunctions.id })
          .from(tasks)
          .innerJoin(agents, and(eq(agents.id, tasks.assigneeId), eq(tasks.assigneeKind, "agent")))
          .innerJoin(businessFunctions, eq(businessFunctions.teamId, agents.teamId))
          .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)))
          .limit(2);
  const viaTeam = viaTeamRows.length === 1 ? viaTeamRows[0] : null;
  const functionId = viaCase?.functionId ?? viaRoutine?.functionId ?? viaTeam?.functionId ?? null;
  if (!functionId) return null;
  const [fn] = await db
    .select({ name: businessFunctions.name, pipelineId: businessFunctions.pipelineId, solutionKey: businessFunctions.solutionKey })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId)))
    .limit(1);
  if (!fn) return null;
  const types = await db
    .select({ id: deliverableTypes.id, key: deliverableTypes.key, label: deliverableTypes.label, completedBy: deliverableTypes.completedBy, fields: deliverableTypes.fields })
    .from(deliverableTypes)
    .where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, functionId), eq(deliverableTypes.isDeliverable, true)));
  // The filer is read from the catalog entry, which is a typed constant: a change to it reaches every function.
  const produces = findSolution(fn.solutionKey)?.produces ?? [];
  const filerOf = (key: string) => produces.find((type) => type.key === key)?.filedBy ?? null;
  const deliverables = types.map((t) => ({ id: t.id, label: t.label, completedBy: t.completedBy, filedBy: filerOf(t.key), fields: t.fields.map((f) => ({ name: f.name, required: f.required === true })) }));
  return { functionId, functionName: fn.name, pipelineId: fn.pipelineId, caseId: viaCase?.caseId ?? null, caseIdentifier: viaCase?.caseIdentifier ?? null, deliverables };
}
