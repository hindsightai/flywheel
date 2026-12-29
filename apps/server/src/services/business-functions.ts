import { authorizeMutation } from "../auth/run-authority";
import { retireFunctionWorkMemoryWithin } from "./work-product-memory";
import { and, eq } from "drizzle-orm";
import { entryInstalledBefore } from "../repos/browser-scope";
import { deliverableTypes, newId, pipelineStages, pipelineTransitions, pipelines, teams, type Database, type Executor } from "@hindsightai/db";
import type {
  Actor,
  MemberRole,
  BusinessFunction,
  BusinessFunctionCreate,
  BusinessFunctionPatch,
  CommitmentSlot,
  CommitmentSlotDay,
  CommitmentSet,
  CommitmentSlotRecord,
  CommitmentUpsert,
  DeliverableTypeCreate,
} from "@hindsightai/shared";
import { findSolution, mergePacing, PacingChange, pacingOf } from "@hindsightai/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById, lockCompany } from "../repos/companies";
import * as repo from "../repos/business-functions";
import { leadOfFunction } from "../repos/function-of-task";
import { standingTasksOf } from "../repos/tasks";
import type { RequestActor } from "../auth/current-actor";
import { writeGuardrailsOfNewFunctionWithin } from "./guardrail-rules";
import { readDashboardLifecycle } from "./function-dashboard";
import { gettingStartedOf } from "./getting-started-view";
import { milestonesOf } from "./milestones";
import type { KeptRoutineHook } from "./kept-routines";
import type { PipelineService } from "./pipelines";
import type { GettingStartedService } from "./getting-started";
import type { SetupService } from "./setup";
import type { TeamBanks } from "./team-banks";
import { retireTransferredLookbacks } from "./work-product-lookbacks";
import type { TaskService } from "./tasks";
import type { RuleService } from "./rules";
import { isOnTeam, requireLeadWhenAgent, requireOnTeam } from "./team-lead";

export interface BusinessFunctionServiceDeps {
  tasks: Pick<TaskService, "cancelWithin">;
  db: Database;
  pipelines: Pick<PipelineService, "createPipelineWithin">;
  gettingStarted: Pick<GettingStartedService, "openReadyWithin">;
  setup: Pick<SetupService, "startFunctionIfNothingOwed">;
  log: Logger;
  /** Writes the guardrails of each new function. */
  rules: Pick<RuleService, "createWithin">;
  /** Task I1: a new function's team bank gets the template, after the commit. */
  teamBanks?: Pick<TeamBanks, "syncMissionOfFunction"> | undefined;
  /** Part C: each function with a lead gets the routines the server keeps. */
  keptRoutines?: KeptRoutineHook | undefined;
  now?: () => Date;
}

/**
 * The promise, checked against the shape it says it is.
 *
 * One table holds all three shapes, so nothing in the database stops a `clock_slot` with no times. A promise
 * that names no time is a promise nothing can be measured against, which is the failure this product is ending.
 */
