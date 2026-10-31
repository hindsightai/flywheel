import { and, asc, eq, sql } from "drizzle-orm";
import { agents, businessFunctions, caseTaskLinks, cases, deliverableTypes, kpis, measures, routineRuns, routines, tasks, type Executor } from "@hindsight-os/db";
import { findSolution, type MeasureUnit } from "@hindsight-os/shared";
import { COUNTS } from "./facts";

export interface FunctionOfTask {
  functionId: string;
  functionName: string;
  pipelineId: string | null;
  /** The work item this task does. Null for a routine's task. */
  caseId: string | null;
  caseIdentifier: string | null;
  /** The types this function sends out, as the solution declared them. An agent files a work item of one of these. */
  deliverables: FunctionDeliverable[];
  /** Task 6.6: the function's count reports, as the server counts them now. An agent reads these and counts nothing by hand. */
  counts: FunctionCount[];
}

export interface FunctionCount {
  name: string;
  value: number;
  unit: MeasureUnit;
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
  const counts = await countsOf(db, companyId, functionId);
  return { functionId, functionName: fn.name, pipelineId: fn.pipelineId, caseId: viaCase?.caseId ?? null, caseIdentifier: viaCase?.caseIdentifier ?? null, deliverables, counts };
}

/**
 * Task 6.6, B14: each count report of the function, counted now from our own rows.
 *
 * The Weekly review said "0 published cards" after 3 were published: the Analyst counted lines in its own
 * document. The server holds the number, so the prompt carries it. A report this server cannot count is left
 * out. A zero in its place would read as a count.
 */
async function countsOf(db: Executor, companyId: string, functionId: string): Promise<FunctionCount[]> {
  const rows = await db
    .select({ key: measures.key, name: measures.name, unit: measures.unit })
    .from(measures)
    // In the order the function's tiles show them. A measure with no KPI row comes last.
    .leftJoin(kpis, eq(kpis.measureId, measures.id))
    .where(and(eq(measures.companyId, companyId), eq(measures.businessFunctionId, functionId), eq(measures.source, "count")))
    .orderBy(sql`${kpis.position} asc nulls last`, asc(measures.key));
  const counts: FunctionCount[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const counter = COUNTS[row.key];
    // A measure two KPIs read comes back twice from the join. It is one count.
    if (seen.has(row.key)) continue;
    seen.add(row.key);
    if (counter) counts.push({ name: row.name, value: await counter(db, companyId, functionId), unit: row.unit });
  }
  return counts;
}

/**
 * The catalog entry whose pick raised this task, through the work item the task does. Null when no entry did.
 *
 * B16: a task the system wrote names this entry in its opener, so the person does not read it as their own words.
 */
export async function solutionOfTask(db: Executor, companyId: string, taskId: string): Promise<{ key: string; name: string } | null> {
  const [row] = await db
    .select({ solutionKey: businessFunctions.solutionKey })
    .from(caseTaskLinks)
    .innerJoin(cases, eq(cases.id, caseTaskLinks.caseId))
    .innerJoin(businessFunctions, eq(businessFunctions.id, cases.businessFunctionId))
    .where(and(eq(caseTaskLinks.taskId, taskId), eq(cases.companyId, companyId)))
    .limit(1);
  const solution = row?.solutionKey ? findSolution(row.solutionKey) : null;
  return solution ? { key: solution.key, name: solution.identity.name } : null;
}

/**
 * Which business function a tool call works for. Null when the call works for no one function.
 *
 * The task's work item names its function first, then the task's routine. Then the calling agent's team: a team
 * that owns exactly one function. A team with two functions is a choice this cannot make, so it answers null.
 */
export async function functionIdOfCall(db: Executor, companyId: string, call: { agentId: string; taskId: string | null }): Promise<string | null> {
  if (call.taskId) {
    const [viaCase] = await db
      .select({ functionId: cases.businessFunctionId })
      .from(caseTaskLinks)
      .innerJoin(cases, eq(cases.id, caseTaskLinks.caseId))
      .where(and(eq(caseTaskLinks.taskId, call.taskId), eq(cases.companyId, companyId)))
      .limit(1);
    if (viaCase?.functionId) return viaCase.functionId;
    const [viaRoutine] = await db
      .select({ functionId: routines.businessFunctionId })
      .from(tasks)
      .innerJoin(routineRuns, eq(routineRuns.id, tasks.routineRunId))
      .innerJoin(routines, eq(routines.id, routineRuns.routineId))
      .where(and(eq(tasks.id, call.taskId), eq(tasks.companyId, companyId)))
      .limit(1);
    if (viaRoutine?.functionId) return viaRoutine.functionId;
  }
  const viaTeam = await db
    .select({ functionId: businessFunctions.id })
    .from(agents)
    .innerJoin(businessFunctions, and(eq(businessFunctions.teamId, agents.teamId), eq(businessFunctions.companyId, companyId)))
    .where(and(eq(agents.id, call.agentId), eq(agents.companyId, companyId)))
    .limit(2);
  return viaTeam.length === 1 ? viaTeam[0]!.functionId : null;
}
