import { PLAN_ROUTINE_KEY } from "./kept-routines";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, type SQL } from "drizzle-orm";
import { agents, goals, businessFunctions, newId, routineRevisions, routineRuns, routineSkills, routineTriggers, routines, runs, skills, taskComments, tasks, type Database, type Executor } from "@hindsightai/db";
import type {
  Actor,
  Routine,
  RoutineCreate,
  RoutineFireOutcome,
  RoutineNextFires,
  RoutineOnOverlap,
  RoutinePatch,
  RoutineRevision,
  RoutineRun,
  RoutineRunTrigger,
  RoutineSchedule,
  RoutineSkill,
  RoutineTrigger,
  RoutineTriggerCreate,
  RoutineTriggerPatch,
  Task,
  TaskCreateArgs,
  TaskStatus,
} from "@hindsightai/shared";
import type { RequestActor } from "../auth/current-actor";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { findCompanyById } from "../repos/companies";
import type { Logger } from "../log";
import { ScheduleError, canonicalSchedule, describeSchedule, nextDueAt, nextFires, validateSchedule } from "./routine-schedule";
import { hashSecret, mintPublicId, mintSecret, secretMatches } from "./routine-secrets";
import { ONLY_THE_LEAD, requireLeadWhenAgent, requireOnTeam } from "./team-lead";
import { linkOf, NO_REASON_LINK, reasonColumnsOf, type ReasonColumns } from "./reason-links";
import { pilotPendingWithin } from "./getting-started";
import { bySlugFor, readableBy } from "../repos/skill-scope";
import { existingDocumentIds, requireAttachable } from "./attached-documents";

export interface RoutineServiceDeps {
  db: Database;
  log: Logger;
  /** The task service's own transactional create, so a materialised task is indistinguishable from any other. */
  tasks: {
    createWithin(tx: Executor, companyId: string, input: TaskCreateArgs, actor: RequestActor | null, extra?: { routineRunId?: string; plannedRoutineId?: string }): Promise<Task>;
    /** Task C4: `runSoonWithin` writes the new reasons on the open task of the routine. */
    addCommentInTx(tx: Executor, companyId: string, taskId: string, input: { body: string }, actor: RequestActor | null): Promise<unknown>;
  };
  now?: () => Date;
  /** For the public URL on a trigger. Absent in tests, where the path alone is what matters. */
  publicBaseUrl?: string | undefined;
}

/** A trigger due longer ago than this has been missed. The sweep runs each tick, well inside it. */
const LATE_AFTER_MS = 5 * 60_000;

/** The most runs a routine fires for the windows it missed while it was off. */
const CATCH_UP_CAP = 3;

/** The detail of a firing the clock made while the routine was off. Catch-up counts from the run before these. */
const OFF_DETAIL = "The routine is off.";

/**
 * The overlap policy a write asks for.
 *
 * `onOverlap` wins. A writer from before the policy sends `skipWhenOpen`: on is `skip`, off is `queue_all`.
 */
function overlapOf(input: { onOverlap?: RoutineOnOverlap | undefined; skipWhenOpen?: boolean | undefined }): RoutineOnOverlap | undefined {
  if (input.onOverlap !== undefined) return input.onOverlap;
  if (input.skipWhenOpen === undefined) return undefined;
  return input.skipWhenOpen ? "skip" : "queue_all";
}

type RoutineRow = typeof routines.$inferSelect;
type TriggerRow = typeof routineTriggers.$inferSelect;
type RunRow = typeof routineRuns.$inferSelect;

interface ScheduleChange {
  version: 1;
  triggerId: string;
  before: RoutineSchedule;
  after: RoutineSchedule;
}

/** The task a firing made, as the run row shows it. Null for a firing that made nothing. */
interface RunTask {
  identifier: string;
  status: TaskStatus;
  summary: string | null;
}

/**
 * Only the fields a revision is about: the definition, not the bookkeeping.
 *
 * A revision keeps the skills as slugs. A restore resolves them again.
 */
const definitionOf = (row: RoutineRow, skillSlugs: string[]): Record<string, unknown> => ({
  name: row.name,
  description: row.description,
  instructions: row.instructions,
  taskTitle: row.taskTitle,
  agentId: row.agentId,
  priority: row.priority,
  enabled: row.enabled,
  skipWhenOpen: row.skipWhenOpen,
  onOverlap: row.onOverlap,
  onMissed: row.onMissed,
  skipWhenQuiet: row.skipWhenQuiet,
  skills: skillSlugs,
  documentIds: row.documentIds,
});

/** What a routine does with a slug that names no skill its team reads: refuse the write, or leave the slug out. */
type UnknownSkill = "refuse" | "skip";

/** The message for a slug that names no skill of the routine's team and no organization skill. */
export const NO_SUCH_SKILL = (slug: string) => `Your team has no skill called ${slug}.`;

/**
 * Plan 2026-11-24, Part B: the ids of the skills that the slugs name, as the run prompt reads them.
 *
 * The team is the team of the routine's function. A routine with no function reads organization skills only.
 */
async function resolveSkills(exec: Executor, companyId: string, businessFunctionId: string | null, slugs: readonly string[], unknown: UnknownSkill): Promise<string[]> {
  const wanted = [...new Set(slugs)];
  if (wanted.length === 0) return [];
  const [fn] = businessFunctionId
    ? await exec.select({ teamId: businessFunctions.teamId }).from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, businessFunctionId))).limit(1)
    : [];
  const rows = await exec
    .select({ id: skills.id, slug: skills.slug, teamId: skills.teamId })
    .from(skills)
    .where(and(eq(skills.companyId, companyId), inArray(skills.slug, wanted), readableBy(fn?.teamId ?? null)));
  const bySlug = bySlugFor(rows);
  const ids: string[] = [];
  for (const slug of wanted) {
    const found = bySlug.get(slug);
    if (found) ids.push(found.id);
    else if (unknown === "refuse") throw new ValidationError(NO_SUCH_SKILL(slug), { field: "skills", slug });
  }
  return ids;
}

/** Replace the routine's skills with these. */
async function putSkills(tx: Executor, routineId: string, skillIds: readonly string[]): Promise<void> {
  await tx.delete(routineSkills).where(eq(routineSkills.routineId, routineId));
  if (skillIds.length > 0) await tx.insert(routineSkills).values(skillIds.map((skillId) => ({ routineId, skillId })));
}

/** The skills of each routine, by slug. */
async function skillsOf(exec: Executor, routineIds: readonly string[]): Promise<Map<string, RoutineSkill[]>> {
  const out = new Map<string, RoutineSkill[]>();
  if (routineIds.length === 0) return out;
  const rows = await exec
    .select({ routineId: routineSkills.routineId, id: skills.id, slug: skills.slug, name: skills.name, description: skills.description })
    .from(routineSkills)
    .innerJoin(skills, eq(skills.id, routineSkills.skillId))
    .where(inArray(routineSkills.routineId, [...routineIds]))
    .orderBy(asc(skills.slug));
  for (const { routineId, ...skill } of rows) out.set(routineId, [...(out.get(routineId) ?? []), skill]);
  return out;
}

