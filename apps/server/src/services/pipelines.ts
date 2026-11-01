import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import {
  agents,
  approvals,
  businessFunctions,
  caseBlockers,
  caseEvents,
  caseLabels,
  caseTaskLinks,
  cases,
  companies,
  documents,
  labels,
  newId,
  pipelineAutomationExecutions,
  pipelineStages,
  pipelineTransitions,
  pipelines,
  routineTriggers,
  routines,
  tasks,
  teams,
  type Database,
  type Executor,
} from "@hindsight-os/db";
import type {
  Actor,
  AutomationExecution,
  Case,
  CaseAnswer,
  CaseAsk,
  CaseAttention,
  CaseBlocker,
  CaseBlockerCreate,
  CaseContextPack,
  CaseCreate,
  CaseEvent,
  CaseEventKind,
  CasePatch,
  CaseRollup,
  CaseTaskLink,
  CaseTree,
  DeliverableField,
  IntakeField,
  LabelColor,
  Pipeline,
  PipelineCreate,
  PipelineHealth,
  PipelinePatch,
  PipelineStage,
  PipelineStageCreate,
  PipelineStagePatch,
  PipelineTransition,
  StageAutomation,
  Task,
  TaskComment,
  TaskCommentCreate,
  TaskCreate,
} from "@hindsight-os/shared";
import { MISSION_DOCUMENT, SYSTEM_ACTOR, findSolution, skippedResolution } from "@hindsight-os/shared";
import type { RequestActor } from "../auth/current-actor";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { openTasksOfFunction } from "../repos/tasks";
import { decideAccessRequest, lockPendingByCase } from "../repos/access-requests";
import { findDeliverableType, findFunction, updateFunction } from "../repos/business-functions";
import { findCompanyById } from "../repos/companies";
import { nextDueAt, type RoutineSchedule } from "./routine-schedule";
import type { Logger } from "../log";

const SETUP_DONE = 'Setup is done. Every answer is in "What the person told the team".';

/** Task 2.5: the lead's first task once the person has answered. The method is in the skill setting-the-mission. */
const MISSION_TASK_TITLE = "Write the mission and propose rules";

function missionTaskDescription(businessFunctionId: string, pipelineId: string): string {
  return [
    'Read the document "What the person told the team". It holds every answer the person gave.',
    `Write the first version of the document "${MISSION_DOCUMENT.title}" from those answers. Say what the team is trying to achieve and its strategy now.`,
    `The document has ownerKind "pipeline", ownerId ${pipelineId} and key "${MISSION_DOCUMENT.key}". Put the reason for the change in the summary.`,
    `Then propose a rule with propose_rule for each limit the person stated. Give businessFunctionId ${businessFunctionId} and a reason for each one.`,
    "Propose a check the work needs only when no rule covers it. Do not repeat a rule the team already has.",
    "Only the person makes a proposal a rule. Follow the skill setting-the-mission.",
  ].join("\n\n");
}

export interface PipelineServiceDeps {
  db: Database;
  log: Logger;
  /** The task service's own transactional create: a case's work is an ordinary task. A note on the case is a comment on that task. */
  tasks: {
    createWithin(tx: Executor, companyId: string, input: TaskCreate, actor: RequestActor | null, extra?: { routineRunId?: string; createdBy?: Actor }): Promise<Task>;
    addComment(companyId: string, taskId: string, input: TaskCommentCreate, actor: RequestActor): Promise<TaskComment>;
    /** The same comment on the caller's transaction. It wakes the assignee and does not publish or retain. */
    addCommentInTx(tx: Executor, companyId: string, taskId: string, input: TaskCommentCreate, actor: RequestActor | null): Promise<TaskComment>;
    /** backlog -> todo on the caller's transaction, with one wake for the agent that holds it. */
    releaseFromBacklogWithin(tx: Executor, companyId: string, taskId: string, actor: RequestActor | null): Promise<void>;
  };
  /** The function's answers document, written in the same transaction as the close. */
  documents: { appendWithin(tx: Executor, companyId: string, id: string, text: string, summary: string, actor: RequestActor): Promise<void> };
  now?: () => Date;
}

type PipelineRow = typeof pipelines.$inferSelect;
type StageRow = typeof pipelineStages.$inferSelect;
type CaseRow = typeof cases.$inferSelect;

/**
 * The intake form's answers, checked against the form.
 *
 * Refused at the door rather than stored and dealt with later: a case whose required field is missing is a
 * case nobody can work, and the person filing it is the only one who knows the answer.
 */
export function validateFields(form: IntakeField[], fields: Record<string, unknown>): void {
  for (const field of form) {
    const value = fields[field.key];
    const missing = value === undefined || value === null || value === "";
    if (field.required && missing) throw new ValidationError(`${field.label} is needed`, { field: `fields.${field.key}` });
    if (missing) continue;
    if (field.kind === "number" && typeof value !== "number") throw new ValidationError(`${field.label} is a number`, { field: `fields.${field.key}` });
    if (field.kind === "choice" && !field.options.includes(String(value))) throw new ValidationError(`${field.label} is not one of its options`, { field: `fields.${field.key}` });
  }
  // Fields the form does not name are dropped by the caller, not refused: a form that lost a field should
  // not make every case filed before the change unreadable.
}

/**
 * A work item's fields, checked against its type's own field list.
 *
 * The same rule as the intake form, over the six kinds a type declares. A missing required field is a 400 here
 * rather than a screen that renders nothing later, and the person filing the work item is the one who knows the
 * answer. `money` is checked as a number, because the amount is the part a screen does arithmetic on.
 */
export function validateDeliverableValues(fields: DeliverableField[], values: Record<string, unknown>): void {
  for (const field of fields) {
    const at = { field: `fields.${field.name}` };
    const value = values[field.name];
    const missing = value === undefined || value === null || value === "";
    if (field.required && missing) throw new ValidationError(`${field.name} is needed`, at);
    if (missing) continue;
    if ((field.kind === "number" || field.kind === "money") && typeof value !== "number") throw new ValidationError(`${field.name} is a number`, at);
    if (field.kind === "boolean" && typeof value !== "boolean") throw new ValidationError(`${field.name} is true or false`, at);
    if (field.kind === "date" && (typeof value !== "string" || Number.isNaN(Date.parse(value)))) throw new ValidationError(`${field.name} is a date`, at);
    if ((field.kind === "text" || field.kind === "file") && typeof value !== "string") throw new ValidationError(`${field.name} is text`, at);
  }
}

/**
 * One answer, checked against the ask it answers.
 *
 * A `decide` takes one of the keys it offered. A key it never offered is a 400 rather than a row nothing reads.
 * A `do` takes the confirmation, which is the person saying they did the thing no agent can do.
 *
 * It returns two readings of one answer. The sentence is what the work item closes with, for the person who
 * reads the queue later. The structured answer is what the timeline carries, for the agent that acts on it.
 * That agent must not read prose to find the option key.
 */
export function answerOf(ask: CaseAsk, input: CaseAnswer): { answer: Record<string, unknown>; resolution: string } {
  const note = input.note.trim();
  const say = (lead: string) => (note ? `${lead}. ${note}` : lead);
  if (ask.verb === "decide") {
    if (input.declined === true) throw new ValidationError("A question cannot be declined. Answer it, or pick an option", { field: "declined" });
    /*
     * The person's own words are an answer.
     *
     * UX spec 5.6: the question, a text box and a send button, and below that the ways to get help when the
     * person is not sure. So the options are the help, and typing the answer is the main thing the screen is
     * for. Requiring an option key would make a person pick "research it" to say what they already know.
     */
    if (input.optionKey === undefined) {
      if (note === "") throw new ValidationError("Say what you want, or pick one of the options", { field: "note" });
      return { answer: { verb: "decide", optionKey: null, label: null, note }, resolution: note };
    }
    const chosen = ask.options.find((option) => option.key === input.optionKey);
    if (!chosen) throw new ValidationError("That is not one of the options this work item offers", { field: "optionKey", optionKey: input.optionKey });
    return { answer: { verb: "decide", optionKey: chosen.key, label: chosen.label, note }, resolution: say(chosen.label) };
  }
  if (input.confirmed === true && input.declined === true) throw new ValidationError("Confirm it, or decline it, not both", { field: "declined" });
  if (input.declined === true) {
    return { answer: { verb: "do", confirmed: false, declined: true, note }, resolution: skippedResolution(note) };
  }
  if (input.confirmed !== true) throw new ValidationError("Confirm that it is done, or decline it", { field: "confirmed" });
  // The person's words are the answer. The button label stands in only when they said nothing.
  return { answer: { verb: "do", confirmed: true, note }, resolution: note || ask.confirmLabel };
}

/** The two columns that say who holds a work item, and since when. */
interface WaitColumns {
  waitingOn: string | null;
  waitingSince: Date | null;
}

/**
 * P4.3: the wait a caller asked for, as columns. Null when the caller asked for no change.
 *
 * A party with no time starts its wait at `at`, because naming the party is the moment the wait began. A null
 * party ends the wait and clears the time with it. A time with no party is refused: nothing would say who
 * holds the work, and the table refuses that pair as well.
 */
