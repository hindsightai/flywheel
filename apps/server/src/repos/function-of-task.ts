import { productBaselines } from "./owner-decision-baselines";
import { functionDefinition } from "../repos/function-definition";
import { terminalStagePredicate } from "./work-products";
import { finalStagePolicies, workTypeVersions } from "@hindsightai/db";
import { and, asc, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { agents, businessFunctions, deliverableTypes, documentRevisions, documents, kpis, measures, pipelineStages, pipelineTransitions, pipelines, routineRuns, routines, skills, taskInteractions, tasks, teams, users, workProductActivity, workProducts, type Executor } from "@hindsightai/db";
import { declaredTypesOf, WORK_PRODUCT_DELIVERABLE_KEY, type DeliverableField, type MeasureUnit, type Solution, type StageReview } from "@hindsightai/shared";
import { wipCapOfFunction } from "./business-functions";
import { counterFor } from "./facts";
import { listActiveRules } from "./rules";
import { stagesInFullOf, type StageInFull } from "./stage-definitions";
import { waitingToGoOut } from "./work-product-reads";

// A result is visible in the library even when completing it never sends anything outside Flywheel.
// Check the active pipeline: an old policy on a retired stage cannot make the current result external.
function sendsOutSql() {
  // Keep the correlated subquery separate so Drizzle preserves table qualifiers on single-table reads.
  const hasPolicy = sql`exists (
    select 1 from ${finalStagePolicies}
    join ${pipelineStages} on ${pipelineStages.id} = ${finalStagePolicies.stageId}
    where ${finalStagePolicies.typeId} = ${deliverableTypes.id}
      and ${finalStagePolicies.companyId} = ${deliverableTypes.companyId}
      and ${pipelineStages.pipelineId} = ${deliverableTypes.pipelineId}
      and ${terminalStagePredicate()}
  )`;
  return sql<boolean>`${deliverableTypes.isDeliverable} and (
    ${deliverableTypes.completedBy} is distinct from 'internal_assignment' or ${hasPolicy}
  )`;
}

export interface FunctionOfTask {
  functionId: string;
  functionName: string;
  pipelineId: string | null;
  /** The key of the catalog entry that the function came from. Null for a function that a person made by hand. */
  solutionKey: string | null;
  /** The slug and the stored folder of the function. `functionDir` in `runtime/workdir` makes the path of them. */
  slug: string;
  workDir: string | null;
  /** The other functions of the organization from the same catalog entry, oldest first. None for a function made by hand. */
  sameEntry: FunctionOfSameEntry[];
  /** The types this function sends out, as the solution declared them. An agent files a task of one of these. */
  deliverables: FunctionDeliverable[];
  /** Task 6.6: the function's count reports, as the server counts them now. An agent reads these and counts nothing by hand. */
  counts: FunctionCount[];
  /** The measures of the function that an agent reads, in the order of the key. A measure that the server counts is in `counts`. */
  measures: FunctionMeasure[];
  /** The cap of the commitment: how many finished work products may wait to go out. Null when the function has no cap. */
  wipCap: number | null;
  /** How many finished work products wait to go out now. */
  waitingToGoOut: number;
}

export interface FunctionOfSameEntry {
  functionId: string;
  name: string;
  slug: string;
  workDir: string | null;
}

export interface FunctionMeasure {
  key: string;
  name: string;
  /** The page that the number is read on. Null for a measure with no page. */
  origin: string | null;
}

export interface FunctionCount {
  name: string;
  value: number;
  unit: MeasureUnit;
}

export interface FunctionDeliverable {
  id: string;
  key: string;
  label: string;
  /** True for a type that goes out. False for a type the function only tracks. */
  sendsOut: boolean;
  /** The field that tells 1 work product of the type from another. Null when the type has none. */
  identityField: string | null;
  fields: Array<{ name: string; required: boolean }>;
}

/** The identity field of a type: the field with the flag, else the identity field of the same type in the catalog entry. */
export function identityFieldIn(fields: readonly DeliverableField[] | null, typeKey: string, solution: Solution | null | undefined): string | undefined {
  const flagged = (fields ?? []).find((field) => field.identity)?.name;
  if (flagged) return flagged;
  for (const declared of solution ? declaredTypesOf(solution) : []) {
    if (declared.key !== typeKey) continue;
    const name = declared.fields.find((field) => field.identity)?.name;
    if (name) return name;
  }
  return undefined;
}

/** The id of the business function a task works for, by the three paths of `functionOfTask`, and nothing else. */
export async function functionIdOfTask(db: Executor, companyId: string, taskId: string): Promise<string | null> {
  const [own] = await db
    .select({ functionId: tasks.businessFunctionId })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)))
    .limit(1);
  if (own?.functionId) return own.functionId;
  const [viaRoutine] = await db
    .select({ functionId: routines.businessFunctionId })
    .from(tasks)
    .innerJoin(routineRuns, eq(routineRuns.id, tasks.routineRunId))
    .innerJoin(routines, eq(routines.id, routineRuns.routineId))
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)))
    .limit(1);
  if (viaRoutine?.functionId) return viaRoutine.functionId;
  // Third path: a task filed by hand for a team agent. The agent sits on a team, and a team owns its functions.
  // Two functions on one team is a choice this cannot make, so it answers null and the prompt says nothing.
  const viaTeam = await db
    .select({ functionId: businessFunctions.id })
    .from(tasks)
    .innerJoin(agents, and(eq(agents.id, tasks.assigneeId), eq(tasks.assigneeKind, "agent")))
    .innerJoin(businessFunctions, eq(businessFunctions.teamId, agents.teamId))
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)))
    .limit(2);
  return viaTeam.length === 1 ? viaTeam[0]!.functionId : null;
}

