import { authorizeMutation } from "../auth/run-authority";
import { refreshWorkMemoryWithin } from "./work-product-memory";
import { ingestSourceReportWithin, type MetricSourceFor } from "./catalog-source-reader";
import { and, eq } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import { deliverableTypes, facts, kpis, measures, resultCheckMeasures, newId, type Database, type Executor } from "@hindsightai/db";
import { isConnectorMetricSource, type ConnectorMetricDeclaration, connectorIdentity, FactDimensions, READING_MAX_AGE_DAYS, READING_MAX_AHEAD_MS, type Fact, type FactRecord, type Measure, type MeasureDefine, type ReadingRecord, type ResultCheckReport, type ReportSource } from "@hindsightai/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import type { RequestActor } from "../auth/current-actor";
import { findAgent } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import * as repo from "../repos/facts";
import { findDeliverableType, findFunction } from "../repos/business-functions";
import { functionIdOfTask, functionOfTask, scopeOfCall } from "../repos/function-of-task";
import { findTask } from "../repos/tasks";
import { readingEvidenceSince } from "../repos/tool-invocations";
import { findWorkProduct } from "../repos/work-products";
import { choiceFieldsOf } from "./deliverable-fields";
import { dayIn } from "./business-functions";
import { checkpointSample } from "./metric-checkpoint";
import { provingNames } from "./reading-evidence";
import { measureGoalStartsWithin } from "./goals";
import { defineKpiWithin, kpiOf } from "./kpis";
import { requireLeadWhenAgent } from "./team-lead";
import type { ConnectTasksService } from "./connect-tasks";

export interface FactServiceDeps {
  metricSourceFor?: MetricSourceFor | undefined;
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
  /** A reading through a signed-in browser or a connector closes the setup task that asked to connect that tool. */
  connectTasks?: Pick<ConnectTasksService, "readThroughWithin"> | undefined;
}

/** How long after a tool call its numbers prove a reading. A reading is recorded in the run that read it. */
const CONNECTOR_READ_WINDOW_MS = 60 * 60 * 1000;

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
 * move goes on. A measure without a count binding gets no reading, because a count nobody wrote is not a zero.
 */
