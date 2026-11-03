import { and, asc, eq, sql } from "drizzle-orm";
import { agents, businessFunctions, deliverableTypes, kpis, measures, pipelineStages, routineRuns, routines, tasks, teams, workProducts, type Executor } from "@hindsight-os/db";
import { findSolution, type MeasureUnit } from "@hindsight-os/shared";
import { COUNTS } from "./facts";

export interface FunctionOfTask {
  functionId: string;
  functionName: string;
  pipelineId: string | null;
  /** The types this function sends out, as the solution declared them. An agent files a task of one of these. */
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
 * Three paths, tried in order. A task names its own function in `business_function_id`. A routine's task
 * carries `routine_run_id`, and the routine names its function. A task filed by hand for a team agent finds the
 * function its team owns.
 */
export async function functionOfTask(db: Executor, companyId: string, taskId: string): Promise<FunctionOfTask | null> {
  const [own] = await db
    .select({ functionId: tasks.businessFunctionId })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)))
    .limit(1);
  const [viaRoutine] = own?.functionId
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
    own?.functionId || viaRoutine?.functionId
      ? []
      : await db
          .select({ functionId: businessFunctions.id })
          .from(tasks)
          .innerJoin(agents, and(eq(agents.id, tasks.assigneeId), eq(tasks.assigneeKind, "agent")))
          .innerJoin(businessFunctions, eq(businessFunctions.teamId, agents.teamId))
          .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)))
          .limit(2);
  const viaTeam = viaTeamRows.length === 1 ? viaTeamRows[0] : null;
  const functionId = own?.functionId ?? viaRoutine?.functionId ?? viaTeam?.functionId ?? null;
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
  return { functionId, functionName: fn.name, pipelineId: fn.pipelineId, deliverables, counts };
}

/** What a task of a declared type holds, for the prompt. */
export interface DeliverableOfTask {
  typeId: string;
  label: string;
  /** True when done on the task sends it out. A tracked type sends nothing out. */
  sendsOut: boolean;
  fields: Record<string, unknown>;
  stage: string | null;
  resolution: string | null;
}

/**
 * Spec 2026-11-03: the type, the fields and the stage of the task's work product, and the task's resolution. Null
 * for a task with no work product.
 *
 * The prompt names these on the task, so the agent works the deliverable from the task alone.
 */
export async function deliverableOfTask(db: Executor, companyId: string, taskId: string): Promise<DeliverableOfTask | null> {
  const [row] = await db
    .select({ typeId: deliverableTypes.id, label: deliverableTypes.label, isDeliverable: deliverableTypes.isDeliverable, fields: workProducts.fields, stage: pipelineStages.name, resolution: tasks.resolution })
    .from(tasks)
    .innerJoin(workProducts, eq(workProducts.id, tasks.workProductId))
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .leftJoin(pipelineStages, eq(pipelineStages.id, workProducts.stageId))
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)))
    .limit(1);
  if (!row) return null;
  return { typeId: row.typeId, label: row.label, sendsOut: row.isDeliverable, fields: row.fields as Record<string, unknown>, stage: row.stage ?? null, resolution: row.resolution };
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
 * The catalog entry whose pick raised this task, through the task's own function. Null when no entry did.
 *
 * B16: a task the system wrote names this entry in its opener, so the person does not read it as their own words.
 */
export async function solutionOfTask(db: Executor, companyId: string, taskId: string): Promise<{ key: string; name: string } | null> {
  const [row] = await db
    .select({ solutionKey: businessFunctions.solutionKey })
    .from(tasks)
    .innerJoin(businessFunctions, eq(businessFunctions.id, tasks.businessFunctionId))
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)))
    .limit(1);
  const solution = row?.solutionKey ? findSolution(row.solutionKey) : null;
  return solution ? { key: solution.key, name: solution.identity.name } : null;
}

/**
 * The functions whose rules hold a tool call, and the key the "done once" record is filed under.
 *
 * `functionIds` holds one function when the server knows the function. It holds more when the server does not
 * know, and then every one of them holds the call. `key` names the same set the next time, so a record filed
 * under it is found again in the same way.
 */
export interface CallScope {
  functionIds: string[];
  key: string;
  /** The one function, when the server knows it. Null when the scope is a team or the organization. */
  businessFunctionId: string | null;
}

const oneFunction = (id: string): CallScope => ({ functionIds: [id], key: `function:${id}`, businessFunctionId: id });

/**
 * Which business functions a tool call works for. An unknown function never lets a call through with fewer rules.
 *
 * In order:
 *   1. The task's own function.
 *   2. The routine of the task.
 *   3. The calling agent's own function: the function it leads, else its `business_function_id`.
 *   4. The calling agent's team. A team with one function gives that function. A team with two or more gives all
 *      of them, under the team's key.
 *   5. An agent on no team, or on a team with no function, gets every function of the organization.
 * An organization with no function gives an empty list. Then only the rules for every team apply.
 */