/**
 * The function an agent works for: the one function its team owns. A team with no function, or with two, answers
 * the function the agent was hired for, which may be null.
 */
export async function functionIdOfAgent(db: Executor, companyId: string, agentId: string): Promise<string | null> {
  const viaTeam = await db
    .select({ functionId: businessFunctions.id })
    .from(agents)
    .innerJoin(businessFunctions, eq(businessFunctions.teamId, agents.teamId))
    .where(and(eq(agents.id, agentId), eq(agents.companyId, companyId)))
    .limit(2);
  if (viaTeam.length === 1) return viaTeam[0]!.functionId;
  const [own] = await db.select({ functionId: agents.businessFunctionId }).from(agents).where(and(eq(agents.id, agentId), eq(agents.companyId, companyId))).limit(1);
  return own?.functionId ?? null;
}

/**
 * Which business function a task works for, with what an agent reads of it.
 *
 * Three paths, tried in order, in `functionIdOfTask`. A task names its own function in `business_function_id`. A
 * routine's task carries `routine_run_id`, and the routine names its function. A task filed by hand for a team agent
 * finds the function its team owns.
 */
export async function functionOfTask(db: Executor, companyId: string, taskId: string): Promise<FunctionOfTask | null> {
  const functionId = await functionIdOfTask(db, companyId, taskId);
  if (!functionId) return null;
  const [fn] = await db
    .select({ name: businessFunctions.name, pipelineId: businessFunctions.pipelineId, solutionKey: businessFunctions.solutionKey, slug: businessFunctions.slug, workDir: businessFunctions.workDir })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId)))
    .limit(1);
  if (!fn) return null;
  const sameEntry = fn.solutionKey
    ? await db
        .select({ functionId: businessFunctions.id, name: businessFunctions.name, slug: businessFunctions.slug, workDir: businessFunctions.workDir })
        .from(businessFunctions)
        .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.solutionKey, fn.solutionKey), ne(businessFunctions.id, functionId)))
        .orderBy(asc(businessFunctions.createdAt), asc(businessFunctions.id))
    : [];
  const types = await db
    .select({ id: deliverableTypes.id, key: deliverableTypes.key, label: deliverableTypes.label, isDeliverable: deliverableTypes.isDeliverable, sendsOut: sendsOutSql(), fields: deliverableTypes.fields, pipelineId: deliverableTypes.pipelineId })
    .from(deliverableTypes)
    .where(and(eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, functionId)))
    .orderBy(desc(deliverableTypes.isDeliverable), asc(deliverableTypes.key));
  const solution = await functionDefinition(db, functionId, fn.solutionKey);
  const deliverables: FunctionDeliverable[] = [];
  for (const t of types) {
    // Spec 2026-11-03: only a type with stages makes work products an agent creates. A type with none is not listed.
    if (!t.pipelineId && !t.isDeliverable) continue;
    deliverables.push({ id: t.id, key: t.key, label: t.label, sendsOut: t.sendsOut, identityField: identityFieldIn(t.fields, t.key, solution) ?? null, fields: t.fields.map((f) => ({ name: f.name, required: f.required === true })) });
  }
  const counts = await countsOf(db, companyId, functionId);
  const read = await db
    .select({ key: measures.key, name: measures.name, origin: measures.origin })
    .from(measures)
    .where(and(eq(measures.companyId, companyId), eq(measures.businessFunctionId, functionId), ne(measures.source, "count")))
    .orderBy(asc(measures.key));
  const wipCap = await wipCapOfFunction(db, functionId);
  return { functionId, functionName: fn.name, pipelineId: fn.pipelineId, solutionKey: fn.solutionKey, slug: fn.slug, workDir: fn.workDir, sameEntry, deliverables, counts, measures: read, wipCap, waitingToGoOut: wipCap === null ? 0 : await waitingToGoOut(db, companyId, functionId) };
}