/**
 * `{date}`, `{time}` and `{name}` in the task title.
 *
 * Without this a month of daily runs is thirty tasks with the same name, and the list is unreadable — which
 * is the whole reason the field is a template rather than a string.
 */
export function renderTaskTitle(template: string, routineName: string, at: Date): string {
  const date = at.toISOString().slice(0, 10);
  const time = at.toISOString().slice(11, 16);
  return template.replaceAll("{date}", date).replaceAll("{time}", time).replaceAll("{name}", routineName);
}

/** What a run records when the routine has documents that someone deleted. */
const DOCUMENTS_DELETED = (count: number) => (count === 1 ? "1 document of the routine is deleted. The task does not have it." : `${count} documents of the routine are deleted. The task does not have them.`);

/** Task 9.4: why a routine of a function did not run before its plan was accepted. */
export const ROUTINE_WAITS_FOR_PLAN = (name: string) => `The plan of ${name} is not accepted yet. Its routines run after that.`;
/** Plan 2026-12-01: why a routine of a function whose entry has a pilot did not run before the boss approved the pilot. */
export const ROUTINE_WAITS_FOR_PILOT = (name: string) => `The boss has not approved the pilot of ${name} yet. Its routines run after that.`;
/** Task 9.4: why a routine of a function did not run before the lead hired the agent that owns it. */
export const ROUTINE_HAS_NO_OWNER = "Nobody owns this routine yet. The team lead gives it to the agent it hires for the role.";

/** A revision per change, including the first, so a routine is never a definition with no history. */
export async function writeRoutineRevision(tx: Executor, companyId: string, row: RoutineRow, summary: string | null, actor: RequestActor | null, reason: ReasonColumns = NO_REASON_LINK, scheduleChange?: ScheduleChange): Promise<void> {
  const [last] = await tx
    .select({ revisionNumber: routineRevisions.revisionNumber })
    .from(routineRevisions)
    .where(eq(routineRevisions.routineId, row.id))
    .orderBy(desc(routineRevisions.revisionNumber))
    .limit(1);
  const revisionNumber = (last?.revisionNumber ?? 0) + 1;
  const skillSlugs = ((await skillsOf(tx, [row.id])).get(row.id) ?? []).map((skill) => skill.slug);
  const [run] = actor?.runId ? await tx.select({taskId:runs.taskId}).from(runs)
    .where(and(eq(runs.companyId,companyId),eq(runs.id,actor.runId))) : [];
  await tx.insert(routineRevisions).values({
    id: newId(),
    companyId,
    routineId: row.id,
    taskId: run?.taskId ?? null,
    revisionNumber,
    definition: { ...definitionOf(row, skillSlugs), ...(scheduleChange && { scheduleChange }) },
    summary,
    authorKind: actor?.kind ?? null,
    authorId: actor?.id ?? null,
    ...reason,
  });
}