export async function recountFunctionWithin(executor: Executor, log: Logger, companyId: string, functionId: string): Promise<number> {
  try {
    const written = await executor.transaction(async (inner) => {
      let n = 0;
      const readAt = new Date();
      for (const measure of await repo.listMeasures(inner, companyId, functionId)) {
        const counter = measure.source === "count" ? repo.counterFor(measure.sourceBinding) : undefined;
        if (!counter) continue;
        const value = await counter(inner, companyId, functionId);
        if (value === null) continue;
        await repo.insertFact(inner, countRow(measure, value, readAt));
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
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  /** One measure, from one REPORTS line. The key names it inside its function and may be used once. */
  async function defineWithin(tx: Executor, companyId: string, functionId: string, input: MeasureDefine, actor: RequestActor | null = null): Promise<Measure> {
    // The page is what makes `browser` provable, so a measure that declares `browser` names one. The table
    // carries the same check, and `MeasureDefine` refuses it too: the invariant holds at all three.
    if (input.source === "browser" && !input.origin) {
      throw new ValidationError("A number read in the browser names the page it is read on", { field: "origin" });
    }
    const binding = input.sourceBinding;
    if (binding && isConnectorMetricSource(binding)) {
      if (input.source !== "connector" || input.unit !== "money_cents" || input.meaning?.subject !== "function"
        || input.meaning.reading !== (binding.capability === "reconciled_balance" ? "dated_balance" : "event")) {
        throw new ValidationError("This connector source requires a monetary measure with a matching reporting grain.", { field: "sourceBinding" });
      }
    } else if (binding) {
      const requiredUnit = binding.capability === "approved_without_change" ? "percent" : "count";
      if (input.source !== "count" || input.unit !== requiredUnit) {
        throw new ValidationError(`This operation requires an internal count with the unit ${requiredUnit}.`, { field: "sourceBinding" });
      }
      if (binding.typeKey) {
        const [selected] = await tx.select({ id: deliverableTypes.id }).from(deliverableTypes).where(and(
          eq(deliverableTypes.companyId, companyId), eq(deliverableTypes.businessFunctionId, functionId), eq(deliverableTypes.key, binding.typeKey),
        )).limit(1);
        if (!selected) throw new ValidationError("Choose a work type declared by this function.", { field: "typeKey" });
      }
    }
    const prior = input.predecessorMeasureId ? await repo.findMeasure(tx, companyId, input.predecessorMeasureId) : null;
    if (input.predecessorMeasureId && prior?.businessFunctionId !== functionId) throw new ValidationError("The previous series must belong to this function.");
    try {
      const row = await repo.insertMeasure(tx, {
        id: newId(),
        companyId,
        businessFunctionId: functionId,
        key: input.key,
        better: input.better ?? prior?.better ?? "higher",
        name: input.name,
        unit: input.unit,
        source: input.source,
        fromName: input.from,
        meaning: binding && input.source === "connector" && input.meaning
          ? { ...input.meaning, sourceStatus: "unconfigured" }
          : input.meaning ?? null,
        sourceBinding: binding ?? null,
        predecessorMeasureId: prior?.id ?? null,
        definitionVersion: prior ? prior.definitionVersion + 1 : 1,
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
    if (measure.unit === "money_cents" && measure.meaning) {
      throw new ValidationError("This monetary measure requires a confirmed source record with its currency and identity.", { field: "source" });
    }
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
        deps.connectTasks!.readThroughWithin(savepoint, companyId, measure.businessFunctionId, { origin: through === "browser" ? measure.origin : null, identities: proof.identities }, through, actor),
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
    if (!measure) throw new NotFoundError("Measure not found in this organization", { field: "measureId", measureId: input.measureId });
    if (measure.unit === "money_cents" && measure.sourceBinding && (actor || source !== "connector")) {
      throw new ValidationError("Collect this measure from its authenticated account.", { field: "measureId" });
    }
    if (measure.unit === "yes_no" && input.value !== 0 && input.value !== 1) throw new ValidationError(`${measure.name} is a yes/no number. Give the value 1 for yes or 0 for no.`, { field: "value", measureKey: measure.key });
    let terminalWork = false;
    if (input.workProductId) {
      const product = await findWorkProduct(tx, companyId, input.workProductId, { lock: true });
      terminalWork = !!(product?.sentOutAt || product?.closedAt);
      if (product?.businessFunctionId !== measure.businessFunctionId) throw new ValidationError("That work product belongs to another business function.", { field: "workProductId" });
    }
    if (input.taskId) {
      const task = await findTask(tx, companyId, input.taskId);
      if (!task) throw new NotFoundError("Task not found.", { field: "taskId" });
      const taskFunction = await functionIdOfTask(tx, companyId, task.id);
      const subject = task.workProductId ?? task.resultOfWorkProductId;
      if ((taskFunction && taskFunction !== measure.businessFunctionId) || (!taskFunction && (subject || input.workProductId))) {
        throw new ValidationError("That task belongs to another business function.", { field: "taskId" });
      }
      if (subject && input.workProductId && subject !== input.workProductId) throw new ValidationError("That task is a step of another work product.", { field: "workProductId" });
    }
    if (input.effectiveDate && measure.meaning && input.effectiveDate > dayIn(measure.timezone, new Date(input.readAt))) {
      throw new ValidationError("The reporting date is after the observation in the source timezone.", { field: "effectiveDate" });
    }
    if (measure.meaning?.subject === "function" && input.workProductId) throw new ValidationError("A function reading has no work product.", { field: "workProductId" });
    if (measure.meaning?.subject === "work_product" && !input.workProductId) throw new ValidationError("This reading names its work product.", { field: "workProductId" });
    if (measure.meaning && ["event", "period_total", "dated_balance"].includes(measure.meaning.reading) && (!input.observationKey || !input.effectiveDate)) {
      throw new ValidationError("Name the source observation and its effective reporting date.", { field: "observationKey" });
    }
    if (measure.meaning && measure.unit === "money_cents" && !input.currency) throw new ValidationError("A monetary reading requires its source currency.", { field: "currency" });
    const revision = input.revision ?? 1;
    if (revision > 1 && !input.observationKey) throw new ValidationError("A correction names the original source observation.", { field: "observationKey" });
    if (input.observationKey) {
      const wholePeriod = source === "agent" && measure.meaning?.subject === "function"
        && measure.meaning.reading === "period_total" && !input.sourceSubjectId && !Object.keys(input.dimensions).length;
      // Serialize across keys, including corrections that move a reading to another date.
      if (wholePeriod) await repo.lockObservation(tx, companyId, measure.id, "");
      await repo.lockObservation(tx, companyId, measure.id, input.observationKey);
      const existing = await repo.observationRevision(tx, companyId, measure.id, input.observationKey, revision);
      if (existing) {
        if (Number(existing.value) !== input.value || existing.workProductId !== (input.workProductId ?? null)
          || existing.sourceSubjectId !== (input.sourceSubjectId ?? null) || existing.effectiveDate !== (input.effectiveDate ?? null)
          || existing.currency !== (input.currency ?? null) || existing.sampleSize !== input.sampleSize
          || (!input.effectiveDate && existing.readAt.getTime() !== Date.parse(input.readAt))
          || !isDeepStrictEqual(existing.dimensions, input.dimensions)) {
          throw new ConflictError("That revision already contains a different reading. Send a new revision for a correction.", { field: "revision" });
        }
        return repo.toFact(existing);
      }
      if (wholePeriod && input.effectiveDate) {
        const total = await repo.currentAgentTotal(tx, companyId, measure.id, input.effectiveDate, input.currency ?? null);
        if (total && total.key !== input.observationKey) {
          throw new ConflictError(
            `A total already exists for ${input.effectiveDate}. To correct it use observationKey ${JSON.stringify(total.key)} and revision ${total.revision + 1}. For a separate source, specify its sourceSubjectId.`,
            { field: "observationKey" },
          );
        }
      }
      if (revision > 1) {
        const prior = await repo.observationRevision(tx, companyId, measure.id, input.observationKey, revision - 1);
        if (!prior || prior.workProductId !== (input.workProductId ?? null) || prior.sourceSubjectId !== (input.sourceSubjectId ?? null)) {
          throw new ConflictError("A correction must follow the previous revision of the same subject.", { field: "revision" });
        }
      }
    }
    const row = await insertOnce(tx, {
      id: newId(),
      companyId,
      measureId: measure.id,
      // The function comes from the measure, so a reading cannot be filed against the wrong one.
      businessFunctionId: measure.businessFunctionId,
      observationKey: input.observationKey ?? null,
      revision,
      effectiveDate: input.effectiveDate ?? null,
      currency: input.currency ?? null,
      sourceSubjectId: input.sourceSubjectId ?? null,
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
    if (terminalWork && input.workProductId) await refreshWorkMemoryWithin(tx, input.workProductId);
    log.info("fact recorded", { companyId, measureId: measure.id, measureKey: measure.key, source, readAt: row.readAt.toISOString() });
    await measureGoalStarts(tx, companyId, measure);
    return repo.toFact(row);
  }

  /**
   * Task G3: a goal set before the readings of its start day takes its start from them when they arrive. Each change
   * is logged.
   */
  async function measureGoalStarts(tx: Executor, companyId: string, measure: repo.MeasureRow): Promise<void> {
    const changed = await measureGoalStartsWithin(tx, companyId, measure.businessFunctionId, measure.key, now());
    for (const change of changed) {
      log.info("a late reading measured the start of a goal", { companyId, goalId: change.goal.id, measureKey: measure.key, from: change.from, to: change.goal.startValue });
    }
  }

  return {
    defineWithin,
    recordWithin,
    async collectMetric(companyId: string, agentId: string, measureId: string) {
      const measure = await repo.findMeasure(db, companyId, measureId);
      if (!measure) throw new NotFoundError("Measure not found.");
      if (!(await scopeOfCall(db, companyId, { agentId, taskId: null })).functionIds.includes(measure.businessFunctionId)) {
        throw new ForbiddenError("That measure belongs to another business function.");
      }
      const meaning = measure.meaning;
      if (!meaning || measure.source !== "connector" || measure.unit !== "money_cents") throw new ValidationError("This measure has no monetary source reader.");
      const scope = and(eq(measures.companyId, companyId), eq(measures.businessFunctionId, measure.businessFunctionId), eq(measures.id, measure.id));
      const source = measure.sourceBinding;
      if (!source || !isConnectorMetricSource(source)) {
        throw new ValidationError("No source capability is configured for this measure.");
      }
      const binding = await deps.metricSourceFor?.(companyId, measure.businessFunctionId, measure.id, source);
      if (!binding?.accountId.trim() || (source.accountId && source.accountId !== binding.accountId)
        || (source.capability === "qualified_opportunity" && !(source.qualificationCriterion ?? binding.qualificationCriterion)?.trim())
        || (source.capability === "reconciled_balance" && !Object.keys(source.balanceLedgerForCurrency ?? binding.balanceLedgerForCurrency ?? {}).length)) {
        if (!meaning.sourceStatus) await db.transaction(async tx => {
          await authorizeMutation(tx, { kind: "agent", id: agentId }, { companyId, standing: true });
          const [current] = await tx.select().from(measures).where(scope).for("update");
          if (current && isDeepStrictEqual(current.sourceBinding, source) && !current.meaning?.sourceStatus)
            await tx.update(measures).set({ meaning: { ...meaning, sourceStatus: "unconfigured" } }).where(scope);
        });
        throw new ValidationError(meaning.missingReason ?? "No authoritative reader is configured for this source and account.");
      }
      const reports = await binding.read();
      return db.transaction(async tx => {
        await authorizeMutation(tx, { kind: "agent", id: agentId }, { companyId, standing: true });
        const [locked] = await tx.select().from(measures).where(scope).for("update");
        const effective: ConnectorMetricDeclaration = {
          ...source, accountId: binding.accountId,
          ...(source.capability === "qualified_opportunity" && { qualificationCriterion: source.qualificationCriterion ?? binding.qualificationCriterion! }),
          ...(source.capability === "reconciled_balance" && { balanceLedgerForCurrency: source.balanceLedgerForCurrency ?? binding.balanceLedgerForCurrency! }),
        };
        if (!locked || (!isDeepStrictEqual(locked.sourceBinding, source) && !isDeepStrictEqual(locked.sourceBinding, effective))) {
          throw new ConflictError("The measure source changed. Read it again.");
        }
        const items: Fact[] = [];
        for (const report of reports) items.push(await ingestSourceReportWithin(tx, companyId, measure.id, effective, binding, report, recordWithin));
        await tx.update(measures).set({ sourceBinding: effective, meaning: { ...meaning, sourceStatus: undefined } }).where(scope);
        return { items };
      });
    },

    async reportCheck(companyId: string, agentId: string, report: ResultCheckReport): Promise<ResultCheckReport> {
      return db.transaction(async (tx) => {
        await authorizeMutation(tx, { kind: "agent", id: agentId }, { companyId, standing: true });
        const task = await findTask(tx, companyId, report.taskId);
        if (!task?.businessFunctionId || !task.resultOfWorkProductId) throw new NotFoundError("Result check not found.");
        if (task.assigneeKind !== "agent" || task.assigneeId !== agentId || !(await scopeOfCall(tx, companyId, { agentId, taskId: null })).functionIds.includes(task.businessFunctionId)) {
          throw new ForbiddenError("Only the assigned reader can report this result check.");
        }
        const [expected] = await tx.select({ row: resultCheckMeasures }).from(resultCheckMeasures)
          .innerJoin(measures, eq(measures.id, resultCheckMeasures.measureId))
          .where(and(eq(resultCheckMeasures.companyId, companyId), eq(resultCheckMeasures.businessFunctionId, task.businessFunctionId),
            eq(measures.businessFunctionId, task.businessFunctionId), eq(measures.companyId, companyId),
            eq(resultCheckMeasures.taskId, task.id), eq(measures.key, report.measureKey))).for("update");
        if (!expected) throw new ValidationError("That measure was not requested by this result check.", { field: "measureKey" });
        if (report.factId) {
          const [fact] = await tx.select().from(facts).where(and(eq(facts.id, report.factId), eq(facts.companyId, companyId),
            eq(facts.businessFunctionId, task.businessFunctionId), eq(facts.measureId, expected.row.measureId), eq(facts.workProductId, task.resultOfWorkProductId)));
          const policies = task.resultOffsetHours === null ? [] : await tx.select({ calculation: kpis.calculation }).from(kpis)
            .where(and(eq(kpis.companyId, companyId), eq(kpis.businessFunctionId, task.businessFunctionId), eq(kpis.measureId, expected.row.measureId)));
          const checkpoints = policies.flatMap(({ calculation }) =>
            calculation?.kind === "checkpoint_median" && calculation.checkpointHours === task.resultOffsetHours ? [calculation] : []);
          const product = checkpoints.length ? await findWorkProduct(tx, companyId, task.resultOfWorkProductId) : null;
          const eligible = fact && (checkpoints.length
            ? product?.sentOutAt && checkpoints.every(calc => checkpointSample(fact, product.sentOutAt!, calc))
            : fact.taskId === task.id && (!task.startsAt || fact.readAt >= task.startsAt));
          if (!eligible) throw new ValidationError("Give a reading eligible for this result check.", { field: "factId" });
        }
        if (expected.row.status === report.status && expected.row.reason === (report.reason ?? null) && expected.row.factId === (report.factId ?? null)) return report;
        if (expected.row.status === "recorded") throw new ConflictError("The check already has its recorded reading.");
        await tx.update(resultCheckMeasures).set({ status: report.status, reason: report.reason ?? null, factId: report.factId ?? null, updatedAt: now() })
          .where(and(eq(resultCheckMeasures.companyId, companyId), eq(resultCheckMeasures.taskId, task.id), eq(resultCheckMeasures.measureId, expected.row.measureId)));
        return report;
      });
    },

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
      if (!measure) throw new NotFoundError("Measure not found in this organization", { field: "measureId", measureId: input.measureId });
      if (actor.kind === "agent") {
        if (!(await scopeOfCall(db, companyId, { agentId: actor.id, taskId: null })).functionIds.includes(measure.businessFunctionId)) {
          throw new ForbiddenError("That measure belongs to another business function.", { field: "measureId" });
        }
        if (input.workProductId || input.taskId) {
          if (!(await findAgent(db, companyId, actor.id))?.teamId) throw new ForbiddenError("Join a team before you record a reading on its work.");
        }
      }
      const proof = await proofForAgent(companyId, actor, measure, input.value);
      return db.transaction(async (tx) => {
        await authorizeMutation(tx, actor, { companyId, standing: true });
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
      const workProductId = input.workProductId ?? task?.workProductId ?? task?.resultOfWorkProductId ?? null;
      const workProduct = workProductId ? await findWorkProduct(db, companyId, workProductId) : null;
      if (workProductId && !workProduct) throw new NotFoundError("Work product not found", { field: "workProductId", workProductId });
      if (task && workProduct && task.workProductId && task.workProductId !== workProduct.id) throw new ValidationError("That task is a step of another work product.", { field: "workProductId" });
      const functionId = task || !workProduct ? await functionOfReading(companyId, actor.id, input.taskId) : await functionOfWorkProductReading(companyId, actor.id, workProduct.businessFunctionId);
      const [measure] = await repo.measuresByKeys(db, functionId, [input.measureKey]);
      if (!measure || measure.companyId !== companyId) {
        throw new NotFoundError(`This business function reports no number called ${input.measureKey}.`, { field: "measureKey", measureKey: input.measureKey });
      }
      // The work product holds the type and the fields. A reading with no work product has no choices.
      const dimensions = { ...input.dimensions, ...(workProduct ? await choicesOf(companyId, workProduct) : {}) };
      const proof = await proofForAgent(companyId, actor, measure, input.value);
      const record: FactRecord = { ...input, measureId: measure.id, taskId: input.taskId, workProductId, value: input.value, dimensions, sampleSize: input.sampleSize, readAt: input.readAt };
      const fact = await db.transaction(async (tx) => {
        await authorizeMutation(tx, actor, { companyId, standing: true });
        const written = await recordWithin(tx, companyId, record, actor, proof.source);
        await settleSetupWithin(tx, companyId, measure, proof, actor);
        return written;
      });
      return fact;
    },

    /**
     * One reading counted from our own rows.
     *
     * An internal count uses the operation and work type declared by this measure. A measure this server cannot count is
     * refused with a sentence. A zero would read as "nothing happened" when nobody counted.
     *
     * A move recounts through `recountFunctionWithin`, and the boot through `recountOnBoot`. This counts one
     * measure on request.
     */
    async recount(companyId: string, measureId: string): Promise<Fact> {
      await requireCompany(companyId);
      const measure = await repo.findMeasure(db, companyId, measureId);
      if (!measure) throw new NotFoundError("Measure not found in this organization", { field: "measureId", measureId });
      if (measure.source !== "count") {
        throw new ValidationError(`${measure.name} is read from ${measure.fromName}, so this server does not count it`, { field: "measureId" });
      }
      const counter = repo.counterFor(measure.sourceBinding);
      if (!counter) {
        throw new ValidationError(`This server has no count for ${measure.key}, so there is no number to write`, { field: "measureId" });
      }
      const value = await counter(db, companyId, measure.businessFunctionId);
      if (value === null) throw new ValidationError("No completed sample is available yet.", { field: "measureId" });
      const readAt = new Date().toISOString();
      return db.transaction((tx) =>
        recordWithin(tx, companyId, { measureId: measure.id, taskId: null, value, dimensions: {}, sampleSize: null, readAt }, null, "count"),
      );
    },

    /**
     * Every count measure, counted at boot, for the data that moved before the move recounted.
     *
     * A measure gets a reading when it has none today, or when its newest reading holds another value. So a
     * restart on the same day with no change writes nothing. A measure without a count binding is skipped.
     * One measure that fails is logged, and the others go on.
     */
    async recountOnBoot(): Promise<number> {
      let written = 0;
      for (const measure of await repo.listCountMeasures(db)) {
        const counter = repo.counterFor(measure.sourceBinding);
        if (!counter) continue;
        try {
          const value = await counter(db, measure.companyId, measure.businessFunctionId);
          if (value === null) continue;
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
        await authorizeMutation(tx, actor, { companyId, standing: true });
        const made = await defineWithin(tx, companyId, functionId, input, actor);
        const position = (await repo.listKpis(tx, companyId, functionId)).length;
        await defineKpiWithin(tx, companyId, functionId, { ...kpiOf(made, position), calculation: input.calculation ?? (made.meaning ? { kind: "latest", timezone: made.timezone, unit: made.unit } : null), ...(input.windowDays && { windowDays: input.windowDays }) });
        return made;
      });
      return measure;
    },

    async configureSource(companyId: string, functionId: string, input: { measureId: string; sourceBinding: ConnectorMetricDeclaration; reason: string }, actor: RequestActor) {
      await requireLeadWhenAgent(db, companyId, functionId, actor, input.reason);
      return db.transaction(async tx => {
        await authorizeMutation(tx, actor, { companyId, standing: true });
        const scope = and(eq(measures.companyId, companyId), eq(measures.businessFunctionId, functionId), eq(measures.id, input.measureId));
        const [row] = await tx.select().from(measures).where(scope).for("update");
        if (!row) throw new NotFoundError("Measure not found in this function.");
        if (!row.meaning || row.unit !== "money_cents" || row.source !== "connector" ||
            row.meaning.subject !== "function" || row.meaning.reading !== (input.sourceBinding.capability === "reconciled_balance" ? "dated_balance" : "event")) {
          throw new ValidationError("This source does not match the measure's unit and reporting grain.");
        }
        if (isDeepStrictEqual(row.sourceBinding, input.sourceBinding)) return repo.toMeasure(row);
        if (await repo.newestFact(tx, row.id)) throw new ConflictError("This series already has readings. Declare its successor with predecessorMeasureId so the previous readings retain their meaning.");
        const [updated] = await tx.update(measures).set({ sourceBinding: input.sourceBinding, reason: input.reason, updatedAt: now(), meaning: { ...row.meaning, sourceStatus: "unconfigured" } }).where(scope).returning();
        return repo.toMeasure(updated!);
      });
    },

    async rename(companyId: string, functionId: string, input: { measureId: string; name: string; reason: string }, actor: RequestActor) {
      await requireLeadWhenAgent(db, companyId, functionId, actor, input.reason);
      return db.transaction(async tx => {
        await authorizeMutation(tx, actor, { companyId, standing: true });
        const [row] = await tx.update(measures).set({ name: input.name, updatedAt: now(), reason: input.reason })
          .where(and(eq(measures.companyId, companyId), eq(measures.businessFunctionId, functionId), eq(measures.id, input.measureId))).returning();
        if (!row) throw new NotFoundError("Measure not found in this function.");
        await tx.update(kpis).set({ name: input.name }).where(and(eq(kpis.measureId, row.id), eq(kpis.key, row.key)));
        return repo.toMeasure(row);
      });
    },

    async listMeasures(companyId: string, functionId: string, actor?: RequestActor): Promise<Measure[]> {
      if (actor?.kind === "agent" && !(await scopeOfCall(db, companyId, { agentId: actor.id, taskId: null })).functionIds.includes(functionId)) {
        throw new ForbiddenError("That function belongs to another team.");
      }
      await requireCompany(companyId);
      return (await repo.listMeasures(db, companyId, functionId)).map(repo.toMeasure);
    },

    /** Every reading of one measure, newest first. */
    async listFacts(companyId: string, measureId: string): Promise<Fact[]> {
      await requireCompany(companyId);
      if (!(await repo.findMeasure(db, companyId, measureId))) throw new NotFoundError("Measure not found in this organization", { measureId });
      return (await repo.listFactsOfMeasure(db, companyId, measureId)).map(repo.toFact);
    },
  };
}

export type FactService = ReturnType<typeof createFactService>;