/**
 * What done on a task does to its work product, as the prompt says it.
 *
 * `stage` of `moves` is the next stage in full, while the agent must write its task. It is null when the task is
 * written, and when the stage has no owner. `stages` of `choice` holds each stage that the owner can choose, in full.
 */
export type DoneOnTask =
  | { kind: "waits"; open: number }
  | { kind: "moves"; to: string; toKey: string; owner: string | null; nextStages: number; written: string | null; stage: StageInFull | null }
  | { kind: "sends_out" }
  | { kind: "closes" }
  | { kind: "choice"; owner: string | null; options: string[]; stages: StageInFull[] }
  | { kind: "out" }
  | { kind: "nothing" };

/**
 * Part E: why the server refuses a task written for the next stage, or null when it accepts it. `create_task` gives
 * this refusal. The prompt asks the agent for that task only when this is null, so the two cannot disagree.
 */
export function writtenTaskRefusal(current: string, nextStages: number, next: { name: string; owned: boolean }): string | null {
  if (nextStages > 1) return `${current} has more than one next stage. Its owner chooses one when it is done.`;
  if (!next.owned) return `${next.name} has no owner, so it takes no task.`;
  return null;
}

/** The work product a task is one step of, for the prompt. */
/** The stage that a task was opened for, as a run reads it: its key, its owner, its description and the slug of its skill. */
export interface TaskStage {
  review?: StageReview | null;
  key: string;
  name: string;
  owner: string | null;
  description: string;
  skill: string | null;
}

const skillOfStageOfTask = sql<string | null>`(select ps.skill_id from flywheel.pipeline_stages ps where ps.id = "tasks"."work_product_stage_id")`;

/**
 * The skill of a task, as a column. It is the skill that the stage of the task has now. A task with no stage, or with
 * a stage that has no skill, has the skill in `tasks.skill_id`: its agent gave that one with use_skill.
 *
 * Every reader of the skill of a task reads this column or `skillOfTask`. A change of a stage's skill reaches all of
 * them at the next read. A stage task from before this rule has a copy of its stage's skill in `tasks.skill_id`. No
 * reader sees the copy while the stage has a skill, so those rows need no migration.
 *
 * The query that reads the column must call the table `tasks`, with no other alias.
 */
const skillOfTaskColumn = sql<string | null>`coalesce(${skillOfStageOfTask}, "tasks"."skill_id")`;

