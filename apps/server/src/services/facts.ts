import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { Fact, FactDimensions, FactRecord, Measure, MeasureDefine, ReadingRecord, ReportSource } from "@hindsight-os/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import type { RequestActor } from "../auth/current-actor";
import { findCompanyById } from "../repos/companies";
import * as repo from "../repos/facts";
import { findDeliverableType } from "../repos/business-functions";
import { functionOfTask, scopeOfCall } from "../repos/function-of-task";
import { findTask } from "../repos/tasks";
import { choiceFieldsOf } from "./deliverable-fields";

export interface FactServiceDeps {
  db: Database;
  log: Logger;
  /**
   * P3.3: what proves a reading happened in the browser.
   *
   * The fact store asks whether this agent holds a live browser on the page the measure names. Absent, every
   * agent-written fact records `agent`, which is what the server does when it cannot prove anything better.
   */
  browsers?: { readsOrigin(companyId: string, agentId: string, origin: string): Promise<boolean> };
}

/** The counts this server can take from its own rows, by measure key. `repos/facts.ts` holds the lists. */
const COUNTS = repo.COUNTS;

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
 * whatever its body says, unless its browser is open on the page the measure names: then the fact says
 * `browser`. `recount` counts our own rows and writes `count`.
 */
export function createFactService(deps: FactServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  /** One measure, from one REPORTS line. The key names it inside its function and may be used once. */
  async function defineWithin(tx: Executor, companyId: string, functionId: string, input: MeasureDefine): Promise<Measure> {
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
   * `agent`, unless the server can prove better. A measure that declares `browser` names the page it is read
   * on. The browser service then says whether this agent holds a live browser on that page now. It answers
   * from the session rows and from the browser, never from the request.
   *
   * Three answers record `agent`: a measure that declares another source, a writer that is not an agent, and
   * a browser that is somewhere else. `report_key_result` took `source: "platform"` from its caller and
   * checked nothing. This is the check.
   */
  async function sourceForAgent(companyId: string, actor: RequestActor, measure: repo.MeasureRow): Promise<ReportSource> {
    if (measure.source !== "browser" || !measure.origin) return "agent";
    if (actor.kind !== "agent") return "agent";
    if (!deps.browsers) return "agent";
    return (await deps.browsers.readsOrigin(companyId, actor.id, measure.origin)) ? "browser" : "agent";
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
   * Part 4: the choices of a deliverable task, as dimensions.
   *
   * Each choice field the type declares, with the value the task holds. An empty value is left out. A value
   * longer than a dimension holds is cut to fit.
   */
  async function choicesOf(companyId: string, task: { deliverableTypeId: string | null; fields: Record<string, unknown> }): Promise<FactDimensions> {
    if (!task.deliverableTypeId) return {};
    const type = await findDeliverableType(db, companyId, task.deliverableTypeId);
    if (!type) return {};
    const dimensions: FactDimensions = {};
    for (const name of await choiceFieldsOf(db, companyId, type)) {
      const value = task.fields[name];
      if (value === undefined || value === null || value === "") continue;
      dimensions[name] = String(value).slice(0, 120);
    }
    return dimensions;
  }

  /**
   * Part 4: the function a reading belongs to, and the task it names.
   *
   * A reading of a deliverable belongs to the task's function, and the agent must work for that function. A
   * reading of the whole function belongs to the agent's one function.
   */
  async function functionOfReading(companyId: string, agentId: string, taskId: string | null): Promise<string> {
    const scope = await scopeOfCall(db, companyId, { agentId, taskId: null });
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
   * `sourceForAgent` decided, and server code that counted a number itself passes `count`.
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
    return repo.toFact(row);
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
      const measure = await repo.findMeasure(db, companyId, input.measureId);
      if (!measure) throw new NotFoundError("Measure not found in this company", { field: "measureId", measureId: input.measureId });
      const source = await sourceForAgent(companyId, actor, measure);
      return db.transaction((tx) => recordWithin(tx, companyId, input, actor, source));
    },

    /**
     * Part 4: one reading an agent records, by measure key, for a deliverable or for the whole function.
     *
     * The server copies the deliverable's choices into the dimensions. The agent sends no dimensions, so a
     * number always splits by what the task holds. The source rule is the same as for `recordByAgent`.
     */
    async recordReading(companyId: string, input: ReadingRecord, actor: RequestActor): Promise<Fact> {
      await requireCompany(companyId);
      if (actor.kind !== "agent") throw new ValidationError("Only an agent records a reading.", { field: "actor" });
      const task = input.taskId ? await findTask(db, companyId, input.taskId) : null;
      if (input.taskId && !task) throw new NotFoundError("Task not found", { field: "taskId", taskId: input.taskId });
      const functionId = await functionOfReading(companyId, actor.id, input.taskId);
      const [measure] = await repo.measuresByKeys(db, functionId, [input.measureKey]);
      if (!measure || measure.companyId !== companyId) {
        throw new NotFoundError(`This business function reports no number called ${input.measureKey}.`, { field: "measureKey", measureKey: input.measureKey });
      }
      const dimensions = task ? await choicesOf(companyId, task) : {};
      const source = await sourceForAgent(companyId, actor, measure);
      const record: FactRecord = { measureId: measure.id, taskId: input.taskId, value: input.value, dimensions, sampleSize: input.sampleSize, readAt: input.readAt };
      return db.transaction((tx) => recordWithin(tx, companyId, record, actor, source));
    },

    /**
     * One reading counted from our own rows.
     *
     * A count measure needs no reader: the number is in this database already. `COUNTS` holds the count,
     * keyed by the measure's key, so adding one is a line there. A measure this server cannot count is
     * refused with a sentence. A zero would read as "nothing happened" when nobody counted.
     *
     * Nothing in P3 calls this for YouTube. Its three numbers are read on a page.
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

    async define(companyId: string, functionId: string, input: MeasureDefine): Promise<Measure> {
      await requireCompany(companyId);
      return db.transaction((tx) => defineWithin(tx, companyId, functionId, input));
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
