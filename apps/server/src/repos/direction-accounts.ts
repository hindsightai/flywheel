import { and, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { documents, documentRevisions, workProducts, type Executor } from "@hindsight-os/db";
import { WORK_PRODUCT_DELIVERABLE_KEY, type DirectionAccount } from "@hindsight-os/shared";
import { ConflictError } from "../errors";
import { productBaselines } from "./owner-decision-baselines";

type Direction = Pick<Awaited<ReturnType<typeof productBaselines>>[number], "id" | "threadId" | "approved" | "scope" | "acceptedAt">;

function assertAccounts(directions: Direction[], accounts: DirectionAccount[], previous: string, revised: string) {
  const ids = new Set(accounts.map(item => item.baselineId));
  const baselines = directions.map(({ id, threadId, approved }) => ({ id, threadId, approved }));
  if (accounts.length !== ids.size || directions.length !== ids.size || directions.some(item => !ids.has(item.id))) {
    throw new ConflictError("Explain how the changed passages preserve each accepted direction. Read the current decisions before writing.",
      { code: "direction_account_required", baselines });
  }
  for (const account of accounts) {
    if (account.disposition === "departure") throw new ConflictError("Propose this departure as an amendment in the accepted direction's conversation.",
      { code: "amendment_required", baselineId: account.baselineId, threadId: directions.find(item => item.id === account.baselineId)?.threadId });
    if (account.passages.some(quote => !quote.trim() || (!previous.includes(quote) && !revised.includes(quote))))
      throw new ConflictError("Quote the affected passages from the previous or revised text.", { code: "passage_changed", baselineId: account.baselineId });
  }
}

/** Every insertion of agent-written canonical prose uses this check, including edits from older routes. */
export async function directionAccountsForWrite(db: Executor, row: typeof documentRevisions.$inferInsert) {
  if (row.authorKind !== "agent") return null;
  const [work] = await db.select({ id: workProducts.id, revisionId: documents.currentRevisionId }).from(documents)
    .innerJoin(workProducts, eq(workProducts.id, documents.ownerId)).where(and(eq(documents.companyId, row.companyId),
      eq(documents.id, row.documentId), eq(documents.ownerKind, "work_product"), eq(documents.key, WORK_PRODUCT_DELIVERABLE_KEY)))
    .for("update");
  if (!work) return null;
  const [before] = work.revisionId ? await db.select({ body: documentRevisions.body, accounts: documentRevisions.directionAccounts })
    .from(documentRevisions).where(eq(documentRevisions.id, work.revisionId)) : [];
  if ((before?.body ?? "") === row.body && !row.directionAccounts?.length) return before?.accounts ?? null;
  const directions = (await productBaselines(db, row.companyId, work.id)).filter(item => item.scope === "direction");
  const accounts = row.directionAccounts ?? [];
  assertAccounts(directions, accounts, before?.body ?? "", row.body);
  return accounts.length ? accounts : null;
}

/** Media-only revisions retain the last prose account. A direction accepted after that text governs subsequent edits. */
export async function assertDirectionRelease(db: Executor, companyId: string, documentId: string, baselines: Direction[]) {
  const directions = baselines.filter(item => item.scope === "direction");
  if (!directions.length) return;
  const prior = alias(documentRevisions, "previous_direction_revision");
  const [text] = await db.select({ kind: documentRevisions.authorKind, at: documentRevisions.createdAt,
    accounts: documentRevisions.directionAccounts, body: documentRevisions.body, previous: prior.body }).from(documentRevisions)
    .leftJoin(prior, and(eq(prior.documentId, documentRevisions.documentId), eq(prior.revisionNumber, sql`${documentRevisions.revisionNumber} - 1`)))
    .where(and(eq(documentRevisions.companyId, companyId), eq(documentRevisions.documentId, documentId),
      sql`(${documentRevisions.body} <> coalesce(${prior.body}, '') or
        (${documentRevisions.directionAccounts} is not null and ${documentRevisions.directionAccounts} is distinct from ${prior.directionAccounts}))`)).orderBy(desc(documentRevisions.revisionNumber)).limit(1);
  if (text?.kind !== "agent") return;
  const applied = directions.filter(baseline => baseline.acceptedAt <= text.at);
  const accounts = (text.accounts ?? []).filter(account => applied.some(item => item.id === account.baselineId));
  assertAccounts(applied, accounts, text.previous ?? "", text.body);
}