/** The skill of a task, and whether the stage of the task gives it. Null for a task with no skill. */
export async function skillOfTask(db: Executor, companyId: string, taskId: string): Promise<{ id: string; ofStage: boolean } | null> {
  const [row] = await db
    .select({ id: skillOfTaskColumn, ofStage: sql<boolean>`${skillOfStageOfTask} is not null` })
    .from(tasks)
    .where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId)))
    .limit(1);
  return row?.id ? { id: row.id, ofStage: row.ofStage } : null;
}

export interface WorkProductOfTask {
  ownerDecisions?: { id: string; threadId: string; scope: string; approved: string }[];
  definitionVersion:number;
  definitionReason:string;
  id: string;
  title: string;
  typeId: string;
  label: string;
  /** True for a type that goes out. False for a type the function only tracks. */
  sendsOut: boolean;
  fields: Record<string, unknown>;
  /** The stage the work product is in now. */
  stage: string | null;
  /** The stage the task was opened for. Null for a task with no stage. */
  taskStage: TaskStage | null;
  /** The type's stages in order, each with its owner's name. */
  stages: Array<{ name: string; owner: string | null }>;
  done: DoneOnTask;
  resolution: string | null;
  /** The deliverable document: its current version, the note of that version, who wrote it and the day. Null before the first write. */
  deliverable: { version: number; note: string | null; writer: string | null; writtenOn: string } | null;
  /** The version that the person approved for the send-out, and the day. Null when no person approved one. */
  approved: { version: number; on: string } | null;
  /** Each move and each send-back that has a note, oldest first, at most `MOVE_NOTES_MAX`. */
  moves: Array<{ kind: "sent_back" | "moved"; on: string; by: string | null; from: string; to: string; note: string }>;
  /**
   * The skill of each next stage that `done` gives in full, by the key of the stage. The run writes the task of that
   * stage, so it holds that skill. Empty when the run writes no task of a next stage.
   */
  nextStageSkills: Array<{ stageKey: string; skillId: string }>;
}

/** How many notes of moves the prompt gives. The newest ones stay. */
const MOVE_NOTES_MAX = 10;

const dayOf = (at: Date) => at.toISOString().slice(0, 10);

/**
 * Spec 2026-11-03: the work product of the task, its stages and what done on the task does to it, with the task's
 * resolution. Null for a task with no work product.
 *
 * The rules are the work products service's rules 4 and 6. Done moves the work product when no other task of it is
 * open and its stage has one forward transition. A stage with no forward transition is terminal.
 */