export function waitColumns(input: { waitingOn?: string | null | undefined; waitingSince?: string | null | undefined }, at: Date): WaitColumns | null {
  if (input.waitingOn === undefined && input.waitingSince === undefined) return null;
  if (input.waitingOn === undefined || input.waitingOn === null) {
    if (input.waitingSince) throw new ValidationError("Name the party the work waits on, or send no time", { field: "waitingOn" });
    return { waitingOn: null, waitingSince: null };
  }
  return { waitingOn: input.waitingOn, waitingSince: input.waitingSince ? new Date(input.waitingSince) : at };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createPipelineService(deps: PipelineServiceDeps) {
  const { db, log } = deps;
  const now = deps.now ?? (() => new Date());

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  // ---- pipelines ----

  const automationOf = (raw: unknown): StageAutomation => {
    if (raw && typeof raw === "object" && (raw as { kind?: unknown }).kind === "create_task") return raw as StageAutomation;
    return { kind: "none" };
  };

  async function stagesOf(companyId: string, pipelineIds: string[]): Promise<Map<string, PipelineStage[]>> {
    const byPipeline = new Map<string, PipelineStage[]>();
    if (pipelineIds.length === 0) return byPipeline;
    const rows = await db.select().from(pipelineStages).where(inArray(pipelineStages.pipelineId, pipelineIds)).orderBy(asc(pipelineStages.position), asc(pipelineStages.key));
    const counts = await db
      .select({ stageId: cases.stageId, n: sql<number>`count(*)::int` })
      .from(cases)
      .where(and(eq(cases.companyId, companyId), eq(cases.status, "open")))
      .groupBy(cases.stageId);
    const open = new Map(counts.map((row) => [row.stageId, Number(row.n)]));
    const owners = await db.select({ id: agents.id, name: agents.name }).from(agents).where(eq(agents.companyId, companyId));
    const ownerName = new Map(owners.map((row) => [row.id, row.name]));
    for (const row of rows) {
      const stage: PipelineStage = {
        id: row.id,
        key: row.key,
        name: row.name,
        description: row.description,
        position: row.position,
        ownerAgentId: row.ownerAgentId,
        ownerAgentName: row.ownerAgentId ? (ownerName.get(row.ownerAgentId) ?? null) : null,
        automation: automationOf(row.automation),
        isTerminal: row.isTerminal,
        slaMinutes: row.slaMinutes,
        openCount: open.get(row.id) ?? 0,
      };
      byPipeline.set(row.pipelineId, [...(byPipeline.get(row.pipelineId) ?? []), stage]);
    }
    return byPipeline;
  }

  async function assemblePipelines(companyId: string, rows: PipelineRow[]): Promise<Pipeline[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const stages = await stagesOf(companyId, ids);
    const edges = await db.select().from(pipelineTransitions).where(inArray(pipelineTransitions.pipelineId, ids));
    const openCounts = await db
      .select({ pipelineId: cases.pipelineId, n: sql<number>`count(*)::int` })
      .from(cases)
      .where(and(eq(cases.companyId, companyId), eq(cases.status, "open")))
      .groupBy(cases.pipelineId);
    const open = new Map(openCounts.map((row) => [row.pipelineId, Number(row.n)]));
    return rows.map((row) => ({
      id: row.id,
      key: row.key,
      name: row.name,
      description: row.description,
      enabled: row.enabled,
      intakeForm: (row.intakeForm as IntakeField[] | null) ?? [],
      stages: stages.get(row.id) ?? [],
      transitions: edges.filter((edge) => edge.pipelineId === row.id).map((edge) => ({ fromStageId: edge.fromStageId, toStageId: edge.toStageId })),
      openCaseCount: open.get(row.id) ?? 0,
      createdBy: row.createdByKind && row.createdById ? ({ kind: row.createdByKind, id: row.createdById } as Actor) : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  /**
   * The executor every read below takes.
   *
   * It defaults to `db`, which is what every caller outside a transaction wants. A caller that is mid
   * transaction passes its own `tx`, because a pipeline created a line earlier is not visible through `db`.
   * P2 added that caller: picking a solution makes the pipeline, the function and the first work items on one
   * transaction.
   */
  async function loadPipelineRow(companyId: string, pipelineId: string, on: Executor = db): Promise<PipelineRow> {
    const [row] = await on.select().from(pipelines).where(and(eq(pipelines.companyId, companyId), eq(pipelines.id, pipelineId))).limit(1);
    if (!row) throw new NotFoundError("Pipeline not found", { pipelineId });
    return row;
  }

  async function onePipeline(companyId: string, pipelineId: string): Promise<Pipeline> {
    const assembled = await assemblePipelines(companyId, [await loadPipelineRow(companyId, pipelineId)]);
    const found = assembled[0];
    if (!found) throw new NotFoundError("Pipeline not found", { pipelineId });
    return found;
  }

  // ---- cases ----

  const toBlocker = (row: typeof caseBlockers.$inferSelect): CaseBlocker => ({
    id: row.id,
    cause: row.cause,
    detail: row.detail,
    since: row.since.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    createdBy: row.createdByKind && row.createdById ? ({ kind: row.createdByKind, id: row.createdById } as Actor) : null,
  });

  const toEvent = (row: typeof caseEvents.$inferSelect): CaseEvent => ({
    id: row.id,
    kind: row.kind,
    data: row.data,
    actor: row.actorKind && row.actorId ? ({ kind: row.actorKind, id: row.actorId } as Actor) : null,
    createdAt: row.createdAt.toISOString(),
  });

  /**
   * The cases, with the five things their card needs.
   *
   * Assembled in a handful of queries over the whole page rather than per case: a list of fifty cases must
   * not be two hundred and fifty round trips, and the blockers and the next stages are the two things the
   * card cannot be drawn without.
   */
  async function assembleCases(companyId: string, rows: CaseRow[]): Promise<Case[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const pipelineIds = [...new Set(rows.map((row) => row.pipelineId).filter((id): id is string => id !== null))];
    const stageRows = pipelineIds.length > 0 ? await db.select().from(pipelineStages).where(inArray(pipelineStages.pipelineId, pipelineIds)) : [];
    const stageById = new Map(stageRows.map((row) => [row.id, row]));
    const pipelineRows = pipelineIds.length > 0 ? await db.select().from(pipelines).where(inArray(pipelines.id, pipelineIds)) : [];
    const pipelineById = new Map(pipelineRows.map((row) => [row.id, row]));
    const edges = pipelineIds.length > 0 ? await db.select().from(pipelineTransitions).where(inArray(pipelineTransitions.pipelineId, pipelineIds)) : [];
    const labelRows = await db
      .select({ caseId: caseLabels.caseId, label: labels })
      .from(caseLabels)
      .innerJoin(labels, eq(labels.id, caseLabels.labelId))
      .where(inArray(caseLabels.caseId, ids));
    const blockerRows = await db.select().from(caseBlockers).where(and(inArray(caseBlockers.caseId, ids), isNull(caseBlockers.resolvedAt)));
    const linkRows = await db
      .select({
        caseId: caseTaskLinks.caseId,
        role: caseTaskLinks.role,
        taskId: tasks.id,
        identifier: tasks.identifier,
        title: tasks.title,
        status: tasks.status,
        assigneeKind: tasks.assigneeKind,
        assigneeId: tasks.assigneeId,
        blockedReasonCode: tasks.blockedReasonCode,
        blockedReasonParams: tasks.blockedReasonParams,
      })
      .from(caseTaskLinks)
      .innerJoin(tasks, eq(tasks.id, caseTaskLinks.taskId))
      .where(inArray(caseTaskLinks.caseId, ids));
    const childCounts = await db
      .select({ parentCaseId: cases.parentCaseId, n: sql<number>`count(*)::int` })
      .from(cases)
      .where(and(eq(cases.companyId, companyId), inArray(cases.parentCaseId, ids)))
      .groupBy(cases.parentCaseId);
    const children = new Map(childCounts.map((row) => [row.parentCaseId, Number(row.n)]));
    const agentRows = await db.select({ id: agents.id, name: agents.name }).from(agents).where(eq(agents.companyId, companyId));
    const agentName = new Map(agentRows.map((row) => [row.id, row.name]));

    return rows.map((row) => {
      const stage = row.stageId ? stageById.get(row.stageId) : undefined;
      const next = row.stageId
        ? edges
            .filter((edge) => edge.fromStageId === row.stageId)
            .map((edge) => ({ stageId: edge.toStageId, stageName: stageById.get(edge.toStageId)?.name ?? "" }))
        : [];
      return {
        id: row.id,
        identifier: row.identifier,
        title: row.title,
        description: row.description,
        fields: row.fields,
        status: row.status,
        priority: row.priority,
        pipelineId: row.pipelineId,
        pipelineKey: row.pipelineId ? (pipelineById.get(row.pipelineId)?.key ?? null) : null,
        stageId: row.stageId,
        stageName: stage?.name ?? null,
        claimedByAgentId: row.claimedByAgentId,
        claimedByAgentName: row.claimedByAgentId ? (agentName.get(row.claimedByAgentId) ?? null) : null,
        claimedAt: row.claimedAt?.toISOString() ?? null,
        parentCaseId: row.parentCaseId,
        businessFunctionId: row.businessFunctionId,
        deliverableTypeId: row.deliverableTypeId,
        asks: row.asks,
        waitingOn: row.waitingOn,
        waitingSince: row.waitingSince?.toISOString() ?? null,
        enteredStageAt: row.enteredStageAt?.toISOString() ?? null,
        resolvedAt: row.resolvedAt?.toISOString() ?? null,
        resolution: row.resolution,
        labels: labelRows.filter((entry) => entry.caseId === row.id).map((entry) => ({ id: entry.label.id, name: entry.label.name, color: entry.label.color as LabelColor })),
        blockers: blockerRows.filter((entry) => entry.caseId === row.id).map(toBlocker),
        tasks: linkRows
          .filter((entry) => entry.caseId === row.id)
          .map(
            (entry): CaseTaskLink => ({
              taskId: entry.taskId,
              taskIdentifier: entry.identifier,
              taskTitle: entry.title,
              taskStatus: entry.status,
              role: entry.role === "output" ? "output" : "work",
              assignee: entry.assigneeKind && entry.assigneeId ? ({ kind: entry.assigneeKind, id: entry.assigneeId } as Actor) : null,
              blocked: entry.blockedReasonCode ? { code: entry.blockedReasonCode, params: entry.blockedReasonParams ?? {} } : null,
            }),
          ),
        nextStages: next,
        childCount: children.get(row.id) ?? 0,
        createdBy: row.createdByKind && row.createdById ? ({ kind: row.createdByKind, id: row.createdById } as Actor) : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  /** A work item by its id, or by its identifier when the caller names it that way (`CASE-7`). */
  async function loadCaseRow(companyId: string, caseId: string, on: Executor = db): Promise<CaseRow> {
    const row = UUID.test(caseId)
      ? (await on.select().from(cases).where(and(eq(cases.companyId, companyId), eq(cases.id, caseId))).limit(1))[0]
      : await findCaseByIdentifier(companyId, caseId, on);
    if (!row) throw new NotFoundError("Case not found", { caseId });
    return row;
  }

  async function oneCase(companyId: string, caseId: string): Promise<Case> {
    const assembled = await assembleCases(companyId, [await loadCaseRow(companyId, caseId)]);
    const found = assembled[0];
    if (!found) throw new NotFoundError("Case not found", { caseId });
    return found;
  }

  /** The field list of the type a work item says it is. Empty for a case with no type. */
  async function typeFields(companyId: string, deliverableTypeId: string | null, on: Executor = db): Promise<DeliverableField[]> {
    if (!deliverableTypeId) return [];
    const row = await findDeliverableType(on, companyId, deliverableTypeId);
    if (!row) throw new NotFoundError("Deliverable type not found in this company", { field: "deliverableTypeId", deliverableTypeId });
    return (row.fields as DeliverableField[] | null) ?? [];
  }

  async function requireFunction(companyId: string, businessFunctionId: string, on: Executor = db): Promise<void> {
    if (!(await findFunction(on, companyId, businessFunctionId))) {
      throw new NotFoundError("Business function not found in this company", { field: "businessFunctionId", businessFunctionId });
    }
  }

  /** The answers both lists name. A case whose type and pipeline declare nothing keeps whatever it was sent. */
  function keepDeclared(form: IntakeField[], declared: DeliverableField[], values: Record<string, unknown>): Record<string, unknown> {
    const names = [...form.map((field) => field.key), ...declared.map((field) => field.name)];
    if (names.length === 0) return values;
    return Object.fromEntries(names.map((name) => [name, values[name]]).filter(([, value]) => value !== undefined));
  }

  async function record(tx: Executor, companyId: string, caseId: string, kind: CaseEventKind, data: Record<string, unknown>, actor: RequestActor | null): Promise<void> {
    await tx.insert(caseEvents).values({ id: newId(), companyId, caseId, kind, data, actorKind: actor?.kind ?? null, actorId: actor?.id ?? null });
  }

  /**
   * Closing one work item, on the caller's transaction.
   *
   * P2.5: a connect work item is closed by the thing that answers it, inside the transaction that answers it.
   * Saving a login decides the access request and closes the work item together, so the person is never asked
   * to confirm a connection the product has already seen.
   *
   * P4.3: the close clears the wait. Finished work waits on nobody, and a queue sorted by waiting time would
   * otherwise put a paid invoice at the top of it.
   */
  /**
   * Close a work item.
   *
   * The ask stays on the row. A resolved work item owes nobody anything, and the count below already excludes
   * it by status, so clearing the ask bought nothing and cost the screen: a work item with no ask is not a work
   * item any more, and every finished setup task fell through to the generic case page.
   *
   * Then the function starts, if this was the last thing anybody owed it. That is the same rule an answer
   * follows. Without it a function whose last work item was closed by a sign-in stayed in setting up for ever.
   */
  async function resolveCaseWithin(tx: Executor, companyId: string, caseId: string, resolution: string, actor: RequestActor | null): Promise<void> {
    const row = await loadCaseRow(companyId, caseId, tx);
    if (row.status === "resolved") throw new ConflictError("That case is already resolved", { caseId });
    // Before the case update: the answers document takes the company lock, and the company row comes first.
    await recordAnswerWithin(tx, companyId, row, resolution, actor);
    await tx.update(cases).set({ status: "resolved", resolvedAt: now(), resolution, waitingOn: null, waitingSince: null, updatedAt: now() }).where(eq(cases.id, caseId));
    await record(tx, companyId, caseId, "resolved", { resolution }, actor);
    const started = await startFunctionIfNothingOwed(tx, companyId, row.businessFunctionId);
    if (started) await record(tx, companyId, caseId, "note", { startedFunctionId: row.businessFunctionId }, actor);
  }

  /**
   * The answer, into the function's answers document.
   *
   * Only a work item that asked the person something has an answer. A work item that asked nothing, under no
   * function, or with no answers document (made before this) writes nothing. A close with no actor writes
   * nothing and logs it, so a future caller cannot drop an answer in silence.
   */
  async function recordAnswerWithin(tx: Executor, companyId: string, row: CaseRow, resolution: string, actor: RequestActor | null): Promise<void> {
    if (!row.businessFunctionId || row.asks === null) return;
    if (!actor) {
      log.warn("answer not recorded: no actor", { companyId, caseId: row.id });
      return;
    }
    const fn = await findFunction(tx, companyId, row.businessFunctionId);
    if (!fn?.pipelineId) return;
    const [doc] = await tx
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "pipeline"), eq(documents.ownerId, fn.pipelineId), eq(documents.key, "answers")))
      .limit(1);
    if (!doc) return;
    const stamp = now().toISOString().slice(0, 16).replace("T", " ");
    await deps.documents.appendWithin(tx, companyId, doc.id, `## ${row.title}\n${resolution}\n\n_Answered ${stamp} UTC_`, `Answered: ${row.title}`, actor);
  }

  /**
   * The function starts when nothing is owed to a person.
   *
   * A function instantiated from a solution is `setting_up`. It stays that way while any of its work items
   * still asks somebody something. The last answer moves it to `running`.
   *
   * This is what an answer unblocks. The work the solution declared can run, because the questions it needed
   * are answered.
   *
   * It runs on the answering transaction, after the ask is cleared. So the work item just answered is already
   * out of the count.
   *
   * Every close that starts the function comes through here, so the wake is here too. The agents on the
   * function's first tasks blocked before the answers existed. One comment per open task wakes each assignee.
   * A task held in the backlog for the answers moves to todo instead, and that move is its one wake.
   * The comment carries no author, because the person did not write it. So it goes to no channel and into no
   * memory. It is on this transaction: the start and the wakes commit together, or neither does.
   */
  async function startFunctionIfNothingOwed(tx: Executor, companyId: string, businessFunctionId: string | null): Promise<boolean> {
    if (!businessFunctionId) return false;
    const row = await findFunction(tx, companyId, businessFunctionId);
    if (!row || row.status !== "setting_up") return false;
    const [owed] = await tx
      .select({ id: cases.id })
      .from(cases)
      .where(and(eq(cases.companyId, companyId), eq(cases.businessFunctionId, businessFunctionId), eq(cases.status, "open"), isNotNull(cases.asks)))
      .limit(1);
    if (owed) return false;
    await updateFunction(tx, companyId, businessFunctionId, { status: "running", updatedAt: now() });
    await catchUpRoutines(tx, companyId, businessFunctionId);
    for (const task of await openTasksOfFunction(tx, companyId, businessFunctionId)) {
      // Work held until setup was done: the move to todo is its wake, so it gets no comment as well.
      if (task.status === "backlog") await deps.tasks.releaseFromBacklogWithin(tx, companyId, task.id, null);
      else await deps.tasks.addCommentInTx(tx, companyId, task.id, { body: SETUP_DONE }, null);
    }
    await assignMissionWithin(tx, companyId, businessFunctionId);
    return true;
  }

  /**
   * Task 2.5: the lead writes the mission and proposes rules from the person's answers.
   *
   * It runs once per function. The last answer calls it as the function starts, and a later answer finds the
   * function running and does not come here. A function that asks the person nothing gets it at install.
   * A function with no pipeline has no mission document, and a team with no lead has nobody to write it.
   */
  async function assignMissionWithin(tx: Executor, companyId: string, businessFunctionId: string): Promise<Task | null> {
    const [row] = await tx
      .select({ pipelineId: businessFunctions.pipelineId, leadAgentId: teams.leadAgentId })
      .from(businessFunctions)
      .innerJoin(teams, eq(teams.id, businessFunctions.teamId))
      .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, businessFunctionId)))
      .limit(1);
    if (!row?.pipelineId || !row.leadAgentId) {
      // Nobody gets the mission task. The warning names the function, so the person can find the team.
      log.warn("no mission task: the function has no pipeline or its team has no lead", { companyId, businessFunctionId, pipelineId: row?.pipelineId ?? null, leadAgentId: row?.leadAgentId ?? null });
      return null;
    }
    return deps.tasks.createWithin(
      tx,
      companyId,
      {
        title: MISSION_TASK_TITLE,
        description: missionTaskDescription(businessFunctionId, row.pipelineId),
        status: "todo",
        priority: 0,
        assignee: { kind: "agent", id: row.leadAgentId },
        parentTaskId: null,
        projectId: null,
        dueDate: null,
      },
      null,
      // The product wrote this task. The person did not, so the system signs it.
      { createdBy: SYSTEM_ACTOR },
    );
  }

  /** A day, in milliseconds. The window a starting function catches up over. */
  const DAY_MS = 24 * 60 * 60 * 1000;

  /**
   * A function that starts does today's work now, instead of waiting for tomorrow's first cron.
   *
   * A person answers the last setup question in the evening. Every routine's next time is then tomorrow
   * morning, so the team they just built sat still until 05:00 and the product showed them nothing. The work
   * was not late: it had never been due while the function was setting up.
   *
   * So each routine that would already have fired today is made due now, and the sweep picks it up on its next
   * tick. The window is the last 24 hours, which is what takes the daily routines and leaves the weekly ones
   * alone: a weekly review on the day the channel is built reviews nothing.
   *
   * It only ever moves a time backwards. A routine already due stays due, and the sweep's own advance is
   * untouched, so nothing here can push a schedule later or fire it twice.
   */
  async function catchUpRoutines(tx: Executor, companyId: string, businessFunctionId: string): Promise<void> {
    const at = now();
    const since = new Date(at.getTime() - DAY_MS);
    const due = await tx
      .select({ id: routineTriggers.id, schedule: routineTriggers.schedule, nextDueAt: routineTriggers.nextDueAt })
      .from(routineTriggers)
      .innerJoin(routines, eq(routines.id, routineTriggers.routineId))
      .where(and(eq(routines.companyId, companyId), eq(routines.businessFunctionId, businessFunctionId), eq(routines.enabled, true), eq(routineTriggers.enabled, true)));
    for (const trigger of due) {
      const schedule = trigger.schedule as RoutineSchedule | null;
      if (!schedule) continue;
      // Already due: the sweep has it. Nothing to move.
      if (trigger.nextDueAt !== null && trigger.nextDueAt.getTime() <= at.getTime()) continue;
      // The first time this schedule names in the last 24 hours. Null, or still ahead, means it did not fire today.
      const missed = nextDueAt(schedule, since);
      if (!missed || missed.getTime() > at.getTime()) continue;
      await tx.update(routineTriggers).set({ nextDueAt: at }).where(eq(routineTriggers.id, trigger.id));
    }
  }

  async function findCaseByIdentifier(companyId: string, identifier: string, on: Executor = db): Promise<CaseRow | null> {
    const [row] = await on.select().from(cases).where(and(eq(cases.companyId, companyId), eq(cases.identifier, identifier))).limit(1);
    return row ?? null;
  }

  /** Allocated under a row lock, exactly as a task's identifier is: a count would reuse a deleted case's number. */
  async function allocateIdentifier(tx: Executor, companyId: string, pipelineId: string | null): Promise<string> {
    if (pipelineId) {
      const [pipeline] = await tx.select().from(pipelines).where(and(eq(pipelines.companyId, companyId), eq(pipelines.id, pipelineId))).for("update");
      if (!pipeline) throw new NotFoundError("Pipeline not found", { pipelineId });
      await tx.update(pipelines).set({ nextCaseNumber: pipeline.nextCaseNumber + 1 }).where(eq(pipelines.id, pipeline.id));
      return `${pipeline.key.toUpperCase()}-${pipeline.nextCaseNumber}`;
    }
    const [company] = await tx.select().from(companies).where(eq(companies.id, companyId)).for("update");
    if (!company) throw new NotFoundError("Company not found", { companyId });
    await tx.update(companies).set({ nextCaseNumber: company.nextCaseNumber + 1 }).where(eq(companies.id, company.id));
    return `CASE-${company.nextCaseNumber}`;
  }

  /**
   * A pipeline and its stages, on the caller's transaction.
   *
   * P2: picking a solution makes the pipeline, the function, the agents and the first work items together, and
   * a stage's owner is an agent hired a few lines earlier. So the write takes the caller's transaction and
   * answers the stage ids by key, which is how the transitions and the first work items name a stage.
   */
  async function createPipelineWithin(
    tx: Executor,
    companyId: string,
    input: PipelineCreate,
    actor: RequestActor | null,
    options: { businessFunctionId?: string | null } = {},
  ): Promise<{ id: string; stageIds: Map<string, string> }> {
    const id = newId();
    const stageIds = new Map<string, string>();
    try {
      await tx.insert(pipelines).values({
        id,
        companyId,
        key: input.key,
        name: input.name.trim(),
        description: input.description,
        intakeForm: input.intakeForm,
        businessFunctionId: options.businessFunctionId ?? null,
        createdByKind: actor?.kind ?? null,
        createdById: actor?.id ?? null,
      });
      for (const [index, stage] of input.stages.entries()) {
        const stageId = newId();
        stageIds.set(stage.key, stageId);
        await tx.insert(pipelineStages).values({
          id: stageId,
          companyId,
          pipelineId: id,
          key: stage.key,
          name: stage.name.trim(),
          description: stage.description,
          position: stage.position || index,
          ownerAgentId: stage.ownerAgentId,
          automation: stage.automation,
          isTerminal: stage.isTerminal,
          slaMinutes: stage.slaMinutes,
        });
      }
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("A pipeline with that key already exists", { field: "key" });
      throw err;
    }
    return { id, stageIds };
  }

  /** The transition graph, replaced, on the caller's transaction. Every edge is checked before anything is written. */
  async function putTransitionsWithin(tx: Executor, companyId: string, pipelineId: string, transitions: PipelineTransition[]): Promise<void> {
    const stages = await tx.select({ id: pipelineStages.id }).from(pipelineStages).where(eq(pipelineStages.pipelineId, pipelineId));
    const known = new Set(stages.map((row) => row.id));
    for (const edge of transitions) {
      if (!known.has(edge.fromStageId) || !known.has(edge.toStageId)) throw new ValidationError("A transition must join two stages of this pipeline", { field: "transitions" });
      if (edge.fromStageId === edge.toStageId) throw new ValidationError("A stage cannot follow itself", { field: "transitions" });
    }
    await tx.delete(pipelineTransitions).where(eq(pipelineTransitions.pipelineId, pipelineId));
    if (transitions.length > 0) {
      await tx.insert(pipelineTransitions).values(
        transitions.map((edge) => ({ companyId, pipelineId, fromStageId: edge.fromStageId, toStageId: edge.toStageId })),
      );
    }
  }

  /**
   * Which function these stages belong to, on the caller's transaction.
   *
   * The two rows point at each other: the function names its pipeline and the pipeline names its function. One
   * of them has to be written second, and this is it.
   */
  async function setPipelineFunctionWithin(tx: Executor, companyId: string, pipelineId: string, businessFunctionId: string | null): Promise<void> {
    await tx.update(pipelines).set({ businessFunctionId, updatedAt: now() }).where(and(eq(pipelines.companyId, companyId), eq(pipelines.id, pipelineId)));
  }

  /**
   * The identity field the catalog entry declares for this type. Undefined when the function has no solution.
   *
   * A type stored before the identity flag existed has no flag on its fields. The catalog entry is a typed
   * constant, so it reaches every function, the way `functionOfTask` reads the filer.
   */
  async function catalogIdentityOf(tx: Executor, companyId: string, deliverableTypeId: string): Promise<string | undefined> {
    const type = await findDeliverableType(tx, companyId, deliverableTypeId);
    if (!type?.businessFunctionId) return undefined;
    const fn = await findFunction(tx, companyId, type.businessFunctionId);
    const solution = fn?.solutionKey ? findSolution(fn.solutionKey) : null;
    if (!solution) return undefined;
    for (const declaredType of [solution.tracks, ...solution.produces]) {
      if (declaredType.key !== type.key) continue;
      const name = declaredType.fields.find((field) => field.identity)?.name;
      if (name) return name;
    }
    return undefined;
  }

  /**
   * The open work item of this type whose identity field holds the same value. Null when the type has none.
   *
   * Run three filed a second Mem0 card while the first was open. The value is compared trimmed and in any case.
   */
  async function openOfSameIdentity(
    tx: Executor,
    companyId: string,
    deliverableTypeId: string | null,
    declared: DeliverableField[],
    values: Record<string, unknown>,
  ): Promise<{ id: string; identifier: string; fields: unknown; identity: string } | null> {
    const identity = declared.find((field) => field.identity)?.name ?? (deliverableTypeId ? await catalogIdentityOf(tx, companyId, deliverableTypeId) : undefined);
    const value = identity ? values[identity] : undefined;
    if (!deliverableTypeId || !identity || typeof value !== "string" || value.trim() === "") return null;
    // Two runs that file the same competitor at once both find nothing and both insert. The lock makes the second
    // wait until the first commits, so the second finds the first. It ends with the transaction.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${companyId}:${deliverableTypeId}:${value.trim().toLowerCase()}`}))`);
    const [row] = await tx
      .select({ id: cases.id, identifier: cases.identifier, fields: cases.fields })
      .from(cases)
      .where(
        and(
          eq(cases.companyId, companyId),
          eq(cases.deliverableTypeId, deliverableTypeId),
          eq(cases.status, "open"),
          sql`lower(btrim(${cases.fields} ->> ${identity})) = ${value.trim().toLowerCase()}`,
        ),
      )
      .orderBy(asc(cases.createdAt))
      .limit(1);
    return row ? { ...row, identity } : null;
  }

  /**
   * One work item, on the caller's transaction.
   *
   * Everything `createCase` does except the stage automation, which makes a task and therefore a wake: that
   * runs after the transaction commits. The answer carries the first stage so the caller can run it.
   */
  async function createCaseWithin(tx: Executor, companyId: string, input: CaseCreate, actor: RequestActor | null): Promise<{ id: string; firstStage: StageRow | undefined; reused?: true }> {
    let firstStage: StageRow | undefined;
    let form: IntakeField[] = [];
    if (input.pipelineId) {
      const pipeline = await loadPipelineRow(companyId, input.pipelineId, tx);
      if (!pipeline.enabled) throw new ConflictError("That pipeline is turned off", { field: "pipelineId" });
      form = (pipeline.intakeForm as IntakeField[] | null) ?? [];
      const stages = await tx.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, pipeline.id)).orderBy(asc(pipelineStages.position), asc(pipelineStages.key));
      firstStage = stages[0];
      if (!firstStage) throw new ConflictError("That pipeline has no stages yet", { field: "pipelineId" });
    }
    const businessFunctionId = input.businessFunctionId ?? null;
    const deliverableTypeId = input.deliverableTypeId ?? null;
    if (businessFunctionId) await requireFunction(companyId, businessFunctionId, tx);
    const declared = await typeFields(companyId, deliverableTypeId, tx);
    validateFields(form, input.fields);
    validateDeliverableValues(declared, input.fields);
    // Answers neither list asks for are dropped rather than refused; see `validateFields`.
    const kept = keepDeclared(form, declared, input.fields);
    if (input.parentCaseId) await loadCaseRow(companyId, input.parentCaseId, tx);
    const open = await openOfSameIdentity(tx, companyId, deliverableTypeId, declared, kept);
    if (open) {
      // The person is deciding on this version. A new one now would change what they approve.
      const [held] = await tx
        .select({ id: approvals.id })
        .from(approvals)
        .where(and(eq(approvals.companyId, companyId), eq(approvals.status, "pending"), sql`${approvals.effect}->>'kind' = 'publish_deliverable'`, sql`${approvals.effect}->>'caseId' = ${open.id}`))
        .limit(1);
      if (held) throw new ConflictError(`${open.identifier} waits for the person's approval. File a change after they decide.`, { code: "waits_for_approval", caseId: open.id, approvalId: held.id });
      // The open one takes the new version. Its identity value stays as it was first written.
      const fields = { ...(open.fields as Record<string, unknown>), ...kept, [open.identity]: (open.fields as Record<string, unknown>)[open.identity] };
      await tx.update(cases).set({ description: input.description, fields, updatedAt: now() }).where(eq(cases.id, open.id));
      // The run, as the created event carries it, so the card counts as filed from this run too.
      await record(tx, companyId, open.id, "note", { body: `Filed again for the same ${open.identity}. This is the new version.`, ...(actor?.runId ? { runId: actor.runId } : {}) }, actor);
      return { id: open.id, firstStage: undefined, reused: true };
    }
    const id = newId();
    const identifier = await allocateIdentifier(tx, companyId, input.pipelineId);
    const wait = waitColumns(input, now()) ?? { waitingOn: null, waitingSince: null };
    await tx.insert(cases).values({
      id,
      companyId,
      pipelineId: input.pipelineId,
      stageId: firstStage?.id ?? null,
      identifier,
      title: input.title.trim(),
      description: input.description,
      fields: kept,
      priority: input.priority,
      parentCaseId: input.parentCaseId,
      businessFunctionId,
      deliverableTypeId,
      asks: input.asks ?? null,
      waitingOn: wait.waitingOn,
      waitingSince: wait.waitingSince,
      enteredStageAt: firstStage ? now() : null,
      createdByKind: actor?.kind ?? null,
      createdById: actor?.id ?? null,
    });
    if (input.labelIds.length > 0) await tx.insert(caseLabels).values(input.labelIds.map((labelId) => ({ caseId: id, labelId })));
    // The run id says which task the agent filed it from. Closing that task wakes the agent to send it on.
    await record(tx, companyId, id, "created", { identifier, stageId: firstStage?.id ?? null, ...(actor?.runId ? { runId: actor.runId } : {}) }, actor);
    return { id, firstStage };
  }

  /**
   * A stage's automation, run once for a case arriving in it.
   *
   * Every attempt is written down, including "there is nothing to run": a stage with no automation and a
   * stage whose automation failed look identical from the outside otherwise, and only one of them is a
   * problem. A failure does not roll the transition back — the case *has* moved, and pretending otherwise
   * would leave the stage and the timeline disagreeing — so it is recorded as retryable instead.
   */
  async function runAutomation(companyId: string, caseId: string, stage: StageRow | undefined, actor: RequestActor | null, attempt = 1): Promise<void> {
    const automation = automationOf(stage?.automation);
    const write = async (outcome: "ran" | "skipped" | "failed", detail: string, taskId: string | null) => {
      await db.insert(pipelineAutomationExecutions).values({ id: newId(), companyId, caseId, stageId: stage?.id ?? null, outcome, detail, taskId, attempt });
    };
    if (!stage || automation.kind === "none") {
      await write("skipped", stage ? "This stage runs nothing." : "The case is in no stage.", null);
      return;
    }
    const assignee = automation.assignTo === "stage_owner" ? stage.ownerAgentId : automation.assignTo === "nobody" ? null : automation.assignTo;
    try {
      const subject = await loadCaseRow(companyId, caseId);
      const task = await db.transaction((tx) =>
        deps.tasks.createWithin(
          tx,
          companyId,
          {
            title: automation.taskTitle.replaceAll("{case}", subject.identifier).replaceAll("{title}", subject.title),
            description: automation.instructions,
            status: "todo",
            priority: subject.priority,
            assignee: assignee ? { kind: "agent", id: assignee } : null,
            parentTaskId: null,
            projectId: null,
            dueDate: null,
          },
          actor,
        ),
      );
      await db.insert(caseTaskLinks).values({ caseId, taskId: task.id, role: "work" }).onConflictDoNothing();
      await write("ran", "", task.id);
      await db.transaction((tx) => record(tx, companyId, caseId, "automation", { stageId: stage.id, taskId: task.id }, actor));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn("stage automation failed", { companyId, caseId, stageId: stage.id, error: message });
      await write("failed", message, null);
    }
  }

  const service = {
    // ---- the transactional seams P2's solution instantiation writes through ----

    createPipelineWithin,
    putTransitionsWithin,
    setPipelineFunctionWithin,
    createCaseWithin,
    assignMissionWithin,

    /**
     * Link a task to a work item, on the caller's transaction.
     *
     * The same row `linkTask` writes. A solution's starting work needs it: the work item and the task that
     * does it are written in the one transaction that builds the team, so a half-built function cannot exist.
     */
    async linkTaskWithin(tx: Executor, companyId: string, caseId: string, taskId: string, role: "work" | "output", actor: RequestActor | null): Promise<void> {
      await tx.insert(caseTaskLinks).values({ caseId, taskId, role }).onConflictDoUpdate({ target: [caseTaskLinks.caseId, caseTaskLinks.taskId], set: { role } });
      await record(tx, companyId, caseId, "linked", { taskId, role }, actor);
    },

    // ---- pipelines ----

    async listPipelines(companyId: string): Promise<Pipeline[]> {
      await requireCompany(companyId);
      const rows = await db.select().from(pipelines).where(eq(pipelines.companyId, companyId)).orderBy(asc(pipelines.name));
      return assemblePipelines(companyId, rows);
    },

    getPipeline: onePipeline,

    async createPipeline(companyId: string, input: PipelineCreate, actor: RequestActor | null): Promise<Pipeline> {
      await requireCompany(companyId);
      const { id } = await db.transaction((tx) => createPipelineWithin(tx, companyId, input, actor));
      return onePipeline(companyId, id);
    },

    async patchPipeline(companyId: string, pipelineId: string, input: PipelinePatch): Promise<Pipeline> {
      await loadPipelineRow(companyId, pipelineId);
      const changes: Record<string, unknown> = { updatedAt: now() };
      if (input.name !== undefined) changes.name = input.name.trim();
      if (input.description !== undefined) changes.description = input.description;
      if (input.enabled !== undefined) changes.enabled = input.enabled;
      if (input.intakeForm !== undefined) changes.intakeForm = input.intakeForm;
      await db.update(pipelines).set(changes).where(eq(pipelines.id, pipelineId));
      return onePipeline(companyId, pipelineId);
    },

    async removePipeline(companyId: string, pipelineId: string): Promise<void> {
      const deleted = await db.delete(pipelines).where(and(eq(pipelines.companyId, companyId), eq(pipelines.id, pipelineId))).returning({ id: pipelines.id });
      if (deleted.length === 0) throw new NotFoundError("Pipeline not found", { pipelineId });
    },

    async addStage(companyId: string, pipelineId: string, input: PipelineStageCreate): Promise<Pipeline> {
      await loadPipelineRow(companyId, pipelineId);
      try {
        await db.insert(pipelineStages).values({
          id: newId(),
          companyId,
          pipelineId,
          key: input.key,
          name: input.name.trim(),
          description: input.description,
          position: input.position,
          ownerAgentId: input.ownerAgentId,
          automation: input.automation,
          isTerminal: input.isTerminal,
          slaMinutes: input.slaMinutes,
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError("A stage with that key already exists in this pipeline", { field: "key" });
        throw err;
      }
      return onePipeline(companyId, pipelineId);
    },

    async patchStage(companyId: string, pipelineId: string, stageId: string, input: PipelineStagePatch): Promise<Pipeline> {
      const [stage] = await db
        .select()
        .from(pipelineStages)
        .where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.pipelineId, pipelineId), eq(pipelineStages.id, stageId)))
        .limit(1);
      if (!stage) throw new NotFoundError("Stage not found", { stageId });
      const changes: Record<string, unknown> = { updatedAt: now() };
      if (input.name !== undefined) changes.name = input.name.trim();
      if (input.description !== undefined) changes.description = input.description;
      if (input.position !== undefined) changes.position = input.position;
      if (input.ownerAgentId !== undefined) changes.ownerAgentId = input.ownerAgentId;
      if (input.automation !== undefined) changes.automation = input.automation;
      if (input.isTerminal !== undefined) changes.isTerminal = input.isTerminal;
      if (input.slaMinutes !== undefined) changes.slaMinutes = input.slaMinutes;
      await db.update(pipelineStages).set(changes).where(eq(pipelineStages.id, stageId));
      return onePipeline(companyId, pipelineId);
    },

    /**
     * Removing a stage.
     *
     * Refused while a case is in it. The alternative — moving those cases somewhere, or leaving them in a
     * stage that no longer exists — is a decision about somebody's work, and the person deleting a stage
     * has not been asked to make it.
     */
    async removeStage(companyId: string, pipelineId: string, stageId: string): Promise<Pipeline> {
      const occupied = await db.select({ id: cases.id }).from(cases).where(and(eq(cases.companyId, companyId), eq(cases.stageId, stageId))).limit(1);
      if (occupied.length > 0) throw new ConflictError("There are cases in that stage; move them first", { field: "stageId" });
      const deleted = await db
        .delete(pipelineStages)
        .where(and(eq(pipelineStages.companyId, companyId), eq(pipelineStages.pipelineId, pipelineId), eq(pipelineStages.id, stageId)))
        .returning({ id: pipelineStages.id });
      if (deleted.length === 0) throw new NotFoundError("Stage not found", { stageId });
      return onePipeline(companyId, pipelineId);
    },

    /**
     * The whole transition graph, replaced.
     *
     * Every edge is checked against this pipeline's own stages first, and nothing is written until they all
     * pass: half a graph is a pipeline that routes work into a dead end.
     */
    async putTransitions(companyId: string, pipelineId: string, transitions: PipelineTransition[]): Promise<Pipeline> {
      await loadPipelineRow(companyId, pipelineId);
      await db.transaction((tx) => putTransitionsWithin(tx, companyId, pipelineId, transitions));
      return onePipeline(companyId, pipelineId);
    },

    /** Per stage: how many are open, how long the oldest has waited, how many are late and how many are stuck. */
    async health(companyId: string, pipelineId: string): Promise<PipelineHealth> {
      await loadPipelineRow(companyId, pipelineId);
      const stages = await db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, pipelineId)).orderBy(asc(pipelineStages.position));
      const openCases = await db.select().from(cases).where(and(eq(cases.companyId, companyId), eq(cases.pipelineId, pipelineId), eq(cases.status, "open")));
      const blocked = await db
        .select({ caseId: caseBlockers.caseId })
        .from(caseBlockers)
        .where(and(eq(caseBlockers.companyId, companyId), isNull(caseBlockers.resolvedAt)));
      const blockedIds = new Set(blocked.map((row) => row.caseId));
      const at = now();
      return {
        pipelineId,
        stages: stages.map((stage) => {
          const here = openCases.filter((row) => row.stageId === stage.id);
          const entered = here.map((row) => row.enteredStageAt).filter((value): value is Date => value !== null);
          const oldest = entered.sort((a, b) => a.getTime() - b.getTime())[0];
          const sla = stage.slaMinutes;
          const overdue = sla === null ? 0 : here.filter((row) => row.enteredStageAt !== null && at.getTime() - row.enteredStageAt.getTime() > sla * 60_000).length;
          return {
            stageId: stage.id,
            stageName: stage.name,
            openCount: here.length,
            oldestEnteredAt: oldest?.toISOString() ?? null,
            overdueCount: overdue,
            blockedCount: here.filter((row) => blockedIds.has(row.id)).length,
          };
        }),
      };
    },

    /**
     * The cases that need somebody, and why.
     *
     * Three reasons, in the order they matter: blocked (something is in the way), overdue (it has sat longer
     * than the stage says it should) and unclaimed (nobody has picked it up in a stage that has an owner).
     * A case can be all three; it is listed under the first, because a reader acting on it acts once.
     */
    async attention(companyId: string, pipelineId?: string): Promise<CaseAttention> {
      await requireCompany(companyId);
      const conditions = [eq(cases.companyId, companyId), eq(cases.status, "open")];
      if (pipelineId) conditions.push(eq(cases.pipelineId, pipelineId));
      const rows = await db.select().from(cases).where(and(...conditions));
      if (rows.length === 0) return { items: [] };
      const stageRows = await db.select().from(pipelineStages).where(eq(pipelineStages.companyId, companyId));
      const stageById = new Map(stageRows.map((row) => [row.id, row]));
      const blockers = await db
        .select()
        .from(caseBlockers)
        .where(and(eq(caseBlockers.companyId, companyId), isNull(caseBlockers.resolvedAt), inArray(caseBlockers.caseId, rows.map((row) => row.id))));
      const oldestBlocker = new Map<string, Date>();
      for (const blocker of blockers) {
        const current = oldestBlocker.get(blocker.caseId);
        if (!current || blocker.since < current) oldestBlocker.set(blocker.caseId, blocker.since);
      }
      const assembled = await assembleCases(companyId, rows);
      const byId = new Map(assembled.map((row) => [row.id, row]));
      const at = now();
      const items: CaseAttention["items"] = [];
      for (const row of rows) {
        const subject = byId.get(row.id);
        if (!subject) continue;
        const stage = row.stageId ? stageById.get(row.stageId) : undefined;
        const blockedSince = oldestBlocker.get(row.id);
        if (blockedSince) {
          items.push({ case: subject, reason: "blocked", since: blockedSince.toISOString() });
          continue;
        }
        if (stage?.slaMinutes && row.enteredStageAt && at.getTime() - row.enteredStageAt.getTime() > stage.slaMinutes * 60_000) {
          items.push({ case: subject, reason: "overdue", since: row.enteredStageAt.toISOString() });
          continue;
        }
        if (stage?.ownerAgentId && row.claimedByAgentId === null) {
          items.push({ case: subject, reason: "unclaimed", since: (row.enteredStageAt ?? row.createdAt).toISOString() });
        }
      }
      return { items: items.sort((a, b) => a.since.localeCompare(b.since)) };
    },

    // ---- cases ----

    async listCases(
      companyId: string,
      query: {
        pipelineId?: string;
        stageId?: string;
        status?: Case["status"] | "all";
        claimed?: boolean;
        parentCaseId?: string | null;
        businessFunctionId?: string;
        owed?: boolean;
        /**
         * P4.3: the order. `newest` is the default and what every caller before P4.3 reads.
         *
         * `waiting` is longest wait first, read from `waiting_since`. A work item nothing outside holds has no
         * time, so it comes after every item that has one.
         */
        sort?: "newest" | "waiting";
      } = {},
    ): Promise<Case[]> {
      await requireCompany(companyId);
      const conditions = [eq(cases.companyId, companyId)];
      if (query.pipelineId) conditions.push(eq(cases.pipelineId, query.pipelineId));
      if (query.stageId) conditions.push(eq(cases.stageId, query.stageId));
      if (query.status && query.status !== "all") conditions.push(eq(cases.status, query.status));
      if (query.claimed === true) conditions.push(ne(cases.claimedByAgentId, sql`null`));
      if (query.claimed === false) conditions.push(isNull(cases.claimedByAgentId));
      if (query.parentCaseId === null) conditions.push(isNull(cases.parentCaseId));
      else if (query.parentCaseId) conditions.push(eq(cases.parentCaseId, query.parentCaseId));
      if (query.businessFunctionId) conditions.push(eq(cases.businessFunctionId, query.businessFunctionId));
      // P2: a work item owes a person when it carries an ask. The Waiting on a person queue reads exactly this.
      if (query.owed === true) conditions.push(isNotNull(cases.asks));
      if (query.owed === false) conditions.push(isNull(cases.asks));
      const order = query.sort === "waiting" ? [sql`${cases.waitingSince} asc nulls last`, desc(cases.createdAt)] : [desc(cases.createdAt)];
      const rows = await db.select().from(cases).where(and(...conditions)).orderBy(...order).limit(200);
      return assembleCases(companyId, rows);
    },

    getCase: oneCase,

    /**
     * The id of a work item a caller named by its id or its identifier. A route turns the slot into the id first,
     * because every write below and the stop on resolve match on the id.
     */
    async caseIdOf(companyId: string, idOrIdentifier: string): Promise<string> {
      return (await loadCaseRow(companyId, idOrIdentifier)).id;
    },

    /**
     * Filing a case.
     *
     * A case with a pipeline enters its first stage and that stage's automation runs. The intake answers are
     * checked against the pipeline's form and against the type's own field list first: a case missing a required
     * answer is one nobody can work.
     */
    async createCase(companyId: string, input: CaseCreate, actor: RequestActor | null): Promise<Case & { reused?: true }> {
      await requireCompany(companyId);
      const { id, firstStage, reused } = await db.transaction((tx) => createCaseWithin(tx, companyId, input, actor));
      // Outside the transaction: the automation makes a task, and a task's creation enqueues a wake.
      if (firstStage) await runAutomation(companyId, id, firstStage, actor);
      const filed = await oneCase(companyId, id);
      return reused ? { ...filed, reused } : filed;
    },

    async patchCase(companyId: string, caseId: string, input: CasePatch, actor: RequestActor | null): Promise<Case> {
      const row = await loadCaseRow(companyId, caseId);
      const changes: Record<string, unknown> = { updatedAt: now() };
      if (input.title !== undefined) changes.title = input.title.trim();
      if (input.description !== undefined) changes.description = input.description;
      if (input.priority !== undefined) changes.priority = input.priority;
      if (input.parentCaseId !== undefined) {
        if (input.parentCaseId === caseId) throw new ValidationError("A case cannot be its own parent", { field: "parentCaseId" });
        if (input.parentCaseId) await loadCaseRow(companyId, input.parentCaseId);
        changes.parentCaseId = input.parentCaseId;
      }
      if (input.businessFunctionId !== undefined) {
        if (input.businessFunctionId) await requireFunction(companyId, input.businessFunctionId);
        changes.businessFunctionId = input.businessFunctionId;
      }
      if (input.asks !== undefined) changes.asks = input.asks;
      // P4.3: who holds the work. The pair moves together, so a party always carries the time its wait began.
      const wait = waitColumns(input, now());
      if (wait) Object.assign(changes, wait);
      // The type and the answers are checked together: a new type re-checks the fields the case already holds.
      const typeId = input.deliverableTypeId === undefined ? row.deliverableTypeId : input.deliverableTypeId;
      if (input.deliverableTypeId !== undefined) changes.deliverableTypeId = input.deliverableTypeId;
      if (input.fields !== undefined || input.deliverableTypeId !== undefined) {
        const pipeline = row.pipelineId ? await loadPipelineRow(companyId, row.pipelineId) : null;
        const form = (pipeline?.intakeForm as IntakeField[] | null) ?? [];
        const declared = await typeFields(companyId, typeId);
        const values = input.fields ?? row.fields;
        validateFields(form, values);
        validateDeliverableValues(declared, values);
        changes.fields = keepDeclared(form, declared, values);
      }
      await db.update(cases).set(changes).where(eq(cases.id, caseId));
      void actor;
      return oneCase(companyId, caseId);
    },

    /**
     * Deleting a work item. When it was the last one that asked the person something, the function starts.
     *
     * A deleted ask is owed by nobody, the same as an answered one. Without the start the held work stayed in the
     * backlog with no answer left to move it.
     */
    async removeCase(companyId: string, caseId: string): Promise<void> {
      await db.transaction(async (tx) => {
        const deleted = await tx.delete(cases).where(and(eq(cases.companyId, companyId), eq(cases.id, caseId))).returning({ id: cases.id, businessFunctionId: cases.businessFunctionId });
        if (deleted.length === 0) throw new NotFoundError("Case not found", { caseId });
        await startFunctionIfNothingOwed(tx, companyId, deleted[0]!.businessFunctionId);
      });
    },

    /**
     * Claiming, which is how two agents do not both pick up the same case.
     *
     * One conditional UPDATE: the claim is taken only if nobody holds it, so two claims arriving together
     * end with one winner and one refusal rather than with the second overwriting the first.
     */
    async claim(companyId: string, caseId: string, agentId: string, actor: RequestActor | null): Promise<Case> {
      await loadCaseRow(companyId, caseId);
      const claimed = await db
        .update(cases)
        .set({ claimedByAgentId: agentId, claimedAt: now(), updatedAt: now() })
        .where(and(eq(cases.companyId, companyId), eq(cases.id, caseId), isNull(cases.claimedByAgentId)))
        .returning({ id: cases.id });
      if (claimed.length === 0) throw new ConflictError("Somebody else is already on that case", { caseId });
      await db.transaction((tx) => record(tx, companyId, caseId, "claimed", { agentId }, actor));
      return oneCase(companyId, caseId);
    },

    async release(companyId: string, caseId: string, actor: RequestActor | null): Promise<Case> {
      await loadCaseRow(companyId, caseId);
      await db.update(cases).set({ claimedByAgentId: null, claimedAt: null, updatedAt: now() }).where(and(eq(cases.companyId, companyId), eq(cases.id, caseId)));
      await db.transaction((tx) => record(tx, companyId, caseId, "released", {}, actor));
      return oneCase(companyId, caseId);
    },

    /**
     * Moving a case to the next stage: the invariant the pipeline exists for.
     *
     * The move is legal only if somebody drew the edge. The refusal names the stages rather than their ids,
     * because "Triage cannot go straight to Done" is something a person can act on and
     * "no transition 4f3c… → 91ab…" is not.
     *
     * P4.3: the move carries the wait it starts. A step such as `submitted` hands the work to somebody outside
     * the company, so the move that enters it names that party and the wait begins now. A move that sends a
     * null party ends the wait. A move that names neither leaves the wait as it was.
     */
    async transition(companyId: string, caseId: string, toStageId: string, note: string, actor: RequestActor | null, wait: { waitingOn?: string | null | undefined } = {}): Promise<Case> {
      const row = await loadCaseRow(companyId, caseId);
      if (!row.pipelineId || !row.stageId) throw new ConflictError("That case is not in a pipeline", { caseId });
      if (row.status !== "open") throw new ConflictError("That case is already finished", { status: row.status });
      const stages = await db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, row.pipelineId));
      const from = stages.find((stage) => stage.id === row.stageId);
      const to = stages.find((stage) => stage.id === toStageId);
      if (!to) throw new NotFoundError("Stage not found in this pipeline", { stageId: toStageId });
      const [edge] = await db
        .select()
        .from(pipelineTransitions)
        .where(and(eq(pipelineTransitions.pipelineId, row.pipelineId), eq(pipelineTransitions.fromStageId, row.stageId), eq(pipelineTransitions.toStageId, toStageId)))
        .limit(1);
      if (!edge) throw new ValidationError(`${from?.name ?? "That stage"} does not lead to ${to.name}`, { field: "toStageId", fromStage: from?.name ?? null, toStage: to.name });

      const waits = waitColumns(wait, now());
      await db.transaction(async (tx) => {
        await tx.update(cases).set({ stageId: toStageId, enteredStageAt: now(), updatedAt: now(), ...(waits ?? {}) }).where(eq(cases.id, caseId));
        await record(tx, companyId, caseId, "transitioned", { fromStageId: row.stageId, toStageId, fromStage: from?.name ?? null, toStage: to.name, note, ...(waits ? { waitingOn: waits.waitingOn } : {}) }, actor);
      });
      await runAutomation(companyId, caseId, to, actor);
      return oneCase(companyId, caseId);
    },

    /** Where it may go from here. The same edges the transition checks, so the two cannot disagree. */
    async suggestTransitions(companyId: string, caseId: string): Promise<{ stageId: string; stageName: string }[]> {
      return (await oneCase(companyId, caseId)).nextStages;
    },

    async resolve(companyId: string, caseId: string, resolution: string, actor: RequestActor | null): Promise<Case> {
      await db.transaction((tx) => resolveCaseWithin(tx, companyId, caseId, resolution, actor));
      return oneCase(companyId, caseId);
    },

    /** The same close, on the caller's transaction. See `resolveCaseWithin`. */
    resolveCaseWithin,

    /**
     * Answering a work item: the person gives it the one thing it asked for.
     *
     * Four things follow. The ask goes, because nobody owes it any more. The work item closes with the answer
     * as its resolution, because it existed to carry the question. The wait goes, because nobody holds a work
     * item that has its answer. Then the function starts, if this was the last thing anybody owed it.
     *
     * It writes its own close rather than calling `resolveCaseWithin`. It clears the ask in the same statement
     * as the close. Its event carries the structured answer, which the other close has nothing to put there.
     *
     * An answer to a work item that asks nothing is refused. There is no question for it to answer. Recording
     * it would put an answer on the timeline that nobody asked for.
     */
    async answer(companyId: string, caseId: string, input: CaseAnswer, actor: RequestActor | null): Promise<Case> {
      const row = await loadCaseRow(companyId, caseId);
      const ask = row.asks;
      if (!ask) throw new ConflictError("That work item asks nothing", { caseId });
      if (row.status !== "open") throw new ConflictError("That work item is already finished", { status: row.status });
      const { answer, resolution } = answerOf(ask, input);
      const started = await db.transaction(async (tx) => {
        // First, the access request a declined connect item carries. The decide route locks the ask before the
        // case, so this path locks in the same order. Left pending, the team reads the account as still owed.
        const request = input.declined === true ? await lockPendingByCase(tx, companyId, caseId) : null;
        // Before the case update: the answers document takes the company lock, and the company row comes first.
        await recordAnswerWithin(tx, companyId, row, resolution, actor);
        // The check above ran outside the transaction. Under the row lock, a second answer to the same work
        // item sees the first one's close and is refused, so two answers cannot both land.
        const [live] = await tx.select({ status: cases.status }).from(cases).where(and(eq(cases.companyId, companyId), eq(cases.id, caseId))).for("update");
        if (!live || live.status !== "open") throw new ConflictError("That work item is already finished", { status: live?.status ?? "missing" });
        // P4.3: the answer clears the wait as well. Nobody holds a work item that has its answer.
        // The ask stays: it is what the work item asked, and the screen reads it to say what was answered.
        await tx.update(cases).set({ status: "resolved", resolvedAt: now(), resolution, waitingOn: null, waitingSince: null, updatedAt: now() }).where(eq(cases.id, caseId));
        // The locked ask is still pending, so nobody decided it in between.
        if (request) await decideAccessRequest(tx, request.id, "declined", actor, null);
        const didStart = await startFunctionIfNothingOwed(tx, companyId, row.businessFunctionId);
        await record(tx, companyId, caseId, "resolved", { resolution, answer, ...(didStart ? { startedFunctionId: row.businessFunctionId } : {}) }, actor);
        return didStart;
      });
      log.info("work item answered", { companyId, caseId, businessFunctionId: row.businessFunctionId, verb: ask.verb, started });
      return oneCase(companyId, caseId);
    },

    async reopen(companyId: string, caseId: string, actor: RequestActor | null): Promise<Case> {
      const row = await loadCaseRow(companyId, caseId);
      if (row.status === "open") throw new ConflictError("That case is already open", { caseId });
      await db.transaction(async (tx) => {
        await tx.update(cases).set({ status: "open", resolvedAt: null, updatedAt: now() }).where(eq(cases.id, caseId));
        await record(tx, companyId, caseId, "reopened", {}, actor);
      });
      return oneCase(companyId, caseId);
    },

    async events(companyId: string, caseId: string): Promise<CaseEvent[]> {
      await loadCaseRow(companyId, caseId);
      const rows = await db.select().from(caseEvents).where(eq(caseEvents.caseId, caseId)).orderBy(asc(caseEvents.createdAt));
      return rows.map(toEvent);
    },

    /**
     * A note on a work item reaches the agent on it.
     *
     * The comment on the work task is what wakes the agent, because the task service wakes the assignee for a
     * comment and nothing reads the case timeline. The timeline row is the record. A note by nobody, or on a
     * work item with no work task, stays on the timeline alone.
     *
     * The two writes are two transactions. `addComment` publishes to the channels after its own commit, so it
     * cannot run inside ours. The comment goes first: a comment that fails leaves nothing behind, and a retry
     * writes one note row. The other order left the row on the timeline and a retry wrote it twice.
     */
    async note(companyId: string, caseId: string, body: string, actor: RequestActor | null): Promise<CaseEvent[]> {
      await loadCaseRow(companyId, caseId);
      const [work] = await db
        .select({ taskId: caseTaskLinks.taskId })
        .from(caseTaskLinks)
        .where(and(eq(caseTaskLinks.caseId, caseId), eq(caseTaskLinks.role, "work")))
        .limit(1);
      if (work && actor) await deps.tasks.addComment(companyId, work.taskId, { body }, actor);
      await db.transaction((tx) => record(tx, companyId, caseId, "note", { body }, actor));
      return service.events(companyId, caseId);
    },

    async blockers(companyId: string, caseId: string): Promise<CaseBlocker[]> {
      await loadCaseRow(companyId, caseId);
      const rows = await db.select().from(caseBlockers).where(eq(caseBlockers.caseId, caseId)).orderBy(desc(caseBlockers.since));
      return rows.map(toBlocker);
    },

    async block(companyId: string, caseId: string, input: CaseBlockerCreate, actor: RequestActor | null): Promise<Case> {
      await loadCaseRow(companyId, caseId);
      const id = newId();
      await db.transaction(async (tx) => {
        await tx.insert(caseBlockers).values({ id, companyId, caseId, cause: input.cause, detail: input.detail, createdByKind: actor?.kind ?? null, createdById: actor?.id ?? null });
        await record(tx, companyId, caseId, "blocked", { blockerId: id, cause: input.cause, detail: input.detail }, actor);
      });
      return oneCase(companyId, caseId);
    },

    async unblock(companyId: string, caseId: string, blockerId: string, actor: RequestActor | null): Promise<Case> {
      const resolved = await db
        .update(caseBlockers)
        .set({ resolvedAt: now() })
        .where(and(eq(caseBlockers.companyId, companyId), eq(caseBlockers.caseId, caseId), eq(caseBlockers.id, blockerId), isNull(caseBlockers.resolvedAt)))
        .returning({ id: caseBlockers.id, cause: caseBlockers.cause });
      const cleared = resolved[0];
      if (!cleared) throw new NotFoundError("Blocker not found, or already cleared", { blockerId });
      await db.transaction((tx) => record(tx, companyId, caseId, "unblocked", { blockerId, cause: cleared.cause }, actor));
      return oneCase(companyId, caseId);
    },

    /** The whole set, like a task's labels: an add-and-remove pair would make two requests disagree. */
    async putLabels(companyId: string, caseId: string, labelIds: string[]): Promise<Case> {
      await loadCaseRow(companyId, caseId);
      if (labelIds.length > 0) {
        const known = await db.select({ id: labels.id }).from(labels).where(and(eq(labels.companyId, companyId), inArray(labels.id, labelIds)));
        if (known.length !== new Set(labelIds).size) throw new NotFoundError("One of those labels is not in this company", { field: "labelIds" });
      }
      await db.transaction(async (tx) => {
        await tx.delete(caseLabels).where(eq(caseLabels.caseId, caseId));
        if (labelIds.length > 0) await tx.insert(caseLabels).values([...new Set(labelIds)].map((labelId) => ({ caseId, labelId })));
      });
      return oneCase(companyId, caseId);
    },

    async linkTask(companyId: string, caseId: string, taskId: string, role: "work" | "output", actor: RequestActor | null): Promise<Case> {
      await loadCaseRow(companyId, caseId);
      const [task] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId))).limit(1);
      if (!task) throw new NotFoundError("Task not found in this company", { taskId });
      await db.transaction(async (tx) => {
        await tx.insert(caseTaskLinks).values({ caseId, taskId, role }).onConflictDoUpdate({ target: [caseTaskLinks.caseId, caseTaskLinks.taskId], set: { role } });
        await record(tx, companyId, caseId, "linked", { taskId, role }, actor);
      });
      return oneCase(companyId, caseId);
    },

    async unlinkTask(companyId: string, caseId: string, taskId: string, actor: RequestActor | null): Promise<Case> {
      await loadCaseRow(companyId, caseId);
      const removed = await db.delete(caseTaskLinks).where(and(eq(caseTaskLinks.caseId, caseId), eq(caseTaskLinks.taskId, taskId))).returning({ taskId: caseTaskLinks.taskId });
      if (removed.length === 0) throw new NotFoundError("That task is not linked to this case", { taskId });
      await db.transaction((tx) => record(tx, companyId, caseId, "unlinked", { taskId }, actor));
      return oneCase(companyId, caseId);
    },

    /** One level: the case and its children, each saying how many of its own it has. */
    async tree(companyId: string, caseId: string): Promise<CaseTree> {
      const root = await oneCase(companyId, caseId);
      const rows = await db.select().from(cases).where(and(eq(cases.companyId, companyId), eq(cases.parentCaseId, caseId))).orderBy(asc(cases.createdAt));
      const children = await assembleCases(companyId, rows);
      return { root, children: children.map((child) => ({ case: child, childCount: child.childCount })) };
    },

    /**
     * Where the whole thing stands.
     *
     * Counts the case and its children together, because "is this done" about a case with children is a
     * question about all of them — a parent marked resolved over two open children is the answer nobody
     * wants.
     */
    async rollup(companyId: string, caseId: string): Promise<CaseRollup> {
      const root = await loadCaseRow(companyId, caseId);
      const children = await db.select().from(cases).where(and(eq(cases.companyId, companyId), eq(cases.parentCaseId, caseId)));
      const all = [root, ...children];
      const blocked = await db
        .select({ caseId: caseBlockers.caseId })
        .from(caseBlockers)
        .where(and(eq(caseBlockers.companyId, companyId), isNull(caseBlockers.resolvedAt), inArray(caseBlockers.caseId, all.map((row) => row.id))));
      const open = all.filter((row) => row.status === "open").length;
      return {
        caseId,
        status: root.status,
        total: all.length,
        open,
        resolved: all.filter((row) => row.status === "resolved").length,
        blocked: new Set(blocked.map((row) => row.caseId)).size,
        allDone: open === 0,
      };
    },

    /**
     * Everything an agent needs to work the case, in one read.
     *
     * The alternative is six requests from a harness paying by the token for each, and a prompt assembled
     * from six answers that may not agree with each other.
     */
    async contextPack(companyId: string, caseId: string): Promise<CaseContextPack> {
      const subject = await oneCase(companyId, caseId);
      const [pipelineRow] = subject.pipelineId ? await db.select().from(pipelines).where(eq(pipelines.id, subject.pipelineId)).limit(1) : [];
      const docs = await db
        .select({ id: documents.id, key: documents.key, title: documents.title })
        .from(documents)
        .where(and(eq(documents.companyId, companyId), eq(documents.ownerKind, "case"), eq(documents.ownerId, caseId)));
      const childRows = await db.select().from(cases).where(and(eq(cases.companyId, companyId), eq(cases.parentCaseId, caseId))).orderBy(asc(cases.createdAt));
      return {
        case: subject,
        pipeline: pipelineRow
          ? { key: pipelineRow.key, name: pipelineRow.name, stageName: subject.stageName, nextStages: subject.nextStages.map((stage) => stage.stageName) }
          : null,
        events: await service.events(companyId, caseId),
        documents: docs,
        children: childRows.map((row) => ({ id: row.id, identifier: row.identifier, title: row.title, status: row.status })),
      };
    },

    // ---- automation ----

    async automationExecutions(companyId: string, caseId: string): Promise<AutomationExecution[]> {
      await loadCaseRow(companyId, caseId);
      const rows = await db
        .select({ execution: pipelineAutomationExecutions, stageName: pipelineStages.name, taskIdentifier: tasks.identifier })
        .from(pipelineAutomationExecutions)
        .leftJoin(pipelineStages, eq(pipelineStages.id, pipelineAutomationExecutions.stageId))
        .leftJoin(tasks, eq(tasks.id, pipelineAutomationExecutions.taskId))
        .where(eq(pipelineAutomationExecutions.caseId, caseId))
        .orderBy(desc(pipelineAutomationExecutions.createdAt));
      return rows.map((row) => ({
        id: row.execution.id,
        stageId: row.execution.stageId,
        stageName: row.stageName,
        outcome: row.execution.outcome,
        detail: row.execution.detail,
        taskId: row.execution.taskId,
        taskIdentifier: row.taskIdentifier,
        attempt: row.execution.attempt,
        createdAt: row.execution.createdAt.toISOString(),
      }));
    },

    /**
     * Try a failed automation again.
     *
     * Only a failure is retryable: a `skipped` attempt did the right thing and an attempt that `ran` already
     * made the task, so retrying either would be making a second task nobody asked for.
     */
    async retryAutomation(companyId: string, caseId: string, executionId: string, actor: RequestActor | null): Promise<AutomationExecution[]> {
      const [execution] = await db
        .select()
        .from(pipelineAutomationExecutions)
        .where(and(eq(pipelineAutomationExecutions.companyId, companyId), eq(pipelineAutomationExecutions.caseId, caseId), eq(pipelineAutomationExecutions.id, executionId)))
        .limit(1);
      if (!execution) throw new NotFoundError("Automation attempt not found", { executionId });
      if (execution.outcome !== "failed") throw new ConflictError("Only a failed attempt can be retried", { outcome: execution.outcome });
      const [stage] = execution.stageId ? await db.select().from(pipelineStages).where(eq(pipelineStages.id, execution.stageId)).limit(1) : [];
      await runAutomation(companyId, caseId, stage, actor, execution.attempt + 1);
      return service.automationExecutions(companyId, caseId);
    },

    /** Run the current stage's automation again, whatever happened last time. The operator asked for it. */
    async rerunStage(companyId: string, caseId: string, actor: RequestActor | null): Promise<AutomationExecution[]> {
      const row = await loadCaseRow(companyId, caseId);
      const [stage] = row.stageId ? await db.select().from(pipelineStages).where(eq(pipelineStages.id, row.stageId)).limit(1) : [];
      const attempts = await db
        .select({ attempt: pipelineAutomationExecutions.attempt })
        .from(pipelineAutomationExecutions)
        .where(and(eq(pipelineAutomationExecutions.caseId, caseId), row.stageId ? eq(pipelineAutomationExecutions.stageId, row.stageId) : isNull(pipelineAutomationExecutions.stageId)))
        .orderBy(desc(pipelineAutomationExecutions.attempt))
        .limit(1);
      await runAutomation(companyId, caseId, stage, actor, (attempts[0]?.attempt ?? 0) + 1);
      return service.automationExecutions(companyId, caseId);
    },

    /**
     * The review queue: every open case sitting in a stage nobody has claimed, across every pipeline.
     *
     * Paperclip has a page for this because it is the question a person opens the product to answer — what
     * is waiting for me — and it is not answerable from any one pipeline's page.
     */
    async reviewQueue(companyId: string): Promise<Case[]> {
      await requireCompany(companyId);
      const rows = await db
        .select()
        .from(cases)
        .where(and(eq(cases.companyId, companyId), eq(cases.status, "open"), isNull(cases.claimedByAgentId)))
        .orderBy(asc(cases.enteredStageAt), asc(cases.createdAt))
        .limit(200);
      return assembleCases(companyId, rows);
    },
  };
  return service;
}

export type PipelineService = ReturnType<typeof createPipelineService>;
