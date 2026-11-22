import { newId, type Database, type Executor } from "@hindsight-os/db";
import { connectorIdentity, FactDimensions, READING_MAX_AGE_DAYS, READING_MAX_AHEAD_MS, type Fact, type FactRecord, type Measure, type MeasureDefine, type ReadingRecord, type ReportSource } from "@hindsight-os/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import type { RequestActor } from "../auth/current-actor";
import { findAgent } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import * as repo from "../repos/facts";
import { findDeliverableType, findFunction } from "../repos/business-functions";
import { functionOfTask, scopeOfCall } from "../repos/function-of-task";
import { findTask } from "../repos/tasks";
import { readingEvidenceSince } from "../repos/tool-invocations";
import { findWorkProduct } from "../repos/work-products";
import { choiceFieldsOf } from "./deliverable-fields";
import { provingNames } from "./reading-evidence";
import { measureGoalStartsWithin, startMeasuredReason, toGoal } from "./goals";
import { defineKpiWithin, kpiOf } from "./kpis";
import { requireLeadWhenAgent } from "./team-lead";
import type { ConnectTasksService } from "./connect-tasks";
import type { MemoryService } from "./memory";

export interface FactServiceDeps {
  db: Database;
  log: Logger;
  /** The clock a reading's time is checked against. */
  now?: () => Date;
  /**
   * P3.3: what proves a reading happened in the browser.
   *
   * The fact store asks whether this agent holds a live browser on the page the measure names. Absent, every
   * agent-written fact records `agent`, which is what the server does when it cannot prove anything better.
   */
  browsers?: { readsOrigin(companyId: string, agentId: string, origin: string): Promise<boolean> };
  /** Part 5: a reading for a deliverable goes to memory after the commit, with the deliverable's choices. */
  memory?: Pick<MemoryService, "retainReading" | "retainGoal" | "syncLabelsOf"> | undefined;
  /** A reading through a signed-in browser or a connector closes the setup task that asked to connect that tool. */
  connectTasks?: Pick<ConnectTasksService, "readThroughWithin"> | undefined;
}

/** How long after a tool call its numbers prove a reading. A reading is recorded in the run that read it. */
const CONNECTOR_READ_WINDOW_MS = 60 * 60 * 1000;

/** The counts this server can take from its own rows, by measure key. `repos/facts.ts` holds the lists. */
const COUNTS = repo.COUNTS;

/** A count reading: no task, no work product, no dimensions and nobody behind it. */
function countRow(measure: repo.MeasureRow, value: number, readAt: Date): repo.NewFactRow {
  return {
    id: newId(),
    companyId: measure.companyId,
    measureId: measure.id,
    businessFunctionId: measure.businessFunctionId,
    taskId: null,
    workProductId: null,
    value: String(value),
    dimensions: {},
    sampleSize: null,
    source: "count",
    readAt,
    recordedByKind: null,
    recordedById: null,
  };
}

/**
 * Every count measure of one function, counted again, inside the act that changed what it counts.
 *
 * A work product that moves can change a count. A send-out adds to "published" and to the days to finish. A
 * send-back lowers "approved with no change". So the move calls this on its own transaction. The counts read
 * the rows of the move, and the readings commit with the move. The live event of the move reaches the page
 * only after that commit, so the page reads the new readings when it refreshes.
 *
 * The counts run in a savepoint. A count that fails rolls back only the readings. The server logs it, and the
 * move goes on. A measure with no count in `COUNTS` gets no reading, because a count nobody wrote is not a zero.
 */
export async function recountFunctionWithin(executor: Executor, log: Logger, companyId: string, functionId: string): Promise<number> {
  try {
    const written = await executor.transaction(async (inner) => {
      let n = 0;
      const readAt = new Date();
      for (const measure of await repo.listMeasures(inner, companyId, functionId)) {
        const counter = measure.source === "count" ? COUNTS[measure.key] : undefined;
        if (!counter) continue;
        await repo.insertFact(inner, countRow(measure, await counter(inner, companyId, functionId), readAt));
        n += 1;
      }
      return n;
    });
    if (written > 0) log.info("count readings recorded", { companyId, businessFunctionId: functionId, readings: written });
    return written;
  } catch (err) {
    // The move matters more than the reading of it.
    log.warn("count readings not recorded", { companyId, businessFunctionId: functionId, error: err instanceof Error ? err.message : String(err) });
    return 0;
  }
}