export async function workProductOfTask(db: Executor, companyId: string, taskId: string): Promise<WorkProductOfTask | null> {
  const [row] = await db
    .select({ definitionVersion:workProducts.definitionVersion, definitionReason:workTypeVersions.reason, id: workProducts.id, title: workProducts.title, typeId: deliverableTypes.id, label: deliverableTypes.label, sendsOut: sendsOutSql(), pipelineId: deliverableTypes.pipelineId, functionId: deliverableTypes.businessFunctionId, fields: workProducts.fields, stageId: workProducts.stageId, servedStageId: tasks.workProductStageId, out: sql<boolean>`${workProducts.sentOutAt} is not null or ${workProducts.closedAt} is not null`, resolution: tasks.resolution })
    .from(tasks)
    .innerJoin(workProducts, eq(workProducts.id, tasks.workProductId))
    .innerJoin(deliverableTypes, eq(deliverableTypes.id, workProducts.typeId))
    .innerJoin(workTypeVersions,and(eq(workTypeVersions.typeId,workProducts.typeId),eq(workTypeVersions.version,workProducts.definitionVersion)))
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)))
    .limit(1);
  if (!row) return null;
  const stages = row.pipelineId
    ? await db.select({ id: pipelineStages.id, key: pipelineStages.key, name: pipelineStages.name, description: pipelineStages.description, review: pipelineStages.review, isTerminal: pipelineStages.isTerminal, owner: agents.name, skill: skills.slug, skillId: pipelineStages.skillId }).from(pipelineStages).leftJoin(agents, eq(agents.id, pipelineStages.ownerAgentId)).leftJoin(skills, and(eq(skills.id, pipelineStages.skillId), eq(skills.companyId, companyId))).where(eq(pipelineStages.pipelineId, row.pipelineId)).orderBy(asc(pipelineStages.position), asc(pipelineStages.key))
    : [];
  const edges = row.pipelineId ? await db.select({ fromStageId: pipelineTransitions.fromStageId, toStageId: pipelineTransitions.toStageId }).from(pipelineTransitions).where(eq(pipelineTransitions.pipelineId, row.pipelineId)) : [];
  const at = stages.findIndex((stage) => stage.id === row.stageId);
  const forwardOf = (index: number) => {
    const targets = new Set(edges.filter((edge) => edge.fromStageId === stages[index]?.id).map((edge) => edge.toStageId));
    return stages.filter((stage, later) => later > index && targets.has(stage.id));
  };
  const isTerminal = (index: number) => (edges.length === 0 ? stages[index]?.isTerminal === true : forwardOf(index).length === 0);
  // The stages that the agent writes a task for, in full. `list_stages` reads the same rows.
  const inFull = async (wanted: ReadonlyArray<{ id: string }>): Promise<StageInFull[]> => {
    const all = await stagesInFullOf(db, row.pipelineId!, await listActiveRules(db, companyId, [row.functionId]));
    return wanted.flatMap((stage) => all.filter((one) => one.stageId === stage.id).map((one) => one.stage));
  };
  let done: DoneOnTask = { kind: "nothing" };
  if (row.out) done = { kind: "out" };
  else if (at >= 0) {
    const [others] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(tasks)
      // Part E: a task written for the next stage waits for that stage. Done does not wait for it.
      .where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, row.id), sql`${tasks.id} <> ${taskId}`, sql`${tasks.status} not in ('done', 'cancelled')`, eq(tasks.waitsForStage, false)));
    const forward = forwardOf(at);
    const next = forward[0];
    if ((others?.count ?? 0) > 0) done = { kind: "waits", open: others?.count ?? 0 };
    else if (forward.length > 1) done = { kind: "choice", owner: stages[at]?.owner ?? null, options: forward.map((stage) => stage.name), stages: await inFull(forward) };
    // An owned terminal stage has no next edge. Completing its last task still finishes the work.
    else if (!next && row.servedStageId === row.stageId && isTerminal(at) && stages[at]?.owner) {
      done = row.sendsOut ? { kind: "sends_out" } : { kind: "closes" };
    }
    // A last stage with an owner is work. The server moves the work product into it, and its owner gets the written task.
    else if (next && isTerminal(stages.indexOf(next)) && !next.owner) done = row.sendsOut ? { kind: "sends_out" } : { kind: "closes" };
    else if (next) {
      // Part E: the open task an agent already wrote for the next stage, if any.
      const [written] = await db
        .select({ identifier: tasks.identifier })
        .from(tasks)
        .where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, row.id), eq(tasks.workProductStageId, next.id), eq(tasks.waitsForStage, true), sql`${tasks.status} not in ('done', 'cancelled')`))
        .limit(1);
      const [stage] = next.owner && !written ? await inFull([next]) : [];
      done = { kind: "moves", to: next.name, toKey: next.key, owner: next.owner ?? null, nextStages: forward.length, written: written?.identifier ?? null, stage: stage ?? null };
    }
  }
  // The next stages that the prompt gives in full: the run writes the task of 1 of them.
  const inFullKeys = done.kind === "moves" && done.stage ? [done.stage.key] : done.kind === "choice" ? done.stages.map((stage) => stage.key) : [];
  const nextStageSkills = inFullKeys.flatMap((key) => {
    const skillId = stages.find((stage) => stage.key === key)?.skillId;
    return skillId ? [{ stageKey: key, skillId }] : [];
  });
  const nameOf = (stageId: string | null) => stages.find((stage) => stage.id === stageId)?.name ?? null;
  const taskStage = stages.find((stage) => stage.id === row.servedStageId);
  const [deliverable] = await db
    .select({ version: documentRevisions.revisionNumber, note: documentRevisions.summary, authorKind: documentRevisions.authorKind, authorId: documentRevisions.authorId, createdAt: documentRevisions.createdAt })
    .from(documents)
    .innerJoin(documentRevisions, eq(documentRevisions.id, documents.currentRevisionId))
    .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "work_product"), eq(documents.ownerId, row.id), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY)))
    .limit(1);
  // A yes of a person on a send-out, with the version that the person saw. A release by a rule change is no yes of a person.
  const ofWork = db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.workProductId, row.id)));
  const [approved] = await db
    .select({ version: documentRevisions.revisionNumber, at: taskInteractions.resolvedAt })
    .from(taskInteractions)
    .innerJoin(documentRevisions, sql`${documentRevisions.id}::text = ${taskInteractions.payload}->>'revisionId'`)
    .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.kind, "approve"), eq(taskInteractions.status, "accepted"), eq(taskInteractions.resolvedByKind, "user"), sql`${taskInteractions.payload}->'effect'->>'kind' = 'send_out'`, inArray(sql`(${taskInteractions.payload}->'effect'->>'taskId')::uuid`, ofWork)))
    .orderBy(desc(taskInteractions.resolvedAt))
    .limit(1);
  const moveRows = await db
    .select({ kind: workProductActivity.kind, fromStageId: workProductActivity.fromStageId, toStageId: workProductActivity.toStageId, actorKind: workProductActivity.actorKind, actorId: workProductActivity.actorId, note: workProductActivity.note, createdAt: workProductActivity.createdAt })
    .from(workProductActivity)
    .where(and(eq(workProductActivity.companyId, companyId), eq(workProductActivity.workProductId, row.id), inArray(workProductActivity.kind, ["sent_back", "moved"]), sql`btrim(coalesce(${workProductActivity.note}, '')) <> ''`))
    .orderBy(desc(workProductActivity.createdAt), desc(workProductActivity.id))
    .limit(MOVE_NOTES_MAX);
  const actors = [...moveRows.map((move) => ({ kind: move.actorKind, id: move.actorId })), { kind: deliverable?.authorKind ?? null, id: deliverable?.authorId ?? null }];
  const idsOf = (kind: "agent" | "user") => [...new Set(actors.flatMap((actor) => (actor.kind === kind && actor.id ? [actor.id] : [])))];
  const [agentNames, userNames] = await Promise.all([
    idsOf("agent").length > 0 ? db.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.companyId, companyId), inArray(agents.id, idsOf("agent")))) : [],
    idsOf("user").length > 0 ? db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, idsOf("user"))) : [],
  ]);
  const actorName = (kind: string | null, id: string | null) => (kind === "agent" ? agentNames : kind === "user" ? userNames : []).find((named) => named.id === id)?.name ?? null;
  // The history keeps the id of a stage that was removed. Such a stage has no name now.
  const stageOfMove = (stageId: string | null) => nameOf(stageId) ?? "a removed stage";
  return {
    id: row.id,
    title: row.title,
    typeId: row.typeId,
    label: row.label,
    definitionVersion:row.definitionVersion,definitionReason:row.definitionReason,
    sendsOut: row.sendsOut,
    fields: row.fields as Record<string, unknown>,
    stage: nameOf(row.stageId),
    taskStage: taskStage ? { ...(taskStage.review && { review: taskStage.review }), key: taskStage.key, name: taskStage.name, owner: taskStage.owner ?? null, description: taskStage.description, skill: taskStage.skill ?? null } : null,
    stages: stages.map((stage) => ({ name: stage.name, owner: stage.owner ?? null })),
    done,
    resolution: row.resolution,
    deliverable: deliverable ? { version: deliverable.version, note: deliverable.note, writer: actorName(deliverable.authorKind, deliverable.authorId), writtenOn: dayOf(deliverable.createdAt) } : null,
    ownerDecisions: (await productBaselines(db, companyId, row.id)).map(({ id, threadId, scope, approved }) => ({ id, threadId, scope, approved })),
    approved: approved?.at ? { version: approved.version, on: dayOf(approved.at) } : null,
    moves: moveRows.reverse().map((move) => ({ kind: move.kind as "sent_back" | "moved", on: dayOf(move.createdAt), by: actorName(move.actorKind, move.actorId), from: stageOfMove(move.fromStageId), to: stageOfMove(move.toStageId), note: move.note ?? "" })),
    nextStageSkills,
  };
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
    .select({ key: measures.key, name: measures.name, unit: measures.unit, sourceBinding: measures.sourceBinding })
    .from(measures)
    // In the order the function's tiles show them. A measure with no KPI row comes last.
    .leftJoin(kpis, eq(kpis.measureId, measures.id))
    .where(and(eq(measures.companyId, companyId), eq(measures.businessFunctionId, functionId), eq(measures.source, "count")))
    .orderBy(sql`${kpis.position} asc nulls last`, asc(measures.key));
  const counts: FunctionCount[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const counter = counterFor(row.sourceBinding);
    // A measure two KPIs read comes back twice from the join. It is one count.
    if (seen.has(row.key)) continue;
    seen.add(row.key);
    if (counter) {
      const value = await counter(db, companyId, functionId);
      if (value !== null) counts.push({ name: row.name, value, unit: row.unit });
    }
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
    .select({ id: businessFunctions.id, solutionKey: businessFunctions.solutionKey })
    .from(tasks)
    .innerJoin(businessFunctions, eq(businessFunctions.id, tasks.businessFunctionId))
    .where(and(eq(tasks.id, taskId), eq(tasks.companyId, companyId)))
    .limit(1);
  const solution = row ? await functionDefinition(db, row.id, row.solutionKey) : null;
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

/**
 * The function whose stages a pipeline holds: the function that the pipeline points at, else the function that
 * points at the pipeline. 2 functions can point at 1 pipeline. The oldest one is the answer, so it is the same each time.
 */
export async function functionOfPipeline(db: Executor, companyId: string, pipelineId: string): Promise<{ id: string; name: string; teamId: string } | null> {
  const [pipeline] = await db.select({ businessFunctionId: pipelines.businessFunctionId }).from(pipelines).where(and(eq(pipelines.companyId, companyId), eq(pipelines.id, pipelineId))).limit(1);
  const [fn] = await db
    .select({ id: businessFunctions.id, name: businessFunctions.name, teamId: businessFunctions.teamId })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), pipeline?.businessFunctionId ? eq(businessFunctions.id, pipeline.businessFunctionId) : eq(businessFunctions.pipelineId, pipelineId)))
    .orderBy(asc(businessFunctions.createdAt), asc(businessFunctions.id))
    .limit(1);
  return fn ?? null;
}

