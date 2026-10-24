import { newId, type Database, type Executor } from "@hindsight-os/db";
import type { Actor, Assumption, AssumptionCreate, AssumptionResolve, Finding, FindingCreate } from "@hindsight-os/shared";
import { actorPair } from "../db/actors";
import { ConflictError, NotFoundError } from "../errors";
import * as assumptionRepo from "../repos/assumptions";
import { findCompanyById } from "../repos/companies";
import { findDocument } from "../repos/documents";
import * as findingRepo from "../repos/findings";
import { findTask } from "../repos/tasks";

export interface EvidenceServiceDeps {
  db: Database;
}

/** Who recorded it, and the run it happened in when the writer was bound to one. A fact outlives its run, so the id is not a foreign key. */
export interface EvidenceWriter {
  actor: Actor | null;
  runId?: string | null;
}

/**
 * P10b: the evidence the numbers rest on — the facts the company has established, and the guesses it has named.
 *
 * One service for both, because they are two halves of the same question ("what is this target built on?") and the
 * only interesting operation crosses them: resolving an assumption records the finding that settled it. Writes are
 * an agent's; the operator reads them.
 */
export function createEvidenceService(deps: EvidenceServiceDeps) {
  const { db } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  /** A finding of this company, or 404 — the one check that makes superseding and resolving company-safe. */
  async function requireFinding(executor: Executor, companyId: string, id: string): Promise<findingRepo.FindingRow> {
    const row = await findingRepo.findFinding(executor, companyId, id);
    if (!row) throw new NotFoundError("Finding not found", { companyId, findingId: id });
    return row;
  }

  return {
    /**
     * A fact, with where it was read and when. `retrievedAt` omitted means now: a fact recorded with no date is a
     * fact read today.
     *
     * With a `supersedesId`, the fact being replaced is pointed at this one in the same transaction (D9) — never
     * edited, so the chain from an old number to the evidence it was built on survives the refresh. A finding may
     * only supersede one of its own company's.
     */
    async recordFinding(companyId: string, input: FindingCreate, writer: EvidenceWriter = { actor: null }): Promise<Finding> {
      await requireCompany(companyId);
      if (input.sourceDocumentId && !(await findDocument(db, companyId, input.sourceDocumentId))) {
        throw new NotFoundError("Document not found", { companyId, documentId: input.sourceDocumentId });
      }
      const pair = actorPair(writer.actor);
      const row = await db.transaction(async (tx) => {
        if (input.supersedesId) await requireFinding(tx, companyId, input.supersedesId);
        const inserted = await findingRepo.insertFinding(tx, {
          id: newId(),
          companyId,
          statement: input.statement,
          sourceUrl: input.sourceUrl ?? "",
          sourceDocumentId: input.sourceDocumentId ?? null,
          appliesTo: input.appliesTo,
          confidence: input.confidence,
          ...(input.retrievedAt ? { retrievedAt: new Date(input.retrievedAt) } : {}),
          establishedByKind: pair.kind,
          establishedById: pair.id,
          runId: writer.runId ?? null,
        });
        if (input.supersedesId) await findingRepo.markSuperseded(tx, companyId, input.supersedesId, inserted.id);
        return inserted;
      });
      return findingRepo.toFinding(row);
    },

    async listFindings(companyId: string): Promise<Finding[]> {
      await requireCompany(companyId);
      return (await findingRepo.listFindings(db, companyId)).map(findingRepo.toFinding);
    },

    /** A guess the company has named, and the task that will find out. The task, when one is given, must be the company's. */
    async recordAssumption(companyId: string, input: AssumptionCreate, writer: EvidenceWriter = { actor: null }): Promise<Assumption> {
      await requireCompany(companyId);
      if (input.testTaskId && !(await findTask(db, companyId, input.testTaskId))) {
        throw new NotFoundError("Task not found", { companyId, taskId: input.testTaskId });
      }
      const pair = actorPair(writer.actor);
      const row = await assumptionRepo.insertAssumption(db, {
        id: newId(),
        companyId,
        statement: input.statement,
        testTaskId: input.testTaskId ?? null,
        raisedByKind: pair.kind,
        raisedById: pair.id,
      });
      return assumptionRepo.toAssumption(row);
    },

    /**
     * Settle one: the status, the moment, and the finding that did it. Resolving an already-resolved assumption is
     * a conflict rather than a silent overwrite — a refuted guess is not quietly re-confirmed.
     */
    async resolveAssumption(companyId: string, id: string, input: AssumptionResolve): Promise<Assumption> {
      await requireCompany(companyId);
      if (input.findingId) await requireFinding(db, companyId, input.findingId);
      const row = await assumptionRepo.resolveOpenAssumption(db, companyId, id, { status: input.status, resolvedByFindingId: input.findingId ?? null });
      if (row) return assumptionRepo.toAssumption(row);
      const existing = await assumptionRepo.findAssumption(db, companyId, id);
      if (!existing) throw new NotFoundError("Assumption not found", { companyId, assumptionId: id });
      throw new ConflictError(`This assumption is already ${existing.status}`, { assumptionId: id, status: existing.status });
    },

    async listAssumptions(companyId: string): Promise<Assumption[]> {
      await requireCompany(companyId);
      return (await assumptionRepo.listAssumptions(db, companyId)).map(assumptionRepo.toAssumption);
    },

    /**
     * The key results whose basis finding has been superseded — the *stale* mark on the board (D9). Task 5 joins
     * this onto the key results it hands out; nothing here knows what a key result looks like.
     */
    async staleKeyResultIds(companyId: string): Promise<string[]> {
      return findingRepo.staleKeyResultIds(db, companyId);
    },
  };
}

export type EvidenceService = ReturnType<typeof createEvidenceService>;