/** The UTC day of a time. The progress screen draws one point per UTC day. */
const utcDay = (at: Date): string => at.toISOString().slice(0, 10);

/**
 * The fact store: the measures a function reports, and the readings of them.
 *
 * Two rules hold everything else up.
 *
 * A fact is immutable. The service writes and reads; there is no patch and no delete. A correction is a later
 * fact with a later `readAt`. The old model let four writers move one number, so the current value and the
 * newest reading could disagree, and a redraft destroyed the history.
 *
 * The server decides a fact's source. The caller says what the number is and when it was true; what read it
 * comes from who wrote it and from what the server can prove. An agent writing through the API gets `agent`
 * whatever its body says, unless a tool result it just got held the number (`connector`) or its browser is
 * open on the page the measure names (`browser`). `recount` counts our own rows and writes `count`.
 */
export function createFactService(deps: FactServiceDeps) {
  const { db, log } = deps;
  const now = deps.now ?? (() => new Date());

  /**
   * Part 4: a reading is true at a time that has come, and not long ago.
   *
   * A time in the future is a typing mistake or a wrong clock. A time more than 400 days back is outside every
   * window the progress screen reads.
   */
  function requireReadAtInRange(readAt: string): void {
    const at = new Date(readAt).getTime();
    if (at > now().getTime() + READING_MAX_AHEAD_MS) throw new ValidationError("A reading cannot be in the future.", { field: "readAt" });
    if (at < now().getTime() - READING_MAX_AGE_DAYS * 24 * 60 * 60 * 1000) {
      throw new ValidationError(`A reading cannot be more than ${READING_MAX_AGE_DAYS} days old.`, { field: "readAt" });
    }
  }

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  /** One measure, from one REPORTS line. The key names it inside its function and may be used once. */
  async function defineWithin(tx: Executor, companyId: string, functionId: string, input: MeasureDefine, actor: RequestActor | null = null): Promise<Measure> {
    // The page is what makes `browser` provable, so a measure that declares `browser` names one. The table
    // carries the same check, and `MeasureDefine` refuses it too: the invariant holds at all three.
    if (input.source === "browser" && !input.origin) {
      throw new ValidationError("A number read in the browser names the page it is read on", { field: "origin" });
    }
    try {
      const row = await repo.insertMeasure(tx, {
        id: newId(),
        companyId,
        businessFunctionId: functionId,
        key: input.key,
        name: input.name,
        unit: input.unit,
        source: input.source,
        fromName: input.from,
        origin: input.origin,
        readAtClock: input.readAtClock,
        timezone: input.timezone,
        settleDays: input.settleDays,
        // Part 6, Task 6.2: who declared it after the install, and why. The install passes no actor.
        reason: input.reason ?? null,
        createdByKind: actor?.kind ?? null,
        createdById: actor?.id ?? null,
      });
      return repo.toMeasure(row);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError(`This function already reports a number called ${input.key}`, { field: "key" });
      throw err;
    }
  }

  /**
   * What an agent's reading records.
   *
   * `agent`, unless the server can prove better. Two things prove a reading. A tool call of this agent through
   * the measure's source returned the value: then the fact says `connector`. Or the measure declares `browser`,
   * and this agent holds a live browser on the page it names now. Both answer from what the server saw, never
   * from the request.
   *
   * Three answers record `agent`: a measure an agent reads or the server counts, a writer that is not an agent,
   * and a reading that neither a tool result nor the browser shows. `report_key_result` took `source: "platform"` from its caller and
   * checked nothing. This is the check.
   */
  /** The source, and for a connector the identities of the tool that read the number. */
  async function proofForAgent(companyId: string, actor: RequestActor, measure: repo.MeasureRow, value: number): Promise<{ source: ReportSource; identities: string[] }> {
    const agent = { source: "agent" as const, identities: [] };
    if (actor.kind !== "agent") return agent;
    if (measure.source === "agent" || measure.source === "count") return agent;
    const identities = await readThroughConnector(companyId, actor.id, measure.fromName, value);
    if (identities) return { source: "connector", identities };
    if (measure.source !== "browser" || !measure.origin || !deps.browsers) return agent;
    return (await deps.browsers.readsOrigin(companyId, actor.id, measure.origin)) ? { source: "browser", identities: [] } : agent;
  }

  /**
   * A reading that a browser or a connector made proves the tool is reachable, so the setup task that asked to
   * connect it closes. The close runs in a savepoint. A failure in it is logged and the reading stays.
   */
  async function settleSetupWithin(tx: Executor, companyId: string, measure: repo.MeasureRow, proof: { source: ReportSource; identities: string[] }, actor: RequestActor): Promise<void> {
    if (!deps.connectTasks || (proof.source !== "browser" && proof.source !== "connector")) return;
    const through = proof.source;
    try {
      await (tx as Database).transaction((savepoint) =>
        deps.connectTasks!.readThroughWithin(savepoint, companyId, measure.businessFunctionId, { origin: through === "browser" ? measure.origin : null, identities: proof.identities }, through, { kind: "agent", id: actor.id }),
      );
    } catch (err) {
      log.warn("a reading could not close its setup task", { companyId, measureId: measure.id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  /**
   * Whether a tool call of this agent, in the last hour, went through the measure's source and returned the value.
   *
   * The server kept the numbers of each result when it passed the result to the agent, so this answers from what
   * the tool said and never from the agent.
   * The answer is the identities of the names of the proving call, or null. A measure read on a page proves the same way when the team has a
   * connection to the same source: "Search Console" is read on a page or through its connector.
   */
  async function readThroughConnector(companyId: string, agentId: string, source: string, value: number): Promise<string[] | null> {
    const since = new Date(now().getTime() - CONNECTOR_READ_WINDOW_MS);
    const evidence = await readingEvidenceSince(db, companyId, agentId, since);
    for (const one of evidence) {
      const names = provingNames(one, source, value);
      if (names.length > 0) return names.map((name) => connectorIdentity(name));
    }
    return null;
  }

  /** Part 4: a second reading of one deliverable, measure and read time is refused. A retry must not count twice. */
  async function insertOnce(tx: Executor, row: repo.NewFactRow): Promise<repo.FactRow> {
    try {
      return await repo.insertFact(tx, row);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("That reading is already recorded.", { field: "readAt" });
      throw err;
    }
  }

  /**
   * Part 4: the choices of a work product, as dimensions.
   *
   * Each choice field the type declares, with the value the work product holds. An empty value is left out. A
   * value longer than a dimension holds is cut to fit.
   */
  async function choicesOf(companyId: string, workProduct: { typeId: string; fields: Record<string, unknown> }): Promise<FactDimensions> {
    const type = await findDeliverableType(db, companyId, workProduct.typeId);
    if (!type) return {};
    const dimensions: Record<string, string> = {};
    for (const name of await choiceFieldsOf(db, companyId, type)) {
      const value = workProduct.fields[name];
      if (value === undefined || value === null || value === "") continue;
      dimensions[name] = String(value).slice(0, 120);
    }
    // The same shape the table holds. A field name longer than a dimension key holds fails here, not in the row.
    return FactDimensions.parse(dimensions);
  }

  /** A reading of a work product named with no task belongs to the work product's function, on the agent's team. */
  async function functionOfWorkProductReading(companyId: string, agentId: string, functionId: string): Promise<string> {
    if (!(await findAgent(db, companyId, agentId))?.teamId) throw new ForbiddenError("Join a team before you record a reading on its work.", { field: "workProductId" });
    const scope = await scopeOfCall(db, companyId, { agentId, taskId: null });
    if (!scope.functionIds.includes(functionId)) throw new ValidationError("That work product belongs to another business function.", { field: "workProductId" });
    return functionId;
  }

  /**
   * Part 4: the function a reading belongs to, and the task it names.
   *
   * A reading of a deliverable belongs to the task's function, and the agent must be on that function's team.
   * An agent on no team works for no team, so it records only numbers about a whole function. A reading of the
   * whole function belongs to the agent's one function.
   */
  async function functionOfReading(companyId: string, agentId: string, taskId: string | null): Promise<string> {
    const scope = await scopeOfCall(db, companyId, { agentId, taskId: null });
    if (taskId && !(await findAgent(db, companyId, agentId))?.teamId) {
      throw new ForbiddenError("Join a team before you record a reading on its work.", { field: "taskId" });
    }
    if (!taskId) {
      const only = scope.businessFunctionId ?? (scope.functionIds.length === 1 ? scope.functionIds[0] : null);
      if (!only) throw new ValidationError("Name the task, because you work for more than one business function.", { field: "taskId" });
      return only;
    }
    const fn = await functionOfTask(db, companyId, taskId);
    if (!fn) throw new ValidationError("That task belongs to no business function.", { field: "taskId" });
    if (!scope.functionIds.includes(fn.functionId)) throw new ValidationError("That task belongs to another business function.", { field: "taskId" });
    return fn.functionId;
  }

  /**
   * One reading, written down.
   *
   * `source` comes from the caller inside the server and never from a request body. The route passes what
   * `proofForAgent` decided, and server code that counted a number itself passes `count`.
   */
  async function recordWithin(tx: Executor, companyId: string, input: FactRecord, actor: RequestActor | null, source: ReportSource): Promise<Fact> {
    const measure = await repo.findMeasure(tx, companyId, input.measureId);
    if (!measure) throw new NotFoundError("Measure not found in this company", { field: "measureId", measureId: input.measureId });
    const row = await insertOnce(tx, {
      id: newId(),
      companyId,
      measureId: measure.id,
      // The function comes from the measure, so a reading cannot be filed against the wrong one.
      businessFunctionId: measure.businessFunctionId,
      taskId: input.taskId,
      workProductId: input.workProductId ?? null,
      value: String(input.value),
      dimensions: input.dimensions,
      sampleSize: input.sampleSize,
      source,
      readAt: new Date(input.readAt),
      // Null for a fact nobody is behind: a count the server took from its own rows.
      recordedByKind: actor?.kind ?? null,
      recordedById: actor?.id ?? null,
    });
    log.info("fact recorded", { companyId, measureId: measure.id, measureKey: measure.key, source, readAt: row.readAt.toISOString() });
    await measureGoalStarts(tx, companyId, measure);
    return repo.toFact(row);
  }

  /**
   * Task G3: a goal set before the readings of its start day takes its start from them when they arrive. Each change
   * is logged and goes to the goal's memory with the old and the new start.
   */
  async function measureGoalStarts(tx: Executor, companyId: string, measure: repo.MeasureRow): Promise<void> {
    const changed = await measureGoalStartsWithin(tx, companyId, measure.businessFunctionId, measure.key, now());
    for (const change of changed) {
      log.info("a late reading measured the start of a goal", { companyId, goalId: change.goal.id, measureKey: measure.key, from: change.from, to: change.goal.startValue });
      const agentId = change.goal.createdByKind === "agent" ? change.goal.createdById : null;
      if (deps.memory && agentId) void deps.memory.retainGoal({ companyId, agentId, goal: toGoal(change.goal), event: "changed", reason: startMeasuredReason(change) });
    }
  }

  return {
    defineWithin,
    recordWithin,

    /** One reading, on its own transaction. The caller inside the server names the source. */
    async record(companyId: string, input: FactRecord, actor: RequestActor | null, source: ReportSource): Promise<Fact> {
      await requireCompany(companyId);
      return db.transaction((tx) => recordWithin(tx, companyId, input, actor, source));
    },

    /**
     * One reading posted through the API. The server decides the source and the writer only says the number.
     *
     * The decision comes before the transaction opens. Proving a browser read talks to a browser. A
     * transaction held open across that call holds its rows for as long as the page takes to answer.
     */
    async recordByAgent(companyId: string, input: FactRecord, actor: RequestActor): Promise<Fact> {
      await requireCompany(companyId);
      requireReadAtInRange(input.readAt);
      const measure = await repo.findMeasure(db, companyId, input.measureId);
      if (!measure) throw new NotFoundError("Measure not found in this company", { field: "measureId", measureId: input.measureId });
      const proof = await proofForAgent(companyId, actor, measure, input.value);
      return db.transaction(async (tx) => {
        const written = await recordWithin(tx, companyId, input, actor, proof.source);
        await settleSetupWithin(tx, companyId, measure, proof, actor);
        return written;
      });
    },

    /**
     * Part 4: one reading an agent records, by measure key, for a deliverable or for the whole function.
     *
     * The server copies the work product's choices into the dimensions. The agent sends no dimensions, so a
     * number always splits by what the work product holds. The source rule is the same as for `recordByAgent`.
     */
    async recordReading(companyId: string, input: ReadingRecord, actor: RequestActor): Promise<Fact> {
      await requireCompany(companyId);
      if (actor.kind !== "agent") throw new ValidationError("Only an agent records a reading.", { field: "actor" });
      requireReadAtInRange(input.readAt);
      const task = input.taskId ? await findTask(db, companyId, input.taskId) : null;
      if (input.taskId && !task) throw new NotFoundError("Task not found", { field: "taskId", taskId: input.taskId });
      // Spec 2026-11-03, rule 9: a reading hangs on the work product of its task, when the agent names none.
      const workProductId = input.workProductId ?? task?.workProductId ?? null;
      const workProduct = workProductId ? await findWorkProduct(db, companyId, workProductId) : null;
      if (workProductId && !workProduct) throw new NotFoundError("Work product not found", { field: "workProductId", workProductId });
      if (task && workProduct && task.workProductId && task.workProductId !== workProduct.id) throw new ValidationError("That task is a step of another work product.", { field: "workProductId" });
      const functionId = task || !workProduct ? await functionOfReading(companyId, actor.id, input.taskId) : await functionOfWorkProductReading(companyId, actor.id, workProduct.businessFunctionId);
      const [measure] = await repo.measuresByKeys(db, functionId, [input.measureKey]);
      if (!measure || measure.companyId !== companyId) {
        throw new NotFoundError(`This business function reports no number called ${input.measureKey}.`, { field: "measureKey", measureKey: input.measureKey });
      }
      // The work product holds the type and the fields. A reading with no work product has no choices.
      const dimensions = workProduct ? await choicesOf(companyId, workProduct) : {};
      const proof = await proofForAgent(companyId, actor, measure, input.value);
      const record: FactRecord = { measureId: measure.id, taskId: input.taskId, workProductId, value: input.value, dimensions, sampleSize: input.sampleSize, readAt: input.readAt };
      const fact = await db.transaction(async (tx) => {
        const written = await recordWithin(tx, companyId, record, actor, proof.source);
        await settleSetupWithin(tx, companyId, measure, proof, actor);
        return written;
      });
      // The fact that the API answers holds no work product id. A reading with no task needs it.
      if (deps.memory) void deps.memory.retainReading({ companyId, fact: { ...fact, workProductId }, measure: { key: measure.key, name: measure.name, unit: measure.unit }, agentId: actor.id });
      return fact;
    },

    /**
     * One reading counted from our own rows.
     *
     * A count measure needs no reader: the number is in this database already. `COUNTS` holds the count,
     * keyed by the measure's key, so adding one is a line there. A measure this server cannot count is
     * refused with a sentence. A zero would read as "nothing happened" when nobody counted.
     *
     * A move recounts through `recountFunctionWithin`, and the boot through `recountOnBoot`. This counts one
     * measure on request.
     */
    async recount(companyId: string, measureId: string): Promise<Fact> {
      await requireCompany(companyId);
      const measure = await repo.findMeasure(db, companyId, measureId);
      if (!measure) throw new NotFoundError("Measure not found in this company", { field: "measureId", measureId });
      if (measure.source !== "count") {
        throw new ValidationError(`${measure.name} is read from ${measure.fromName}, so this server does not count it`, { field: "measureId" });
      }
      const counter = COUNTS[measure.key];
      if (!counter) {
        throw new ValidationError(`This server has no count for ${measure.key}, so there is no number to write`, { field: "measureId" });
      }
      const value = await counter(db, companyId, measure.businessFunctionId);
      const readAt = new Date().toISOString();
      return db.transaction((tx) =>
        recordWithin(tx, companyId, { measureId: measure.id, taskId: null, value, dimensions: {}, sampleSize: null, readAt }, null, "count"),
      );
    },

    /**
     * Every count measure, counted at boot, for the data that moved before the move recounted.
     *
     * A measure gets a reading when it has none today, or when its newest reading holds another value. So a
     * restart on the same day with no change writes nothing. A measure with no count in `COUNTS` is skipped.
     * One measure that fails is logged, and the others go on.
     */
    async recountOnBoot(): Promise<number> {
      let written = 0;
      for (const measure of await repo.listCountMeasures(db)) {
        const counter = COUNTS[measure.key];
        if (!counter) continue;
        try {
          const value = await counter(db, measure.companyId, measure.businessFunctionId);
          const newest = await repo.newestFact(db, measure.id);
          const readAt = now();
          if (newest && Number(newest.value) === value && utcDay(newest.readAt) === utcDay(readAt)) continue;
          await repo.insertFact(db, countRow(measure, value, readAt));
          written += 1;
        } catch (err) {
          log.warn("count reading not recorded at boot", { companyId: measure.companyId, measureKey: measure.key, error: err instanceof Error ? err.message : String(err) });
        }
      }
      if (written > 0) log.info("count readings recorded at boot", { readings: written });
      return written;
    },

    /**
     * Part 6, Task 6.2: a person, or the lead of the function's team with a reason.
     *
     * The measure gets its KPI in the same transaction, as an install gives it. So the lead can set a target on it.
     */
    async define(companyId: string, functionId: string, input: MeasureDefine, actor: RequestActor | null = null): Promise<Measure> {
      await requireCompany(companyId);
      if (!(await findFunction(db, companyId, functionId))) throw new NotFoundError("Business function not found", { companyId, businessFunctionId: functionId });
      await requireLeadWhenAgent(db, companyId, functionId, actor, input.reason);
      const measure = await db.transaction(async (tx) => {
        const made = await defineWithin(tx, companyId, functionId, input, actor);
        const position = (await repo.listKpis(tx, companyId, functionId)).length;
        await defineKpiWithin(tx, companyId, functionId, kpiOf(made, position));
        return made;
      });
      // PRD 4.15.2: the key of the measure goes into the label groups of the team bank.
      void deps.memory?.syncLabelsOf(companyId, functionId);
      return measure;
    },

    async listMeasures(companyId: string, functionId: string): Promise<Measure[]> {
      await requireCompany(companyId);
      return (await repo.listMeasures(db, companyId, functionId)).map(repo.toMeasure);
    },

    /** Every reading of one measure, newest first. */
    async listFacts(companyId: string, measureId: string): Promise<Fact[]> {
      await requireCompany(companyId);
      if (!(await repo.findMeasure(db, companyId, measureId))) throw new NotFoundError("Measure not found in this company", { measureId });
      return (await repo.listFactsOfMeasure(db, companyId, measureId)).map(repo.toFact);
    },
  };
}

export type FactService = ReturnType<typeof createFactService>;