export async function scopeOfCall(db: Executor, companyId: string, call: { agentId: string; taskId: string | null }): Promise<CallScope> {
  if (call.taskId) {
    const [own] = await db
      .select({ functionId: tasks.businessFunctionId })
      .from(tasks)
      .where(and(eq(tasks.id, call.taskId), eq(tasks.companyId, companyId)))
      .limit(1);
    if (own?.functionId) return oneFunction(own.functionId);
    const [viaRoutine] = await db
      .select({ functionId: routines.businessFunctionId })
      .from(tasks)
      .innerJoin(routineRuns, eq(routineRuns.id, tasks.routineRunId))
      .innerJoin(routines, eq(routines.id, routineRuns.routineId))
      .where(and(eq(tasks.id, call.taskId), eq(tasks.companyId, companyId)))
      .limit(1);
    if (viaRoutine?.functionId) return oneFunction(viaRoutine.functionId);
  }
  const [agent] = await db.select({ teamId: agents.teamId, businessFunctionId: agents.businessFunctionId }).from(agents).where(and(eq(agents.id, call.agentId), eq(agents.companyId, companyId))).limit(1);
  // Functional teams, Task 11: an agent of one function works for that function, also in a team with two.
  const own = agent ? await functionOfAgent(db, companyId, { id: call.agentId, businessFunctionId: agent.businessFunctionId }) : null;
  if (own) return oneFunction(own);
  if (agent?.teamId) {
    const ofTeam = await db
      .select({ id: businessFunctions.id })
      .from(businessFunctions)
      .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, agent.teamId)))
      .orderBy(asc(businessFunctions.id));
    if (ofTeam.length === 1) return oneFunction(ofTeam[0]!.id);
    if (ofTeam.length > 1) return { functionIds: ofTeam.map((row) => row.id), key: `team:${agent.teamId}`, businessFunctionId: null };
  }
  const all = await db.select({ id: businessFunctions.id }).from(businessFunctions).where(eq(businessFunctions.companyId, companyId)).orderBy(asc(businessFunctions.id));
  return { functionIds: all.map((row) => row.id), key: "organization", businessFunctionId: null };
}

/** The pipeline that holds a function's stages and documents. Null when the function has none, or is not this organization's. */
export async function pipelineOfFunction(db: Executor, companyId: string, functionId: string): Promise<string | null> {
  const [row] = await db
    .select({ pipelineId: businessFunctions.pipelineId })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.id, functionId), eq(businessFunctions.companyId, companyId)))
    .limit(1);
  return row?.pipelineId ?? null;
}

/** One stage of a pipeline, for the prompt: its name and the name of the agent that owns it. */
export interface StageOfPipeline {
  key: string;
  name: string;
  owner: string | null;
}

/**
 * The stages of a pipeline in their order, each with its owner's name.
 *
 * A move to a stage with an owner assigns the task to that owner. The prompt lists these, so an agent hands
 * work on by a move.
 */
export async function stagesOfPipeline(db: Executor, companyId: string, pipelineId: string): Promise<StageOfPipeline[]> {
  const rows = await db
    .select({ key: pipelineStages.key, name: pipelineStages.name, owner: agents.name })
    .from(pipelineStages)
    .leftJoin(agents, eq(agents.id, pipelineStages.ownerAgentId))
    .where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.pipelineId, pipelineId)))
    .orderBy(asc(pipelineStages.position), asc(pipelineStages.key));
  return rows.map((row) => ({ key: row.key, name: row.name, owner: row.owner ?? null }));
}

/**
 * Functional teams, Task 9: the lead of a function is `business_functions.lead_agent_id`.
 *
 * A function made by hand has no lead of its own. Its team's lead leads it, as before functions had leads.
 */
const leadOfFunctionColumn = sql<string | null>`coalesce(${businessFunctions.leadAgentId}, ${teams.leadAgentId})`;

/** The lead agent of the function. Null when there is none. */
export async function leadOfFunction(db: Executor, companyId: string, businessFunctionId: string): Promise<string | null> {
  const [row] = await db
    .select({ leadAgentId: leadOfFunctionColumn })
    .from(businessFunctions)
    .leftJoin(teams, eq(teams.id, businessFunctions.teamId))
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, businessFunctionId)))
    .limit(1);
  return row?.leadAgentId ?? null;
}

/**
 * Functional teams, Task 10: the function an agent works for. That is the function it leads, else its own
 * `business_function_id`. Null for an agent with neither.
 */
export async function functionOfAgent(db: Executor, companyId: string, agent: { id: string; businessFunctionId: string | null }): Promise<string | null> {
  const [led] = await db
    .select({ id: businessFunctions.id })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.leadAgentId, agent.id)))
    .limit(1);
  return led?.id ?? agent.businessFunctionId;
}