/** Each pipeline of a function: the one it points at, and any that points at it. A type's own stages point at it too. */
export async function pipelineIdsOfFunction(db: Executor, companyId: string, fn: { id: string; pipelineId: string | null }): Promise<string[]> {
  const rows = await db
    .select({ id: pipelines.id })
    .from(pipelines)
    .where(and(eq(pipelines.companyId, companyId), fn.pipelineId ? or(eq(pipelines.businessFunctionId, fn.id), eq(pipelines.id, fn.pipelineId)) : eq(pipelines.businessFunctionId, fn.id)))
    .orderBy(asc(pipelines.createdAt), asc(pipelines.id));
  return rows.map((row) => row.id);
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

/**
 * Spec 2026-11-03: the functions an agent works for. An agent of one function works for that function, also in a
 * team with two. An agent with no function works for every function of its team. An agent on no team works for none.
 */
export async function functionsOfItsTeam(db: Executor, companyId: string, agentId: string): Promise<string[]> {
  const [agent] = await db.select({ teamId: agents.teamId, businessFunctionId: agents.businessFunctionId }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId))).limit(1);
  if (!agent?.teamId) return [];
  const own = await functionOfAgent(db, companyId, { id: agentId, businessFunctionId: agent.businessFunctionId });
  const ofTeam = await db.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, agent.teamId))).orderBy(asc(businessFunctions.id));
  const ids = ofTeam.map((row) => row.id);
  return own && ids.includes(own) ? [own] : ids;
}

