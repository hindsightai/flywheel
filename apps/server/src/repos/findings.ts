import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { findings, keyResults, type Executor } from "@hindsight-os/db";
import type { Finding } from "@hindsight-os/shared";
import { toActor } from "../db/actors";

export type FindingRow = typeof findings.$inferSelect;
export type NewFindingRow = typeof findings.$inferInsert;

/** `retrieved_at` is when the fact was read; `created_at` is when the row was written. Both travel, because they answer different questions. */
export function toFinding(row: FindingRow): Finding {
  return {
    id: row.id,
    companyId: row.companyId,
    statement: row.statement,
    sourceUrl: row.sourceUrl,
    sourceDocumentId: row.sourceDocumentId,
    appliesTo: row.appliesTo,
    retrievedAt: row.retrievedAt.toISOString(),
    confidence: row.confidence,
    establishedBy: toActor(row.establishedByKind, row.establishedById),
    supersededById: row.supersededById,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Newest first: a list of findings is read to see what the company has learned lately. */
export async function listFindings(db: Executor, companyId: string): Promise<FindingRow[]> {
  return db.select().from(findings).where(eq(findings.companyId, companyId)).orderBy(desc(findings.createdAt), desc(findings.id));
}

/** Always scoped by company (spec §5): an id from another company is simply not found. */
export async function findFinding(db: Executor, companyId: string, id: string): Promise<FindingRow | null> {
  const [row] = await db.select().from(findings).where(and(eq(findings.companyId, companyId), eq(findings.id, id))).limit(1);
  return row ?? null;
}

export async function insertFinding(db: Executor, row: NewFindingRow): Promise<FindingRow> {
  const [inserted] = await db.insert(findings).values(row).returning();
  if (!inserted) throw new Error("insert into findings returned no row");
  return inserted;
}

/**
 * D9: the old fact is not edited, it is pointed at its replacement. Company-scoped, so a finding can only ever
 * supersede one of its own company's.
 */
export async function markSuperseded(db: Executor, companyId: string, id: string, supersededById: string): Promise<FindingRow | null> {
  const [row] = await db
    .update(findings)
    .set({ supersededById, updatedAt: sql`now()` })
    .where(and(eq(findings.companyId, companyId), eq(findings.id, id)))
    .returning();
  return row ?? null;
}

/**
 * The key results of a company whose basis finding has been superseded — *stale*, in the board's words (D9).
 *
 * The join is on `basis_id`, which carries no foreign key because it points at two different tables depending on
 * `basis_kind`; the `basis_kind = 'finding'` predicate is what makes the join sound, and both sides are scoped to
 * the company so a shared id could never cross one.
 */
export async function staleKeyResultIds(db: Executor, companyId: string): Promise<string[]> {
  const rows = await db
    .select({ id: keyResults.id })
    .from(keyResults)
    .innerJoin(findings, and(eq(findings.id, keyResults.basisId), eq(findings.companyId, companyId)))
    .where(and(eq(keyResults.companyId, companyId), eq(keyResults.basisKind, "finding"), isNotNull(findings.supersededById)));
  return rows.map((row) => row.id);
}