/** The lead agent of the function whose pipeline this is. Null when there is none. */
export async function leadOfPipeline(db: Executor, companyId: string, pipelineId: string): Promise<string | null> {
  const [row] = await db
    .select({ leadAgentId: leadOfFunctionColumn })
    .from(businessFunctions)
    .leftJoin(teams, eq(teams.id, businessFunctions.teamId))
    .where(and(eq(businessFunctions.pipelineId, pipelineId), eq(businessFunctions.companyId, companyId)))
    .limit(1);
  return row?.leadAgentId ?? null;
}

/** True when the agent leads at least one team in the organization. */
export async function leadsATeam(db: Executor, companyId: string, agentId: string): Promise<boolean> {
  const [row] = await db.select({ id: teams.id }).from(teams).where(and(eq(teams.companyId, companyId), eq(teams.leadAgentId, agentId))).limit(1);
  return row !== undefined;
}

/**
 * True when the agent may file a task of this type without `delegation:tasks:create`.
 *
 * A catalog role files its own deliverables. The Writer of the battlecards team has no delegation claim, but it
 * files every card. So the type must belong to a function the agent's team runs. A type that names `filedBy` also
 * needs that role key on the agent. An agent with no role key was hired by hand and may file every type of its team.
 */
export async function filesTypeOfItsTeam(db: Executor, companyId: string, agentId: string, deliverableTypeId: string): Promise<boolean> {
  const [row] = await db
    .select({ key: deliverableTypes.key, solutionKey: businessFunctions.solutionKey, teamId: businessFunctions.teamId, functionId: businessFunctions.id })
    .from(deliverableTypes)
    .innerJoin(businessFunctions, eq(businessFunctions.id, deliverableTypes.businessFunctionId))
    .where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.id, deliverableTypeId), eq(businessFunctions.companyId, companyId)))
    .limit(1);
  if (!row?.teamId) return false;
  const [agent] = await db.select({ teamId: agents.teamId, roleKey: agents.solutionRoleKey, businessFunctionId: agents.businessFunctionId }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId))).limit(1);
  if (!agent || agent.teamId !== row.teamId) return false;
  // Two functions in one team can use the same role key. An agent of one function files only that function's types.
  const own = await functionOfAgent(db, companyId, { id: agentId, businessFunctionId: agent.businessFunctionId });
  if (own && own !== row.functionId) return false;
  const solution = findSolution(row.solutionKey);
  const filedBy = solution?.produces.find((type) => type.key === row.key)?.filedBy ?? (solution?.tracks?.key === row.key ? solution.tracks.filedBy : null) ?? null;
  return filedBy === null || agent.roleKey === null || agent.roleKey === filedBy;
}

/** One deliverable type of a function of the agent's team, as `GET /agents/me/deliverable-types` returns it. */
export interface TeamDeliverableType {
  id: string;
  key: string;
  label: string;
  businessFunctionId: string;
  functionName: string;
  /** True when done on its task sends it out. A tracked type sends nothing out. */
  sendsOut: boolean;
  completedBy: string | null;
  /** The solution role that files one. Null when the solution names none. */
  filedBy: string | null;
  fields: Array<{ name: string; required: boolean }>;
}

/**
 * Part 9 pass test, M2: the deliverable types of the functions the agent's team owns. An agent on no team gets none.
 *
 * The lead files and assigns this work, and could not find a type's ID. It reads its own team's types here.
 * Functional teams, Task 11: an agent of one function gets only that function's types.
 */
export async function deliverableTypesOfTeam(db: Executor, companyId: string, agentId: string): Promise<TeamDeliverableType[]> {
  const [agent] = await db.select({ businessFunctionId: agents.businessFunctionId }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId))).limit(1);
  const own = agent ? await functionOfAgent(db, companyId, { id: agentId, businessFunctionId: agent.businessFunctionId }) : null;
  const rows = await db
    .select({
      id: deliverableTypes.id,
      key: deliverableTypes.key,
      label: deliverableTypes.label,
      isDeliverable: deliverableTypes.isDeliverable,
      completedBy: deliverableTypes.completedBy,
      fields: deliverableTypes.fields,
      businessFunctionId: businessFunctions.id,
      functionName: businessFunctions.name,
      solutionKey: businessFunctions.solutionKey,
    })
    .from(agents)
    .innerJoin(businessFunctions, and(eq(businessFunctions.companyId, agents.companyId), eq(businessFunctions.teamId, agents.teamId)))
    .innerJoin(deliverableTypes, eq(deliverableTypes.businessFunctionId, businessFunctions.id))
    .where(and(eq(agents.companyId, companyId), eq(agents.id, agentId), own ? eq(businessFunctions.id, own) : undefined))
    .orderBy(asc(businessFunctions.name), asc(deliverableTypes.key));
  return rows.map((row) => ({
    id: row.id,
    key: row.key,
    label: row.label,
    businessFunctionId: row.businessFunctionId,
    functionName: row.functionName,
    sendsOut: row.isDeliverable,
    completedBy: row.completedBy,
    filedBy: findSolution(row.solutionKey)?.produces.find((type) => type.key === row.key)?.filedBy ?? null,
    fields: row.fields.map((f) => ({ name: f.name, required: f.required === true })),
  }));
}