/**
 * Issue #7: the function a new task takes from the agent it is assigned to, when the task has none of its own. That
 * is the agent's own function (see `functionOfAgent`), else its team's function when the team has exactly one. Null
 * when the agent has neither, or its team has several and nothing says which.
 */
export async function functionOfAssignee(db: Executor, companyId: string, agentId: string): Promise<string | null> {
  const [agent] = await db.select({ teamId: agents.teamId, businessFunctionId: agents.businessFunctionId }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId))).limit(1);
  if (!agent) return null;
  const own = await functionOfAgent(db, companyId, { id: agentId, businessFunctionId: agent.businessFunctionId });
  if (own) return own;
  if (!agent.teamId) return null;
  const ofTeam = await db.select({ id: businessFunctions.id }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.teamId, agent.teamId))).limit(2);
  return ofTeam.length === 1 ? ofTeam[0]!.id : null;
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

/** The team of a function. Null when the organization has no such function. */
export async function teamOfFunctionId(db: Executor, companyId: string, functionId: string | null): Promise<string | null> {
  if (!functionId) return null;
  const [row] = await db.select({ teamId: businessFunctions.teamId }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId))).limit(1);
  return row?.teamId ?? null;
}

/** The teams this agent leads, by id. Empty for an agent that leads none. */
export async function teamsLedBy(db: Executor, companyId: string, agentId: string): Promise<string[]> {
  const rows = await db.select({ id: teams.id }).from(teams).where(and(eq(teams.companyId, companyId), eq(teams.leadAgentId, agentId)));
  return rows.map((row) => row.id);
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
      sendsOut: sendsOutSql(),
      completedBy: deliverableTypes.completedBy,
      fields: deliverableTypes.fields,
      businessFunctionId: businessFunctions.id,
      functionName: businessFunctions.name,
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
    sendsOut: row.sendsOut,
    completedBy: row.completedBy,
    fields: row.fields.map((f) => ({ name: f.name, required: f.required === true })),
  }));
}

