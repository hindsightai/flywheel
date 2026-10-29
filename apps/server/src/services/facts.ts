import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { Fact, FactRecord, Measure, MeasureDefine, ReportSource } from "@hindsight-os/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError } from "../errors";
import type { Logger } from "../log";
import type { RequestActor } from "../auth/current-actor";
import { findCompanyById } from "../repos/companies";
import * as repo from "../repos/facts";

export interface FactServiceDeps {
  db: Database;
  log: Logger;
}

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
 * comes from who wrote it. An agent writing through the API gets `agent` whatever its body says. Server code
 * that counted the number itself passes `count`, and a reading taken in the browser passes `browser`.
 */
export function createFactService(deps: FactServiceDeps) {
  const { db, log } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  /** One measure, from one REPORTS line. The key names it inside its function and may be used once. */
  async function defineWithin(tx: Executor, companyId: string, functionId: string, input: MeasureDefine): Promise<Measure> {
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
   * One reading, written down.
   *
   * `source` comes from the caller inside the server and never from a request body. The route passes `agent`,
   * because an agent is the only writer the API has.
   */
  async function recordWithin(tx: Executor, companyId: string, input: FactRecord, actor: RequestActor, source: ReportSource): Promise<Fact> {
    const measure = await repo.findMeasure(tx, companyId, input.measureId);
    if (!measure) throw new NotFoundError("Measure not found in this company", { field: "measureId", measureId: input.measureId });
    const row = await repo.insertFact(tx, {
      id: newId(),
      companyId,
      measureId: measure.id,
      // The function comes from the measure, so a reading cannot be filed against the wrong one.
      businessFunctionId: measure.businessFunctionId,
      caseId: input.caseId,
      value: String(input.value),
      dimensions: input.dimensions,
      sampleSize: input.sampleSize,
      source,
      readAt: new Date(input.readAt),
      recordedByKind: actor.kind,
      recordedById: actor.id,
    });
    log.info("fact recorded", { companyId, measureId: measure.id, measureKey: measure.key, source, readAt: row.readAt.toISOString() });
    return repo.toFact(row);
  }

  return {
    defineWithin,
    recordWithin,

    /** One reading, on its own transaction. */
    async record(companyId: string, input: FactRecord, actor: RequestActor, source: ReportSource): Promise<Fact> {
      await requireCompany(companyId);
      return db.transaction((tx) => recordWithin(tx, companyId, input, actor, source));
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