export function createRoutineService(deps: RoutineServiceDeps) {
  const { db, log } = deps;
  const now = deps.now ?? (() => new Date());

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  const publicUrlOf = (publicId: string | null): string | null =>
    publicId === null ? null : `${deps.publicBaseUrl ?? ""}/api/v1/routine-triggers/public/${publicId}/fire`;

  const toTrigger = (row: TriggerRow): RoutineTrigger => ({
    id: row.id,
    kind: row.kind,
    enabled: row.enabled,
    schedule: (row.schedule as RoutineSchedule | null) ?? null,
    describes: row.schedule ? describeSchedule(row.schedule as RoutineSchedule) : "When something posts to its address",
    nextDueAt: row.nextDueAt?.toISOString() ?? null,
    lastFiredAt: row.lastFiredAt?.toISOString() ?? null,
    publicId: row.publicId,
    publicUrl: publicUrlOf(row.publicId),
    secretRotatedAt: row.secretRotatedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  });

  const toRun = (row: RunRow, routineName: string, task: RunTask | null): RoutineRun => ({
    id: row.id,
    routineId: row.routineId,
    routineName,
    triggerId: row.triggerId,
    trigger: row.trigger,
    outcome: row.outcome,
    taskId: row.taskId,
    taskIdentifier: task?.identifier ?? null,
    taskStatus: task?.status ?? null,
    summary: task?.summary ?? null,
    detail: row.detail,
    startedBy: row.startedByKind && row.startedById ? ({ kind: row.startedByKind, id: row.startedById } as Actor) : null,
    createdAt: row.createdAt.toISOString(),
  });

  /**
   * The firings with their task, newest first.
   *
   * The summary is the newest one an agent wrote on the task. A run that has started and not finished has none
   * yet, so runs without one are left out: the sentence from the last finished run stays until the next one
   * replaces it. The company filter keeps the scan off every other company's runs.
   */
  const runRows = (companyId: string, where?: SQL) => {
    const newest = db
      .selectDistinctOn([runs.taskId], { taskId: runs.taskId, summary: runs.summary })
      .from(runs)
      .where(and(eq(runs.companyId, companyId), isNotNull(runs.summary)))
      .orderBy(runs.taskId, desc(runs.createdAt))
      .as("newest_run");
    return db
      .select({ run: routineRuns, routineName: routines.name, taskIdentifier: tasks.identifier, taskStatus: tasks.status, summary: newest.summary })
      .from(routineRuns)
      .innerJoin(routines, eq(routines.id, routineRuns.routineId))
      .leftJoin(tasks, eq(tasks.id, routineRuns.taskId))
      .leftJoin(newest, eq(newest.taskId, tasks.id))
      .where(and(eq(routineRuns.companyId, companyId), where))
      .orderBy(desc(routineRuns.createdAt));
  };

  const taskOf = (row: { taskIdentifier: string | null; taskStatus: TaskStatus | null; summary: string | null }): RunTask | null =>
    row.taskIdentifier !== null && row.taskStatus !== null ? { identifier: row.taskIdentifier, status: row.taskStatus, summary: row.summary } : null;

  /** One routine, assembled with the three things its row in the list shows: triggers, last run, next due. */
  async function assemble(companyId: string, rows: RoutineRow[]): Promise<Routine[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const triggers = await db.select().from(routineTriggers).where(inArray(routineTriggers.routineId, ids)).orderBy(asc(routineTriggers.createdAt));
    const firings = await runRows(companyId, inArray(routineRuns.routineId, ids));
    const revisions = await db.select({ routineId: routineRevisions.routineId, revisionNumber: routineRevisions.revisionNumber }).from(routineRevisions).where(inArray(routineRevisions.routineId, ids));
    const skillsByRoutine = await skillsOf(db, ids);
    const agentRows = await db.select({ id: agents.id, name: agents.name }).from(agents).where(eq(agents.companyId, companyId));
    const agentName = new Map(agentRows.map((row) => [row.id, row.name]));

    const at = now().getTime();
    return rows.map((row) => {
      const mine = triggers.filter((trigger) => trigger.routineId === row.id);
      const lastRunRow = firings.find((entry) => entry.run.routineId === row.id);
      const due = mine
        .filter((trigger) => trigger.enabled && trigger.nextDueAt !== null)
        .map((trigger) => trigger.nextDueAt as Date)
        .sort((a, b) => a.getTime() - b.getTime())[0];
      const revisionCount = revisions.filter((entry) => entry.routineId === row.id).length;
      return {
        id: row.id,
        name: row.name,
        description: row.description,
        instructions: row.instructions,
        taskTitle: row.taskTitle,
        agentId: row.agentId,
        agentName: row.agentId ? (agentName.get(row.agentId) ?? null) : null,
        businessFunctionId: row.businessFunctionId,
        priority: row.priority,
        enabled: row.enabled,
        skipWhenOpen: row.onOverlap === "skip",
        onOverlap: row.onOverlap,
        onMissed: row.onMissed,
        skipWhenQuiet: row.skipWhenQuiet,
        keptKey: row.keptKey,
        skills: skillsByRoutine.get(row.id) ?? [],
        documentIds: row.documentIds,
        triggers: mine.map(toTrigger),
        lastRun: lastRunRow ? toRun(lastRunRow.run, row.name, taskOf(lastRunRow)) : null,
        nextDueAt: due?.toISOString() ?? null,
        late: due !== undefined && due.getTime() < at - LATE_AFTER_MS,
        lateSince: due !== undefined && due.getTime() < at - LATE_AFTER_MS ? due.toISOString() : null,
        // Not floored at one. Revision 1 is written by the transaction that creates the routine, so a zero
        // here would be a real defect, and a `Math.max` would hide exactly the defect worth seeing.
        revisionCount,
        createdBy: row.createdByKind && row.createdById ? ({ kind: row.createdByKind, id: row.createdById } as Actor) : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  /** An agent changes a routine only as the lead of the routine's function, and gives the reason. A person passes. */
  async function requireLeadOfRoutine(exec: Executor, companyId: string, row: RoutineRow, actor: RequestActor | null, reason: string | undefined): Promise<void> {
    if (actor?.kind !== "agent") return;
    if (!row.businessFunctionId) throw new ForbiddenError(ONLY_THE_LEAD, { routineId: row.id, agentId: actor.id });
    await requireLeadWhenAgent(exec, companyId, row.businessFunctionId, actor, reason);
  }

  async function lockRoutine(tx: Executor, companyId: string, routineId: string): Promise<RoutineRow> {
    const [row] = await tx.select().from(routines).where(and(eq(routines.companyId, companyId), eq(routines.id, routineId))).for("update");
    if (!row) throw new NotFoundError("Routine not found", { routineId });
    return row;
  }

  async function loadRow(companyId: string, routineId: string): Promise<RoutineRow> {
    const [row] = await db.select().from(routines).where(and(eq(routines.companyId, companyId), eq(routines.id, routineId))).limit(1);
    if (!row) throw new NotFoundError("Routine not found", { routineId });
    return row;
  }

  async function one(companyId: string, routineId: string): Promise<Routine> {
    const assembled = await assemble(companyId, [await loadRow(companyId, routineId)]);
    const found = assembled[0];
    if (!found) throw new NotFoundError("Routine not found", { routineId });
    return found;
  }

  function scheduleOrThrow(schedule: RoutineSchedule | null, kind: "schedule" | "public"): RoutineSchedule | null {
    if (kind === "public") {
      if (schedule) throw new ValidationError("A public trigger fires when something posts to it, not on a clock", { field: "schedule" });
      return null;
    }
    if (!schedule) throw new ValidationError("A schedule trigger needs a schedule", { field: "schedule" });
    try {
      validateSchedule(schedule);
    } catch (err) {
      if (err instanceof ScheduleError) throw new ValidationError(err.message, { field: "schedule" });
      throw err;
    }
    return schedule;
  }

  /** Both callers hold the routine lock. A routine patch must identify exactly one clock. */
  async function editTrigger(tx: Executor, routine: RoutineRow, triggerId: string | null, input: RoutineTriggerPatch) {
    const rows = await tx.select().from(routineTriggers).where(and(
      eq(routineTriggers.companyId, routine.companyId),
      eq(routineTriggers.routineId, routine.id),
      triggerId === null ? eq(routineTriggers.kind, "schedule") : eq(routineTriggers.id, triggerId),
    )).orderBy(asc(routineTriggers.id)).for("update");
    if (triggerId === null && rows.length !== 1) {
      throw new ValidationError(rows.length === 0 ? "This routine has no schedule to change." : "This routine has more than one schedule. Change each one on the routine's page.", { field: "schedule", routineId: routine.id });
    }
    const existing = rows[0];
    if (!existing) throw new NotFoundError("Trigger not found", { triggerId });
    const previous = existing.schedule ? canonicalSchedule(existing.schedule as RoutineSchedule) : null;
    let schedule: RoutineSchedule | null = previous;
    if (input.schedule !== undefined) {
      const validated = scheduleOrThrow(input.schedule, existing.kind);
      schedule = validated ? canonicalSchedule(validated) : null;
    }
    const clockChanged = JSON.stringify(previous) !== JSON.stringify(schedule);
    const enabled = input.enabled ?? existing.enabled;
    const resumed = enabled && !existing.enabled;
    if (!clockChanged && enabled === existing.enabled) return { updated: existing, resumed, receipt: undefined };
    const at = now();
    const [updated] = await tx.update(routineTriggers).set({
      enabled,
      ...(clockChanged && { schedule }),
      ...((resumed || clockChanged) && { nextDueAt: schedule ? nextDueAt(schedule, at) : null }),
      updatedAt: at,
    }).where(eq(routineTriggers.id, existing.id)).returning();
    if (!updated) throw new NotFoundError("Trigger not found", { triggerId });
    const receipt: ScheduleChange | undefined = clockChanged && previous && updated.schedule
      ? { version: 1, triggerId: updated.id, before: previous, after: canonicalSchedule(updated.schedule as RoutineSchedule) }
      : undefined;
    return { updated, resumed, receipt };
  }

  async function insertTrigger(tx: Executor, companyId: string, routineId: string, input: RoutineTriggerCreate): Promise<{ row: TriggerRow; secret: string | null }> {
    const schedule = scheduleOrThrow(input.schedule, input.kind);
    const secret = input.kind === "public" ? mintSecret() : null;
    const [row] = await tx
      .insert(routineTriggers)
      .values({
        id: newId(),
        companyId,
        routineId,
        kind: input.kind,
        enabled: input.enabled,
        schedule,
        // From now, not from zero: a routine created at 09:05 with an hourly interval first runs at 10:05.
        nextDueAt: schedule ? nextDueAt(schedule, now()) : null,
        publicId: input.kind === "public" ? mintPublicId() : null,
        secretHash: secret ? hashSecret(secret) : null,
        secretRotatedAt: secret ? now() : null,
      })
      .returning();
    if (!row) throw new Error("the trigger vanished after insert");
    return { row, secret };
  }

  /**
   * P11c D3: the insert, the first revision and the first trigger, inside the caller's transaction.
   *
   * `create` below wraps this. The caller of this one already holds the company lock and is mid-decision, so there
   * is no `requireCompany` here: it reads through `db` and would look outside the transaction it is called from.
   * It answers the id rather than a `Routine`, because `assemble` reads through `db` too and the row is not
   * committed yet.
   */
  async function createWithin(tx: Executor, companyId: string, input: RoutineCreate, actor: RequestActor | null, options: { unknownSkills?: UnknownSkill; keptKey?: string } = {}): Promise<{ id: string; secret: string | null }> {
    const id = newId();
    const skillIds = await resolveSkills(tx, companyId, input.businessFunctionId, input.skills ?? [], options.unknownSkills ?? "refuse");
    const documentIds = [...new Set(input.documentIds)];
    await requireAttachable(tx, companyId, documentIds, actor);
    const onOverlap = overlapOf(input) ?? "skip";
    const [row] = await tx
      .insert(routines)
      .values({
        id,
        companyId,
        name: input.name.trim(),
        description: input.description,
        instructions: input.instructions,
        taskTitle: input.taskTitle.trim(),
        agentId: input.agentId,
        businessFunctionId: input.businessFunctionId,
        documentIds,
        priority: input.priority,
        enabled: input.enabled,
        skipWhenOpen: onOverlap === "skip",
        onOverlap,
        onMissed: input.onMissed ?? "skip",
        skipWhenQuiet: input.skipWhenQuiet ?? false,
        // Part C: only the server sets the key, in `kept-routines.ts`. The API has no field for it.
        keptKey: options.keptKey ?? null,
        // Part 6, Task 6.2: why the routine was created after the install. The progress route lists it.
        reason: input.reason ?? null,
        createdByKind: actor?.kind ?? null,
        createdById: actor?.id ?? null,
      })
      .returning();
    if (!row) throw new Error("the routine vanished after insert");
    await putSkills(tx, id, skillIds);
    await writeRoutineRevision(tx, companyId, row, "Created", actor);
    if (!input.trigger) return { id, secret: null };
    return { id, secret: (await insertTrigger(tx, companyId, id, input.trigger)).secret };
  }

  /**
   * One firing.
   *
   * Every path through this writes a `routine_runs` row, including the ones that produce nothing: "it is
   * off", "the last one is still open" and "it fired and failed" are three different answers to *why is
   * there no task today*, and an empty table answers none of them.
   */
  async function fire(
    companyId: string,
    routineId: string,
    options: { trigger: RoutineRunTrigger; triggerId: string | null; actor: RequestActor | null; at?: Date },
  ): Promise<RoutineRun> {
    const at = options.at ?? now();
    const row = await loadRow(companyId, routineId);

    const record = async (outcome: "materialised" | "skipped" | "refused", detail: string, taskId: string | null, tx?: Executor, id?: string): Promise<RunRow> => {
      const [run] = await (tx ?? db)
        .insert(routineRuns)
        .values({
          id: id ?? newId(),
          companyId,
          routineId,
          triggerId: options.triggerId,
          trigger: options.trigger,
          outcome,
          taskId,
          detail,
          startedByKind: options.actor?.kind ?? null,
          startedById: options.actor?.id ?? null,
        })
        .returning();
      if (!run) throw new Error("the run vanished after insert");
      return run;
    };

    // A test fire proves the wiring and nothing else: it never writes a task, which is what makes it safe to
    // press while somebody is still working out whether their webhook arrives.
    if (options.trigger === "test") {
      return toRun(await record("skipped", "Test fire: the address and the secret are right, and nothing was created.", null), row.name, null);
    }
    if (!row.enabled) {
      return toRun(await record("skipped", OFF_DETAIL, null), row.name, null);
    }
    /*
     * A function that is still setting up has work nobody has done yet.
     *
     * The catalog says nothing happens until the person answers, and the clock did not know that. A routine
     * fired on its cron while the function waited for the one answer and the one sign-in that start it, so an
     * agent went to work on a channel that did not exist. The run is recorded as skipped, with the reason, so
     * the routine page shows why rather than showing nothing.
     */
    let plannedRoutineId: string | null = null;
    if (row.businessFunctionId) {
      const [fn] = await db.select({ name: businessFunctions.name, status: businessFunctions.status, optionalPlanning: businessFunctions.optionalPlanning, planAcceptedAt: businessFunctions.planAcceptedAt, kickoffPath: businessFunctions.kickoffPath, solutionKey: businessFunctions.solutionKey }).from(businessFunctions).where(eq(businessFunctions.id, row.businessFunctionId)).limit(1);
      if (fn && fn.status === "setting_up") {
        return toRun(await record("skipped", `${fn.name} is still setting up. It runs once the work it waits on is done.`, null), row.name, null);
      }
      if (!fn || fn.status !== "running") {
        return toRun(await record("skipped", "The business function is not running.", null), row.name, null);
      }
      if (fn.optionalPlanning && options.trigger === "schedule" && row.keptKey === PLAN_ROUTINE_KEY) {
        const [goal] = await db.select({ id: goals.id }).from(goals).where(and(
          eq(goals.companyId, companyId), eq(goals.businessFunctionId, row.businessFunctionId), eq(goals.status, "active"),
        )).limit(1);
        if (!goal) return toRun(await record("skipped", "No active goals to schedule.", null), row.name, null);
      }
      if (!fn.optionalPlanning && fn.planAcceptedAt === null) {
        return toRun(await record("skipped", ROUTINE_WAITS_FOR_PLAN(fn.name), null), row.name, null);
      }
      // Retain the commission on the task even if the routine and its run history are later deleted.
      if (!row.keptKey) plannedRoutineId = row.id;
      // Plan 2026-12-01: an entry with a pilot starts its routines when the boss approves the pilot.
      if (await pilotPendingWithin(db, companyId, row.businessFunctionId, fn)) {
        return toRun(await record("skipped", ROUTINE_WAITS_FOR_PILOT(fn.name), null), row.name, null);
      }
      // Task 9.4: the install writes a routine for each role. The lead hires its owner after the plan is accepted.
      // A routine of a function made by hand may have no owner, as before.
      if (fn.solutionKey !== "" && !row.agentId) {
        return toRun(await record("skipped", ROUTINE_HAS_NO_OWNER, null), row.name, null);
      }
    }
    // The overlap policy. `skip` allows one open task, `queue_one` allows a second behind it, `queue_all` any number.
    if (row.onOverlap !== "queue_all") {
      const open = await db
        .select({ id: tasks.id, identifier: tasks.identifier })
        .from(tasks)
        .innerJoin(routineRuns, eq(routineRuns.id, tasks.routineRunId))
        .where(and(eq(routineRuns.routineId, routineId), inArray(tasks.status, ["todo", "in_progress", "in_review", "blocked"])))
        .orderBy(asc(tasks.createdAt))
        .limit(2);
      const [stillOpen, queued] = open;
      if (row.onOverlap === "skip" && stillOpen) {
        return toRun(await record("skipped", `The last one it made (${stillOpen.identifier}) is still open.`, null), row.name, null);
      }
      if (row.onOverlap === "queue_one" && stillOpen && queued) {
        return toRun(await record("skipped", `${stillOpen.identifier} is still open and ${queued.identifier} waits behind it.`, null), row.name, null);
      }
    }
    /*
     * A quiet day. "Changed" is a task of the function with an update after the routine's last task. A task a
     * routine made does not count, so its own output is not a change. A routine with no function has nothing to
     * watch, so it never skips for quiet.
     */
    if (row.skipWhenQuiet && row.businessFunctionId) {
      const [last] = await db
        .select({ createdAt: routineRuns.createdAt })
        .from(routineRuns)
        .where(and(eq(routineRuns.routineId, routineId), eq(routineRuns.outcome, "materialised")))
        .orderBy(desc(routineRuns.createdAt))
        .limit(1);
      if (last) {
        const [changed] = await db
          .select({ id: tasks.id })
          .from(tasks)
          .where(and(eq(tasks.companyId, companyId), eq(tasks.businessFunctionId, row.businessFunctionId), isNull(tasks.routineRunId), gt(tasks.updatedAt, last.createdAt)))
          .limit(1);
        if (!changed) return toRun(await record("skipped", "Nothing changed since the last run.", null), row.name, null);
      }
    }

    /**
     * The task and the run land in one transaction, and the run id is minted before either.
     *
     * The order matters twice. The run row cannot be written first and updated afterwards, because
     * `routine_runs_task_shape` forbids a materialised run with no task — the database refuses to hold the
     * half-state even for an instant, which is exactly what asking for the constraint bought. And the task
     * cannot be written without the stamp, because a task with no stamp is invisible to the list's routine
     * filter. So the id comes first, the task carries it, and the run arrives already naming its task.
     */
    try {
      const { run, task } = await db.transaction(async (tx) => {
        const runId = newId();
        const documentIds = await existingDocumentIds(tx, companyId, row.documentIds);
        const deleted = row.documentIds.length - documentIds.length;
        const task = await deps.tasks.createWithin(
          tx,
          companyId,
          {
            title: renderTaskTitle(row.taskTitle, row.name, at),
            description: row.instructions,
            status: "todo",
            priority: row.priority,
            assignee: row.agentId ? { kind: "agent", id: row.agentId } : null,
            parentTaskId: null,
            dueDate: null,
            // The task works for the routine's function, so its function is known without the routine.
            businessFunctionId: row.businessFunctionId,
            documentIds,
          },
          options.actor,
          { routineRunId: runId, ...(plannedRoutineId ? { plannedRoutineId } : {}) },
        );
        const created = await record("materialised", deleted === 0 ? "" : DOCUMENTS_DELETED(deleted), task.id, tx, runId);
        return { run: created, task };
      });
      log.info("routine materialised a task", { companyId, routineId, runId: run.id, taskId: run.taskId });
      // No agent has run on a task this new, so there is no summary yet.
      return toRun(run, row.name, { identifier: task.identifier, status: task.status, summary: null });
    } catch (err) {
      // A refusal is a run too, and it carries the sentence. The alternative is a routine that silently
      // stopped producing work and nothing anywhere saying why.
      const message = err instanceof Error ? err.message : String(err);
      log.warn("routine could not materialise a task", { companyId, routineId, error: message });
      return toRun(await record("refused", message, null), row.name, null);
    }
  }

  /**
   * Task 8.1: the windows a trigger missed, fired with `catch_up`.
   *
   * The server counts the schedule's times after `since` and up to now. It fires one run per time, the newest 3
   * at most, each with the time it stands for. The caller has already set the next due time from now.
   */
  async function catchUp(companyId: string, routineId: string, trigger: TriggerRow, since: Date | null): Promise<void> {
    const schedule = trigger.schedule as RoutineSchedule | null;
    if (!schedule || !since) return;
    const until = now();
    const windows: Date[] = [];
    // The bound keeps a one-minute schedule that was off for a year from looping for long.
    let at = nextDueAt(schedule, since);
    for (let steps = 0; at && at.getTime() <= until.getTime() && steps < 1_000_000; steps += 1) {
      windows.push(at);
      if (windows.length > CATCH_UP_CAP) windows.shift();
      at = nextDueAt(schedule, at);
    }
    if (windows.length === 0) return;
    for (const window of windows) {
      await fire(companyId, routineId, { trigger: "schedule", triggerId: trigger.id, actor: null, at: window });
    }
    await db.update(routineTriggers).set({ lastFiredAt: until }).where(eq(routineTriggers.id, trigger.id));
    log.info("routine caught up on missed windows", { companyId, routineId, triggerId: trigger.id, fired: windows.length });
  }

  const service = {
    async list(companyId: string): Promise<Routine[]> {
      await requireCompany(companyId);
      const rows = await db.select().from(routines).where(eq(routines.companyId, companyId)).orderBy(asc(routines.name));
      return assemble(companyId, rows);
    },

    get: one,

    createWithin,

    /**
     * Part C: the kept routines of a function that `fromAgentId` has go to `toAgentId`, on the caller's transaction.
     *
     * Each routine gets a revision. Answers how many routines moved.
     */
    async reassignKeptWithin(tx: Executor, companyId: string, businessFunctionId: string, fromAgentId: string, toAgentId: string): Promise<number> {
      const moved = await tx
        .update(routines)
        .set({ agentId: toAgentId, updatedAt: now() })
        .where(and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, businessFunctionId), isNotNull(routines.keptKey), eq(routines.agentId, fromAgentId)))
        .returning();
      for (const row of moved) await writeRoutineRevision(tx, companyId, row, "The lead of the business function changed.", null);
      return moved.length;
    },

    /**
     * Task C4: runs the routine soon, on the caller's transaction, with the reasons as lines of words.
     *
     * With a task of the routine open, the reasons go on that task as one comment: "More reasons to plan:" and one
     * line for each reason. A reason that the task names already is left out. The comment wakes the assignee, so a
     * run that already read the reasons runs again and reads the new ones. With no task open, the schedule trigger
     * is due now. The sweep then fires it within 30 seconds after the commit, and the next due time after that fire
     * is the next time of the schedule. A rollback leaves the trigger as it was. Answers what it did.
     */
    async runSoonWithin(tx: Executor, companyId: string, routineId: string, reasons: readonly string[]): Promise<"commented" | "due" | "nothing"> {
      if (reasons.length === 0) return "nothing";
      // The statuses that the overlap policy of `fire` counts as open. A task in another status does not stop a fire.
      const [open] = await tx
        .select({ id: tasks.id, description: tasks.description })
        .from(tasks)
        .innerJoin(routineRuns, eq(routineRuns.id, tasks.routineRunId))
        .where(and(eq(tasks.companyId, companyId), eq(routineRuns.routineId, routineId), inArray(tasks.status, ["todo", "in_progress", "in_review", "blocked"])))
        .orderBy(desc(tasks.createdAt), desc(tasks.id))
        .limit(1);
      if (open) {
        const comments = await tx.select({ body: taskComments.body }).from(taskComments).where(eq(taskComments.taskId, open.id));
        const named = [open.description, ...comments.map((comment) => comment.body)].join("\n");
        const added = reasons.filter((reason) => !named.includes(reason));
        if (added.length === 0) return "nothing";
        await deps.tasks.addCommentInTx(tx, companyId, open.id, { body: ["More reasons to plan:", ...added.map((reason) => `- ${reason}`)].join("\n") }, null);
        log.info("routine reasons added to its open task", { companyId, routineId, taskId: open.id, reasons: added.length });
        return "commented";
      }
      const due = await tx
        .update(routineTriggers)
        .set({ nextDueAt: now() })
        .where(and(eq(routineTriggers.companyId, companyId), eq(routineTriggers.routineId, routineId), eq(routineTriggers.kind, "schedule"), eq(routineTriggers.enabled, true)))
        .returning({ id: routineTriggers.id });
      if (due.length === 0) {
        log.warn("the routine has no schedule that is on, so it does not run soon", { companyId, routineId });
        return "nothing";
      }
      log.info("routine set to run now", { companyId, routineId, triggers: due.length });
      return "due";
    },

    /**
     * Part C: reads the slugs of the routine's skills, with `add`, against the team of its function now. A slug that
     * the team cannot read is left out. A slug that the team has names the team's copy. A change writes a revision
     * with `summary`. Answers the slugs the routine gives after the call.
     */
    async resolveSkillsAgainWithin(tx: Executor, companyId: string, routineId: string, add: readonly string[], summary: string): Promise<string[]> {
      const row = await lockRoutine(tx, companyId, routineId);
      const before = (await skillsOf(tx, [row.id])).get(row.id) ?? [];
      const ids = await resolveSkills(tx, companyId, row.businessFunctionId, [...before.map((skill) => skill.slug), ...add], "skip");
      const same = ids.length === before.length && before.every((skill) => ids.includes(skill.id));
      if (!same) {
        await putSkills(tx, row.id, ids);
        await writeRoutineRevision(tx, companyId, row, summary, null);
      }
      return ((await skillsOf(tx, [row.id])).get(row.id) ?? []).map((skill) => skill.slug);
    },

    /** Created with its first trigger in one transaction, so a routine is never a definition with no way to start. */
    /** `unknownSkills: "skip"` leaves out a slug that names no skill. An import uses it. The API refuses such a slug. */
    async create(companyId: string, input: RoutineCreate, actor: RequestActor | null, options: { unknownSkills?: UnknownSkill } = {}): Promise<{ routine: Routine; secret: string | null }> {
      await requireCompany(companyId);
      // Part 6, Task 6.2: an agent creates a routine only as the lead of a function's team, for an agent of that team.
      if (actor?.kind === "agent") {
        if (!input.businessFunctionId) throw new ValidationError("Give the business function the routine runs for.", { field: "businessFunctionId" });
        await requireLeadWhenAgent(db, companyId, input.businessFunctionId, actor, input.reason);
        if (input.agentId) await requireOnTeam(db, companyId, input.businessFunctionId, input.agentId);
      }
      // The schedule is validated by `insertTrigger`, which every path to a trigger goes through. Checking
      // it again here would be a second place to keep in step, and the one that gets forgotten.
      const { id, secret } = await db.transaction((tx) => createWithin(tx, companyId, input, actor, options));
      return { routine: await one(companyId, id), secret };
    },

    /** Every change writes a revision, so the one before it can always be put back. */
    async patch(companyId: string, routineId: string, input: RoutinePatch, actor: RequestActor | null): Promise<Routine> {
      const { before, after } = await db.transaction(async (tx) => {
        const before = await lockRoutine(tx, companyId, routineId);
        await requireLeadOfRoutine(tx, companyId, before, actor, input.summary);
        if (actor?.kind === "agent" && input.agentId && before.businessFunctionId) await requireOnTeam(tx, companyId, before.businessFunctionId, input.agentId);
        const reason = await reasonColumnsOf(tx, companyId, linkOf(input));
        // The slugs are checked before anything is written, so a refused skill leaves the routine as it was.
        const skillIds = input.skills ? await resolveSkills(tx, companyId, before.businessFunctionId, input.skills, "refuse") : null;
        const changes: Record<string, unknown> = {};
        if (input.documentIds !== undefined) {
          const documentIds = [...new Set(input.documentIds)];
          // A document that the routine has already needs no new check. A deleted one of these stays until someone removes it.
          await requireAttachable(
            tx,
            companyId,
            documentIds.filter((id) => !before.documentIds.includes(id)),
            actor,
          );
          changes.documentIds = documentIds;
        }
        if (input.name !== undefined) changes.name = input.name.trim();
        if (input.description !== undefined) changes.description = input.description;
        if (input.instructions !== undefined) changes.instructions = input.instructions;
        if (input.taskTitle !== undefined) changes.taskTitle = input.taskTitle.trim();
        if (input.agentId !== undefined) changes.agentId = input.agentId;
        if (input.priority !== undefined) changes.priority = input.priority;
        if (input.enabled !== undefined) changes.enabled = input.enabled;
        const onOverlap = overlapOf(input);
        if (onOverlap !== undefined) {
          changes.onOverlap = onOverlap;
          changes.skipWhenOpen = onOverlap === "skip";
        }
        if (input.onMissed !== undefined) changes.onMissed = input.onMissed;
        if (input.skipWhenQuiet !== undefined) changes.skipWhenQuiet = input.skipWhenQuiet;
        const clock = input.schedule || input.scheduleEnabled !== undefined
          ? await editTrigger(tx, before, null, { schedule: input.schedule, enabled: input.scheduleEnabled })
          : null;
        if (clock && !clock.receipt && input.scheduleEnabled === undefined && !skillIds && Object.keys(changes).length === 0) return { before, after: before };
        const [updated] = await tx.update(routines).set({ ...changes, updatedAt: now() }).where(eq(routines.id, routineId)).returning();
        if (!updated) throw new NotFoundError("Routine not found", { routineId });
        if (skillIds) await putSkills(tx, routineId, skillIds);
        await writeRoutineRevision(tx, companyId, updated, input.summary ?? null, actor, reason, clock?.receipt);
        return { before, after: updated };
      });
      // Turned back on with `catch_up`. While it was off the clock recorded each window as "off", so each trigger
      // counts from its newest run that was not one of those.
      if (!before.enabled && after.enabled && after.onMissed === "catch_up") {
        const mine = await db.select().from(routineTriggers).where(and(eq(routineTriggers.routineId, routineId), eq(routineTriggers.enabled, true), eq(routineTriggers.kind, "schedule")));
        for (const trigger of mine) {
          const [last] = await db
            .select({ createdAt: routineRuns.createdAt })
            .from(routineRuns)
            .where(and(eq(routineRuns.triggerId, trigger.id), ne(routineRuns.detail, OFF_DETAIL)))
            .orderBy(desc(routineRuns.createdAt))
            .limit(1);
          await catchUp(companyId, routineId, trigger, last?.createdAt ?? null);
        }
      }
      return one(companyId, routineId);
    },

    async remove(companyId: string, routineId: string, actor: RequestActor | null = null, reason?: string): Promise<void> {
      const row = await loadRow(companyId, routineId);
      await requireLeadOfRoutine(db, companyId, row, actor, reason);
      // Part C: the server keeps this routine for every business function. The person can turn it off.
      if (row.keptKey) throw new ConflictError("Every business function has this routine. Turn it off to stop it.", { routineId, keptKey: row.keptKey });
      if (actor?.kind === "agent") deps.log.info("the lead deleted a routine", { companyId, routineId, agentId: actor.id, reason });
      const deleted = await db.delete(routines).where(and(eq(routines.companyId, companyId), eq(routines.id, routineId))).returning({ id: routines.id });
      if (deleted.length === 0) throw new NotFoundError("Routine not found", { routineId });
    },

    async revisions(companyId: string, routineId: string): Promise<RoutineRevision[]> {
      await loadRow(companyId, routineId);
      const rows = await db.select().from(routineRevisions).where(eq(routineRevisions.routineId, routineId)).orderBy(desc(routineRevisions.revisionNumber));
      return rows.map((row) => ({
        revisionNumber: row.revisionNumber,
        definition: row.definition,
        summary: row.summary,
        author: row.authorKind && row.authorId ? ({ kind: row.authorKind, id: row.authorId } as Actor) : null,
        createdAt: row.createdAt.toISOString(),
      }));
    },

    /**
     * Put a revision back.
     *
     * The restore is itself a revision rather than a rewind, for the same reason a document restore is: the
     * history has to stay a record of what happened, and "we went back to 3" is a thing that happened.
     */
    async restore(companyId: string, routineId: string, revisionNumber: number, actor: RequestActor | null): Promise<Routine> {
      const current = await loadRow(companyId, routineId);
      const [revision] = await db
        .select()
        .from(routineRevisions)
        .where(and(eq(routineRevisions.routineId, routineId), eq(routineRevisions.revisionNumber, revisionNumber)))
        .limit(1);
      if (!revision) throw new NotFoundError("Revision not found", { revisionNumber });
      const definition = revision.definition as Record<string, unknown>;
      // A revision from before Part B has no skills key. Its restore keeps the routine's skills as they are.
      // A slug that no longer names a skill is left out.
      const slugs = Array.isArray(definition.skills) ? definition.skills.filter((slug): slug is string => typeof slug === "string") : null;
      const skillIds = slugs ? await resolveSkills(db, companyId, current.businessFunctionId, slugs, "skip") : null;
      // A revision from before the routine had documents has no such key. Its restore keeps the routine's documents.
      const documentIds = Array.isArray(definition.documentIds) ? definition.documentIds.filter((id): id is string => typeof id === "string") : current.documentIds;
      await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(routines)
          .set({
            name: String(definition.name ?? ""),
            description: String(definition.description ?? ""),
            instructions: String(definition.instructions ?? ""),
            taskTitle: String(definition.taskTitle ?? ""),
            agentId: (definition.agentId as string | null) ?? null,
            priority: Number(definition.priority ?? 0),
            enabled: Boolean(definition.enabled),
            documentIds,
            // A revision from before the policy has `skipWhenOpen` only.
            ...(() => {
              const onOverlap =
                overlapOf({
                  onOverlap: typeof definition.onOverlap === "string" ? (definition.onOverlap as RoutineOnOverlap) : undefined,
                  skipWhenOpen: definition.skipWhenOpen === undefined ? undefined : Boolean(definition.skipWhenOpen),
                }) ?? "skip";
              return {
                onOverlap,
                skipWhenOpen: onOverlap === "skip",
                onMissed: definition.onMissed === "catch_up" ? ("catch_up" as const) : ("skip" as const),
                skipWhenQuiet: Boolean(definition.skipWhenQuiet),
              };
            })(),
            updatedAt: now(),
          })
          .where(eq(routines.id, routineId))
          .returning();
        if (!updated) throw new NotFoundError("Routine not found", { routineId });
        if (skillIds) await putSkills(tx, routineId, skillIds);
        await writeRoutineRevision(tx, companyId, updated, `Restored revision ${revisionNumber}`, actor);
      });
      return one(companyId, routineId);
    },

    /**
     * Task 8.2: the next `n` fires of the routine's enabled clocks, and what its overlap policy does with each.
     *
     * The answer reads the open tasks now. It assumes each fire that runs leaves its task open, so a fire after
     * it reads "skipped if the last one is still open".
     */
    async nextFires(companyId: string, routineId: string, n = 5): Promise<RoutineNextFires> {
      const row = await loadRow(companyId, routineId);
      const clocks = await db.select().from(routineTriggers).where(and(eq(routineTriggers.routineId, routineId), eq(routineTriggers.enabled, true), eq(routineTriggers.kind, "schedule")));
      const from = now();
      const fires = clocks
        .flatMap((trigger) => (trigger.schedule ? nextFires(trigger.schedule as RoutineSchedule, from, n).map((at) => ({ at, triggerId: trigger.id })) : []))
        .sort((a, b) => a.at.getTime() - b.at.getTime())
        .slice(0, n);
      const open = await db
        .select({ id: tasks.id })
        .from(tasks)
        .innerJoin(routineRuns, eq(routineRuns.id, tasks.routineRunId))
        .where(and(eq(routineRuns.routineId, routineId), inArray(tasks.status, ["todo", "in_progress", "in_review", "blocked"])))
        .limit(2);
      // How many open tasks the policy allows before it skips. `queue_all` has no limit.
      const allowed = row.onOverlap === "skip" ? 1 : row.onOverlap === "queue_one" ? 2 : Number.POSITIVE_INFINITY;
      const outcomeOf = (index: number): RoutineFireOutcome => {
        if (!row.enabled) return "off";
        return open.length + index < allowed ? "runs" : "skipped_if_open";
      };
      return { items: fires.map((fire, index) => ({ at: fire.at.toISOString(), triggerId: fire.triggerId, outcome: outcomeOf(index) })) };
    },

    // ---- triggers ----

    async addTrigger(companyId: string, routineId: string, input: RoutineTriggerCreate): Promise<{ trigger: RoutineTrigger; secret: string | null }> {
      await loadRow(companyId, routineId);
      const { row, secret } = await insertTrigger(db, companyId, routineId, input);
      return { trigger: toTrigger(row), secret };
    },

    async patchTrigger(companyId: string, routineId: string, triggerId: string, input: RoutineTriggerPatch, actor: RequestActor | null = null): Promise<RoutineTrigger> {
      const { updated, catchUpMissed } = await db.transaction(async (tx) => {
        const routine = await lockRoutine(tx, companyId, routineId);
        const { updated, resumed, receipt } = await editTrigger(tx, routine, triggerId, input);
        if (receipt) await writeRoutineRevision(tx, companyId, routine, null, actor, NO_REASON_LINK, receipt);
        return { updated, catchUpMissed: resumed && routine.enabled && routine.onMissed === "catch_up" };
      });
      if (catchUpMissed) {
        await catchUp(companyId, routineId, updated, updated.lastFiredAt);
        const [after] = await db.select().from(routineTriggers).where(eq(routineTriggers.id, triggerId)).limit(1);
        if (after) return toTrigger(after);
      }
      return toTrigger(updated);
    },

    async removeTrigger(companyId: string, routineId: string, triggerId: string): Promise<void> {
      // Part C: a kept routine keeps at least one schedule. Without one, it never runs again.
      const routine = await loadRow(companyId, routineId);
      if (routine.keptKey) {
        const schedules = await db
          .select({ id: routineTriggers.id })
          .from(routineTriggers)
          .where(and(eq(routineTriggers.routineId, routineId), eq(routineTriggers.kind, "schedule")));
        if (schedules.length === 1 && schedules[0]!.id === triggerId) {
          throw new ConflictError("This routine needs a schedule. Change the schedule, or turn the routine off.", { routineId, triggerId });
        }
      }
      const deleted = await db
        .delete(routineTriggers)
        .where(and(eq(routineTriggers.companyId, companyId), eq(routineTriggers.routineId, routineId), eq(routineTriggers.id, triggerId)))
        .returning({ id: routineTriggers.id });
      if (deleted.length === 0) throw new NotFoundError("Trigger not found", { triggerId });
    },

    /**
     * A new secret, and the old one dead at once.
     *
     * One UPDATE: there is no window in which both work. A rotation that left the previous secret valid "for
     * a grace period" would mean a leaked secret stays useful for exactly as long as the grace period, which
     * is the opposite of what somebody pressing Rotate is asking for.
     */
    async rotateSecret(companyId: string, routineId: string, triggerId: string): Promise<{ trigger: RoutineTrigger; secret: string }> {
      const [existing] = await db
        .select()
        .from(routineTriggers)
        .where(and(eq(routineTriggers.companyId, companyId), eq(routineTriggers.routineId, routineId), eq(routineTriggers.id, triggerId)))
        .limit(1);
      if (!existing) throw new NotFoundError("Trigger not found", { triggerId });
      if (existing.kind !== "public") throw new ValidationError("Only a public trigger has a secret", { field: "triggerId" });
      const secret = mintSecret();
      const [updated] = await db
        .update(routineTriggers)
        .set({ secretHash: hashSecret(secret), secretRotatedAt: now(), updatedAt: now() })
        .where(eq(routineTriggers.id, triggerId))
        .returning();
      if (!updated) throw new NotFoundError("Trigger not found", { triggerId });
      return { trigger: toTrigger(updated), secret };
    },

    // ---- firing ----

    /** Run now. */
    async runNow(companyId: string, routineId: string, actor: RequestActor | null): Promise<RoutineRun> {
      return fire(companyId, routineId, { trigger: "manual", triggerId: null, actor });
    },

    /** A test fire, which proves the wiring and writes no task. */
    async testFire(companyId: string, routineId: string, triggerId: string, actor: RequestActor | null): Promise<RoutineRun> {
      const [trigger] = await db
        .select()
        .from(routineTriggers)
        .where(and(eq(routineTriggers.companyId, companyId), eq(routineTriggers.routineId, routineId), eq(routineTriggers.id, triggerId)))
        .limit(1);
      if (!trigger) throw new NotFoundError("Trigger not found", { triggerId });
      return fire(companyId, routineId, { trigger: "test", triggerId, actor });
    },

    /**
     * The unauthenticated door.
     *
     * Everything about the answer is uniform: an unknown address, a wrong secret and a disabled trigger all
     * get the same refusal, because an endpoint that answered differently would be a way to enumerate which
     * routines exist and which secrets are close. The caller learns only whether its own request was
     * accepted, and the rate limit is applied by the route in front of this.
     */
    async firePublic(publicId: string, presentedSecret: string | null): Promise<{ accepted: boolean }> {
      const [trigger] = await db.select().from(routineTriggers).where(eq(routineTriggers.publicId, publicId)).limit(1);
      if (!trigger || trigger.kind !== "public") return { accepted: false };
      if (!secretMatches(presentedSecret, trigger.secretHash)) return { accepted: false };
      if (!trigger.enabled) return { accepted: false };
      await db.update(routineTriggers).set({ lastFiredAt: now() }).where(eq(routineTriggers.id, trigger.id));
      await fire(trigger.companyId, trigger.routineId, { trigger: "public", triggerId: trigger.id, actor: null });
      return { accepted: true };
    },

    // ---- runs ----

    async runs(companyId: string, options: { routineId?: string; limit?: number } = {}): Promise<RoutineRun[]> {
      await requireCompany(companyId);
      const rows = await runRows(companyId, options.routineId ? eq(routineRuns.routineId, options.routineId) : undefined).limit(options.limit ?? 100);
      return rows.map((row) => toRun(row.run, row.routineName, taskOf(row)));
    },

    /**
     * The sweep: every enabled schedule whose time has come, fired once.
     *
     * `nextDueAt` is advanced from the time that was due rather than from now, so a sweep that ran late does
     * not push the whole schedule later — an hourly routine swept at 09:02 is next due at 10:00, not 10:02.
     * The sweep never catches up: the loop walks forward to the next time in the future. A routine with
     * `catch_up` fires its missed windows when a person turns it back on, in `patch` and `patchTrigger`.
     */
    async sweep(at: Date = now()): Promise<{ fired: number }> {
      const due = await db
        .select()
        .from(routineTriggers)
        .where(and(eq(routineTriggers.enabled, true), isNotNull(routineTriggers.nextDueAt), lte(routineTriggers.nextDueAt, at)))
        .orderBy(asc(routineTriggers.nextDueAt))
        .limit(200);
      let fired = 0;
      for (const trigger of due) {
        const schedule = trigger.schedule as RoutineSchedule | null;
        if (!schedule) {
          // A due time with no schedule has no next time. Clear it, or the trigger holds a place in the
          // 200 for ever and enough of them keep every other trigger from firing.
          await db.update(routineTriggers).set({ nextDueAt: null }).where(eq(routineTriggers.id, trigger.id));
          log.warn("routine trigger had a due time and no schedule; the due time is cleared", { companyId: trigger.companyId, routineId: trigger.routineId, triggerId: trigger.id });
          continue;
        }
        // Claim it first, by moving the due time past `at`. A second sweep that overlaps this one then sees a
        // future due time and selects nothing. The claim does not compare the due time for equality. Postgres
        // stores microseconds and a Date keeps milliseconds, so an equal test matched no row.
        let next = nextDueAt(schedule, trigger.nextDueAt ?? at);
        while (next && next.getTime() <= at.getTime()) next = nextDueAt(schedule, next);
        const claimed = await db
          .update(routineTriggers)
          .set({ nextDueAt: next, lastFiredAt: at })
          .where(and(eq(routineTriggers.id, trigger.id), eq(routineTriggers.enabled, true), lte(routineTriggers.nextDueAt, at)))
          .returning({ id: routineTriggers.id });
        if (claimed.length === 0) continue;
        // One trigger that throws must not stop the triggers after it. `fire` can throw before its own try.
        // The due time goes back to what it was, so the trigger stays due and reaches the attention feed.
        try {
          await fire(trigger.companyId, trigger.routineId, { trigger: "schedule", triggerId: trigger.id, actor: null, at });
          fired += 1;
        } catch (err) {
          log.error("routine trigger could not fire", { companyId: trigger.companyId, routineId: trigger.routineId, triggerId: trigger.id, error: err instanceof Error ? err.message : String(err) });
          await db.update(routineTriggers).set({ nextDueAt: trigger.nextDueAt, lastFiredAt: trigger.lastFiredAt }).where(eq(routineTriggers.id, trigger.id));
        }
      }
      return { fired };
    },
  };
  return service;
}

export type RoutineService = ReturnType<typeof createRoutineService>;