/** One open task of the agent's team, as a run with no task lists it. */
export interface TeamOpenTask {
  identifier: string;
  title: string;
  status: string;
  assignee: string | null;
  blockedReasonCode: string | null;
  blockedReasonParams: Record<string, unknown> | null;
}

/**
 * The open tasks of the agent's team, oldest change first, and whether the agent leads it. A task is in the team when
 * its function is, or, with no function, when its assignee is. Null when the agent is in no team.
 */
export async function teamOpenWork(db: Executor, companyId: string, agentId: string, limit = 25): Promise<{ leads: boolean; tasks: TeamOpenTask[] } | null> {
  const [me] = await db.select({ teamId: agents.teamId }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId))).limit(1);
  if (!me?.teamId) return null;
  const [team] = await db.select({ leadAgentId: teams.leadAgentId }).from(teams).where(eq(teams.id, me.teamId)).limit(1);
  const rows = await db
    .select({ identifier: tasks.identifier, title: tasks.title, status: tasks.status, assignee: agents.name, blockedReasonCode: tasks.blockedReasonCode, blockedReasonParams: tasks.blockedReasonParams })
    .from(tasks)
    .leftJoin(businessFunctions, eq(businessFunctions.id, tasks.businessFunctionId))
    .leftJoin(agents, and(eq(tasks.assigneeKind, "agent"), eq(agents.id, tasks.assigneeId)))
    .where(and(eq(tasks.companyId, companyId), sql`${tasks.status} not in ('done', 'cancelled')`, sql`coalesce(${businessFunctions.teamId}, ${tasks.teamId}, ${agents.teamId}) = ${me.teamId}`))
    .orderBy(asc(tasks.updatedAt))
    .limit(limit);
  return { leads: team?.leadAgentId === agentId, tasks: rows.map((row) => ({ ...row, blockedReasonParams: (row.blockedReasonParams as Record<string, unknown> | null) ?? null })) };
}
