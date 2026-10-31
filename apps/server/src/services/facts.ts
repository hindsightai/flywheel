import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { Fact, FactRecord, Measure, MeasureDefine, ReportSource } from "@hindsight-os/shared";
import { isUniqueViolation } from "../db/errors";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import type { RequestActor } from "../auth/current-actor";
import { findCompanyById } from "../repos/companies";
import * as repo from "../repos/facts";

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

/**
 * Three counts over our own rows, and the measure keys each one serves.
 *
 * A solution names a number in its own words, and the measure key is the slug of that name. So one count
 * serves many keys: "Tickets resolved" and "Articles published" are both the resolved work items of one
 * function. The key lists are here rather than in the solutions, because the count is what this server can
 * really do and the name is what a reader of that function calls it.
 *
 * Adding a solution that counts one of these three is one line in one list.
 */
const RESOLVED_WORK_ITEMS = [
  "work-items-resolved",
  // P6.1: what one function finished, in that function's own words.
  "articles-published",
  "tests-decided",
  "posts-published",
  "issues-sent",
  "tickets-resolved",
  "pages-published",
  "applicants-screened",
  "new-hires-ready-on-day-one",
  "battlecards-published",
  "opportunities-screened",
];

const APPROVED_WITH_NO_CHANGE = [
  // Task 6.2: the share a person approved with no change asked, under the name each solution gives it.
  "leads-approved-with-no-change",
  "posts-approved-with-no-change",
  "issues-approved-with-no-change",
  "tickets-approved-with-no-change",
  "invoices-approved-with-no-change",
  "steps-approved-with-no-change",
  "battlecards-approved-with-no-change",
  // The old "no human touch" names. A function picked before the rename holds a measure under one of these
  // keys, so each key stays here and reads the new count. Remove them only when no measure carries them.
  "invoices-paid-with-no-human-touch",
  "leads-worked-with-no-human-touch",
  "posts-published-with-no-human-touch",
  "issues-sent-with-no-human-touch",
  "tickets-resolved-with-no-human-touch",
  "invoices-approved-with-no-human-touch",
  "steps-done-with-no-human-touch",
  "battlecards-published-with-no-human-touch",
];

const DAYS_TO_FINISH = [
  // P4.3 named the first. Every one is the median days from filing one work item to finishing it.
  "days-from-close-to-cash",
  "days-from-first-contact-to-a-meeting",
  "days-from-idea-to-published-post",
  "days-from-plan-to-sent",
  "days-to-resolve-a-ticket",
  "days-from-flag-to-published-page",
  "days-from-receipt-to-approval",
  "days-from-application-to-a-scheduled-interview",
  "days-from-accepted-offer-to-ready",
  "days-from-a-change-to-a-published-card",
  "days-from-found-to-decided",
];

type Counter = (db: Database, companyId: string, functionId: string) => Promise<number>;

/** Every key of one list, pointing at the one count that serves it. */
function countFor(keys: string[], counter: Counter): Record<string, Counter> {
  return Object.fromEntries(keys.map((key) => [key, counter]));
}

/**
 * The counts this server can take from its own rows, by measure key.
 *
 * `recount` writes a fact from one of these. A measure whose key is not here is refused with a sentence,
 * because a count nobody wrote is not a zero. The YouTube solution calls none of them: its three numbers are
 * read on a page.
 *
 * Four of the numbers the catalog declares have no count, and that is deliberate. `amount-outstanding`,
 * `amount-approved-this-month` and `amount-committed` are sums over a money field an agent copied, and nothing
 * checks that figure against a bank. `open-rate` is a figure a sending tool has to report, and no sending tool
 * in `connectors/catalogue.json` carries a method. Question 6 of the storage spec's section 11 asks how a
 * REPORTS line names the facts it depends on, and it is open. So a recount of those four is refused with a
 * sentence, which is the honest answer.
 */
const COUNTS: Record<string, Counter> = {
  ...countFor(RESOLVED_WORK_ITEMS, (db, companyId, functionId) => repo.countResolvedCases(db, companyId, functionId)),
  ...countFor(APPROVED_WITH_NO_CHANGE, (db, companyId, functionId) => repo.percentApprovedWithNoChange(db, companyId, functionId)),
  ...countFor(DAYS_TO_FINISH, (db, companyId, functionId) => repo.medianDaysToResolve(db, companyId, functionId)),
};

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

  /**
   * One reading, written down.
   *
   * `source` comes from the caller inside the server and never from a request body. The route passes what
   * `sourceForAgent` decided, and server code that counted a number itself passes `count`.
   */
  async function recordWithin(tx: Executor, companyId: string, input: FactRecord, actor: RequestActor | null, source: ReportSource): Promise<Fact> {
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
        recordWithin(tx, companyId, { measureId: measure.id, caseId: null, value, dimensions: {}, sampleSize: null, readAt }, null, "count"),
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