export function validateCommitment(input: CommitmentUpsert): void {
  if (input.kind === "clock_slot") {
    if (input.times.length === 0) throw new ValidationError("A clock slot promise needs at least one time", { field: "commitment.times" });
    if (!input.timezone) throw new ValidationError("A clock slot promise needs a timezone", { field: "commitment.timezone" });
  }
  if (input.kind === "rate") {
    if (input.count === null) throw new ValidationError("A rate promise needs a count", { field: "commitment.count" });
    if (input.periodMinutes === null) throw new ValidationError("A rate promise needs a period", { field: "commitment.periodMinutes" });
  }
  if (input.kind === "response_window" && input.withinMinutes === null) {
    throw new ValidationError("A response window promise needs a window", { field: "commitment.withinMinutes" });
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

const reportingDayFormats = new Map<string, Intl.DateTimeFormat>();

/**
 * The calendar day an instant falls on in a timezone, as `2026-10-28`.
 *
 * A slot at 18:00 Chicago is 23:00 UTC, and a slot at 23:00 Chicago is 04:00 UTC the next day. The day the
 * person sees is the Chicago one, so the day is read through the zone.
 */
export function dayIn(timezone: string, at: Date): string {
  if (timezone === "UTC") return at.toISOString().slice(0, 10);
  let format = reportingDayFormats.get(timezone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
    reportingDayFormats.set(timezone, format);
  }
  const parts = format.formatToParts(at);
  const part = (type: string) => parts.find((candidate) => candidate.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function createBusinessFunctionService(deps: BusinessFunctionServiceDeps) {
  const { db, log } = deps;
  const now = deps.now ?? (() => new Date());

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  async function requireTeam(tx: Executor, companyId: string, teamId: string): Promise<void> {
    const [row] = await tx.select({ id: teams.id }).from(teams).where(and(eq(teams.companyId, companyId), eq(teams.id, teamId))).limit(1);
    if (!row) throw new NotFoundError("Team not found in this organization", { field: "teamId", teamId });
  }

  async function requirePipeline(tx: Executor, companyId: string, pipelineId: string): Promise<void> {
    const [row] = await tx.select({ id: pipelines.id }).from(pipelines).where(and(eq(pipelines.companyId, companyId), eq(pipelines.id, pipelineId))).limit(1);
    if (!row) throw new NotFoundError("Pipeline not found in this organization", { field: "pipelineId", pipelineId });
  }

  /**
   * Spec 2026-11-03, rule 1: a type declared after the install gets two stages, Open and Done, so its work products
   * have a stage. The owner of Open is the agent that declared it, else the lead of the function. Done is terminal.
   * The person changes the stages on the "Change the stages" page.
   */
  async function stagesForDeclaredType(tx: Executor, companyId: string, functionId: string, typeId: string, input: DeliverableTypeCreate, actor: RequestActor | null): Promise<void> {
    const fn = await repo.findFunction(tx, companyId, functionId);
    if (!fn) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: functionId });
    const owner = actor?.kind === "agent" ? actor.id : fn.leadAgentId;
    const key = `${fn.slug}-${input.key}`;
    const [taken] = await tx.select({ id: pipelines.id }).from(pipelines).where(and(eq(pipelines.companyId, companyId), eq(pipelines.key, key))).limit(1);
    const pipelineId = newId();
    await tx.insert(pipelines).values({
      id: pipelineId,
      companyId,
      // A key another pipeline holds gets the type's id after it.
      key: taken ? `${key}-${typeId.slice(-8)}` : key,
      name: input.label,
      description: "",
      intakeForm: [],
      businessFunctionId: functionId,
      createdByKind: actor?.kind ?? null,
      createdById: actor?.id ?? null,
    });
    const openId = newId();
    const doneId = newId();
    await tx.insert(pipelineStages).values([
      { id: openId, companyId, pipelineId, key: "open", name: "Open", description: "", position: 0, ownerAgentId: owner, isTerminal: false, slaMinutes: null },
      { id: doneId, companyId, pipelineId, key: "done", name: "Done", description: "", position: 1, ownerAgentId: null, isTerminal: true, slaMinutes: null },
    ]);
    await tx.insert(pipelineTransitions).values({ companyId, pipelineId, fromStageId: openId, toStageId: doneId });
    await tx.update(deliverableTypes).set({ pipelineId }).where(eq(deliverableTypes.id, typeId));
  }

  const slugTaken = (slug: string) => new ConflictError(`A business function called ${slug} already exists in this organization`, { field: "slug" });

  async function assemble(companyId: string, rows: repo.BusinessFunctionRow[]): Promise<BusinessFunction[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const types = await repo.typesOfFunctions(db, ids);
    const promises = await repo.commitmentsOfFunctions(db, ids);
    const standing = await standingTasksOf(db, companyId, ids);
    const milestones = await milestonesOf(db, ids);
    const steps = await gettingStartedOf(db, companyId, rows);
    const organization = await findCompanyById(db, companyId);
    return rows.map((row) => ({
      id: row.id,
      companyId: row.companyId,
      teamId: row.teamId,
      name: row.name,
      slug: row.slug,
      solutionKey: row.solutionKey,
      lookbacksEnabled: repo.lookbacksEnabledFor(row),
      status: row.status,
      pipelineId: row.pipelineId,
      traits: repo.toTraits(row),
      deliverableTypes: types.filter((type) => type.businessFunctionId === row.id).map(repo.toDeliverableType),
      commitment: promises.filter((promise) => promise.businessFunctionId === row.id).map(repo.toCommitment)[0] ?? null,
      standingTaskId: standing.get(row.id) ?? null,
      leadAgentId: row.leadAgentId,
      milestones: milestones.get(row.id) ?? [],
      gettingStarted: steps.get(row.id) ?? [],
      pacing: pacingOf(row.pacing, organization?.pacing),
      resultReaderAgentId: row.resultReaderAgentId,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async function one(companyId: string, id: string): Promise<BusinessFunction> {
    const row = await repo.findFunction(db, companyId, id);
    if (!row) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: id });
    const [item] = await assemble(companyId, [row]);
    if (!item) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: id });
    return item;
  }

  async function addType(tx: Executor, companyId: string, functionId: string, input: DeliverableTypeCreate, actor: RequestActor | null = null): Promise<string> {
    const names = input.fields.map((field) => field.name);
    if (new Set(names).size !== names.length) throw new ValidationError("A type names each field once", { field: "deliverableTypes.fields" });
    const id = newId();
    try {
      await repo.insertDeliverableType(tx, {
        id,
        companyId,
        businessFunctionId: functionId,
        key: input.key,
        label: input.label,
        fields: input.fields,
        completedBy: input.completedBy,
        deliverableMedia: input.deliverableMedia ?? null,
        maxBytes: input.maxBytes,
        isDeliverable: input.isDeliverable,
        resultAfterHours: input.resultAfterHours,
        resultReadsAtHours: input.resultReadsAtHours ?? null,
        // Part 6, Task 6.2: who declared it after the install, and why. The install passes no actor.
        reason: input.reason ?? null,
        createdByKind: actor?.kind ?? null,
        createdById: actor?.id ?? null,
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError(`This function already has a type called ${input.key}`, { field: "deliverableTypes.key" });
      throw err;
    }
    return id;
  }

  async function setCommitment(tx: Executor, companyId: string, functionId: string, input: CommitmentUpsert): Promise<void> {
    validateCommitment(input);
    await repo.upsertCommitment(tx, {
      id: newId(),
      companyId,
      businessFunctionId: functionId,
      kind: input.kind,
      times: input.times,
      timezone: input.timezone,
      count: input.count,
      periodMinutes: input.periodMinutes,
      withinMinutes: input.withinMinutes,
      wipCap: input.wipCap,
    });
  }

  /**
   * The function, its types and its promise, in one transaction.
   *
   * Instantiating a solution makes all three. A function with no type is one no deliverable task can name, so a create
   * that gets halfway leaves a function nothing can be filed against.
   *
   * Every new function gets the guardrails, whoever makes it. The function takes the organization lock first, as a
   * rule change does. Returns the id and the ids of the standard guardrails, in guardrail order.
   */
  async function createWithin(tx: Executor, companyId: string, input: BusinessFunctionCreate, actor: Actor, options: { planning?: "optional" | "required"; leadAgentId?: string | null; timeZone?: string } = {}): Promise<{ id: string; guardrailIds: string[] }> {
    if (!(await lockCompany(tx, companyId))) throw new NotFoundError("Organization not found", { companyId });
    await requireTeam(tx, companyId, input.teamId);
    if (input.pipelineId) await requirePipeline(tx, companyId, input.pipelineId);
    const id = newId();
    // A later install of a catalog entry signs in apart from the earlier ones. The lock above orders two installs.
    const signsInApart = await entryInstalledBefore(tx, companyId, input.solutionKey ?? "");
    try {
      await repo.insertFunction(tx, {
        id,
        companyId,
        teamId: input.teamId,
        name: input.name,
        slug: input.slug,
        solutionKey: input.solutionKey,
        kickoffPath: input.kickoffPath ?? findSolution(input.solutionKey)?.gettingStarted ?? [],
        lookbacksEnabled: input.lookbacksEnabled ?? null,
        status: input.status,
        pipelineId: input.pipelineId,
        ...input.traits,
        // Existing manually provisioned workflows without a kickoff start commissioned.
        optionalPlanning: options.planning === "optional",
        planAcceptedAt: options.planning ? null : new Date(),
        // The install names the lead it hired. A function made by hand has no lead until somebody names one.
        leadAgentId: options.leadAgentId ?? null,
        signsInApart,
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw slugTaken(input.slug);
      throw err;
    }
    for (const type of input.deliverableTypes) await addType(tx, companyId, id, type);
    if (input.commitment) await setCommitment(tx, companyId, id, input.commitment);
    const guardrailIds = await writeGuardrailsOfNewFunctionWithin(deps.rules, tx, companyId, id, actor);
    await deps.keptRoutines?.ensureKeptRoutinesWithin(tx, companyId, id, options.timeZone);
    log.info("business function created", { companyId, businessFunctionId: id, slug: input.slug, solutionKey: input.solutionKey });
    return { id, guardrailIds };
  }

  /** Each declared path includes a plan. Its document lives on a function-owned pipeline. */
  async function prepareKickoff(tx: Executor, companyId: string, id: string, actor: Actor | null) {
    const fn = await repo.findFunction(tx, companyId, id);
    if (!fn?.kickoffPath?.length) return;
    if (!fn.pipelineId) {
      const pipeline = await deps.pipelines.createPipelineWithin(tx, companyId, {
        key: `function-${id}`, name: fn.name, description: "", intakeForm: [], stages: [],
      }, actor, { businessFunctionId: id });
      await repo.updateFunction(tx, companyId, id, { pipelineId: pipeline.id });
    }
    if (fn.status === "setting_up") await deps.setup.startFunctionIfNothingOwed(tx, companyId, id);
    else if (fn.status === "running") await deps.gettingStarted.openReadyWithin(tx, companyId, id);
  }

  async function patch(companyId: string, id: string, patch: BusinessFunctionPatch): Promise<BusinessFunction> {
    await requireCompany(companyId);
    await db.transaction(async (tx) => {
      // Keep closure-team retirement ordered with a lead completing its review.
      if (patch.teamId !== undefined) await lockCompany(tx, companyId);
      // The lock keeps an agent's change of the pacing, written at the same time, from being lost.
      const current = await repo.findFunctionForUpdate(tx, companyId, id);
      if (!current) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: id });
      const changes: repo.BusinessFunctionChanges = { updatedAt: now() };
      // Part C: a new team can give the function a new lead. The kept routines go to that lead, with the new team's skills.
      const leadBefore = patch.teamId !== undefined && patch.teamId !== current.teamId && deps.keptRoutines ? await leadOfFunction(tx, companyId, id) : undefined;
      if (patch.teamId !== undefined) {
        await requireTeam(tx, companyId, patch.teamId);
        if (current.teamId !== patch.teamId) {
          await retireTransferredLookbacks(tx, deps.tasks, companyId, id, current.teamId);
          await retireFunctionWorkMemoryWithin(tx, companyId, id);
        }
        changes.teamId = patch.teamId;
      }
      if (patch.kickoffPath !== undefined) changes.kickoffPath = patch.kickoffPath;
      if (patch.lookbacksEnabled !== undefined) changes.lookbacksEnabled = patch.lookbacksEnabled;
      if (patch.name !== undefined) changes.name = patch.name;
      if (patch.status !== undefined) changes.status = patch.status;
      if (patch.pipelineId !== undefined) {
        if (patch.pipelineId) await requirePipeline(tx, companyId, patch.pipelineId);
        changes.pipelineId = patch.pipelineId;
      }
      if (patch.traits !== undefined) Object.assign(changes, patch.traits);
      // The person's switch settles testing. A lead's choice from the plan must not override it at acceptance.
      if (patch.traits?.hasArms !== undefined) changes.testsAsked = null;
      // The person's change goes over the stored values with no request. No rule holds the person.
      if (patch.pacing !== undefined) changes.pacing = mergePacing(PacingChange, current.pacing, patch.pacing);
      if (patch.resultReaderAgentId !== undefined) changes.resultReaderAgentId = patch.resultReaderAgentId;
      await repo.updateFunction(tx, companyId, id, changes);
      if (patch.kickoffPath?.length || (current.status === "paused" && patch.status === "running")) await prepareKickoff(tx, companyId, id, null);
      if (leadBefore !== undefined) await deps.keptRoutines?.teamChangedWithin(tx, companyId, id, leadBefore);
      // After the write, so a new team in the same patch is the team the reader must work on.
      if (patch.resultReaderAgentId) {
        const readerId = patch.resultReaderAgentId;
        await requireOnTeam(tx, companyId, id, readerId, () => new ValidationError("Give the job of reading results to an agent of the function's team.", { field: "resultReaderAgentId", agentId: readerId }));
      }
      // A reader of the old team does not read for the new team. The lead reads results again.
      if (patch.teamId !== undefined && patch.resultReaderAgentId === undefined && current.resultReaderAgentId) {
        if (!(await isOnTeam(tx, companyId, id, current.resultReaderAgentId))) await repo.updateFunction(tx, companyId, id, { resultReaderAgentId: null });
      }
      if (patch.commitment !== undefined) {
        if (patch.commitment === null) await repo.deleteCommitment(tx, companyId, id);
        else await setCommitment(tx, companyId, id, patch.commitment);
      }
    });
    return one(companyId, id);
  }

  return {
    createWithin,
    addTypeWithin:addType,
    stagesForDeclaredType,
    dashboardLifecycle: (companyId: string, id: string, viewer: { userId: string; role: MemberRole }) => readDashboardLifecycle(db, companyId, id, viewer),

    async list(companyId: string): Promise<BusinessFunction[]> {
      await requireCompany(companyId);
      return assemble(companyId, await repo.listFunctions(db, companyId));
    },

    async get(companyId: string, id: string): Promise<BusinessFunction> {
      await requireCompany(companyId);
      return one(companyId, id);
    },

    async create(companyId: string, input: BusinessFunctionCreate, actor: Actor): Promise<BusinessFunction> {
      await requireCompany(companyId);
      const { id } = await db.transaction(async (tx) => {
        const hasDeclaredPath = !!input.kickoffPath?.length;
        const made = await createWithin(tx, companyId, input, actor, hasDeclaredPath ? { planning: "required" } : {});
        if (hasDeclaredPath) await prepareKickoff(tx, companyId, made.id, actor);
        return made;
      });
      await deps.teamBanks?.syncMissionOfFunction(companyId, id);
      return one(companyId, id);
    },

    patch,

    /**
     * set_cadence: the lead sets the function's promise, with the reason. A person passes too.
     *
     * It uses the patch a person makes. An agent passes only as the lead of the function, with a reason. The
     * function has no activity log, so the reason goes to the server log.
     */
    async setCommitment(companyId: string, input: CommitmentSet, actor: RequestActor | null): Promise<BusinessFunction> {
      await requireCompany(companyId);
      await requireLeadWhenAgent(db, companyId, input.businessFunctionId, actor, input.reason);
      const changed = await patch(companyId, input.businessFunctionId, { commitment: input.commitment });
      log.info("commitment set", { companyId, businessFunctionId: input.businessFunctionId, kind: input.commitment.kind, actor: actor ? `${actor.kind}:${actor.id}` : null, reason: input.reason });
      return changed;
    },

    /** A type added to a function that is already running. The field list a running function has is its own. */
    /** Part 6, Task 6.2: a person, or the lead of the function's team with a reason. */
    async addDeliverableType(companyId: string, functionId: string, input: DeliverableTypeCreate, actor: RequestActor | null = null): Promise<BusinessFunction> {
      await requireCompany(companyId);
      await one(companyId, functionId);
      await db.transaction(async (tx) => {
        await authorizeMutation(tx, actor, { companyId, functionIds: [functionId], standing: true });
        await requireLeadWhenAgent(tx, companyId, functionId, actor, input.reason);
        const typeId = await addType(tx, companyId, functionId, input, actor);
        await stagesForDeclaredType(tx, companyId, functionId, typeId, input, actor);
      });
      return one(companyId, functionId);
    },

    /**
     * One clock slot, written down after it passed.
     *
     * A skipped slot carries its reason and is never made up. Two records of the same slot are refused, because
     * a slot that both filled and skipped is two answers to one question.
     */
    async recordSlot(companyId: string, functionId: string, input: CommitmentSlotRecord): Promise<CommitmentSlot> {
      await requireCompany(companyId);
      await one(companyId, functionId);
      if (input.status === "skipped" && input.reason.trim() === "") throw new ValidationError("A skipped slot says why", { field: "reason" });
      if (input.status === "filled" && input.taskId === null) throw new ValidationError("A filled slot names its task", { field: "taskId" });
      // The foreign key checks the id alone, so a task from another company is refused here.
      if (input.taskId !== null && !(await repo.taskExists(db, companyId, input.taskId))) throw new NotFoundError("Task not found", { taskId: input.taskId });
      try {
        const row = await repo.insertCommitmentSlot(db, {
          id: newId(),
          companyId,
          businessFunctionId: functionId,
          slotAt: new Date(input.slotAt),
          status: input.status,
          taskId: input.taskId,
          reason: input.reason,
        });
        return repo.toCommitmentSlot(row);
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError("That slot is already written down", { field: "slotAt" });
        throw err;
      }
    },

    async listSlots(companyId: string, functionId: string): Promise<CommitmentSlot[]> {
      await requireCompany(companyId);
      await one(companyId, functionId);
      return (await repo.listCommitmentSlots(db, companyId, functionId)).map(repo.toCommitmentSlot);
    },

    /**
     * One day of slots, read in the commitment's timezone, and the record since the first slot passed.
     *
     * The day defaults to today in that zone. A function whose promise names no zone is read in UTC, so a
     * function with slots written before its promise changed still answers.
     */
    async slotsOfDay(companyId: string, functionId: string, day?: string): Promise<CommitmentSlotDay> {
      await requireCompany(companyId);
      const fn = await one(companyId, functionId);
      const timezone = fn.commitment?.timezone ?? "UTC";
      const chosen = day ?? dayIn(timezone, now());
      // No zone is more than a day from UTC, so the day's slots all sit in the UTC window from the day before to
      // the day after. The window keeps the read small; the zone check on each row keeps it exact.
      const midnight = new Date(`${chosen}T00:00:00Z`);
      const from = new Date(midnight.getTime() - DAY_MS);
      const to = new Date(midnight.getTime() + 2 * DAY_MS);
      const [rows, totals] = await Promise.all([repo.listCommitmentSlotsBetween(db, companyId, functionId, from, to), repo.commitmentSlotTotals(db, companyId, functionId)]);
      return {
        day: chosen,
        timezone,
        slots: rows.filter((row) => dayIn(timezone, row.slot.slotAt) === chosen).map((row) => ({ ...repo.toCommitmentSlot(row.slot), taskTitle: row.taskTitle })),
        since: totals.first ? totals.first.toISOString() : null,
        totals: { skipped: totals.byStatus.skipped, filled: totals.byStatus.filled },
      };
    },
  };
}

export type BusinessFunctionService = ReturnType<typeof createBusinessFunctionService>;
