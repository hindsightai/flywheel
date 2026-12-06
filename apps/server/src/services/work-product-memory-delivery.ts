import { workProductMemoryCases as cases, type Database } from "@hindsight-os/db";
import type { RetainDocumentInput } from "@hindsight-os/hindsight-client";
import { and, eq, gt, lte, sql } from "drizzle-orm";
import type { Logger } from "../log";
import { findCompanyById } from "../repos/companies";
import type { TeamBanks } from "./team-banks";
import { requireWorkMemoryBank, WorkMemoryProviderChanged } from "./work-product-memory-bank";
import { isWorkMemoryCurrent, refreshWorkMemoryWithin } from "./work-product-memory";

type Case = typeof cases.$inferSelect;
const RETRY_MS = 60_000;
const AUDIT_MS = 10 * 60_000;

function documentOf(row: Case): RetainDocumentInput {
  if (!row.summary || !row.sourceDate || !row.outcome) throw new Error("Work memory is missing its shareable account");
  const timestamp = row.sourceDate.toISOString();
  return {
    bankId: row.bankId,
    documentId: `work_product:${row.workProductId}`,
    timestamp,
    content: [...new Set([row.summary.problem, row.summary.details, row.summary.observedOutcome])].join("\n\n"),
    tags: [
      "kind:work_product",
      `team:${row.teamId}`,
      `business_function:${row.businessFunctionId}`,
      `work_product_type:${row.typeKey}`,
      `outcome:${row.outcome}`,
    ],
    metadata: {
      work_product_id: row.workProductId,
      work_product_type_id: row.typeId,
      summary_revision: String(row.desiredRevision),
      source_date: timestamp,
      ...(row.receiptRefs.length ? { disposition_sources: JSON.stringify(row.receiptRefs) } : {}),
      ...(row.sourceRevisionId ? { source_revision_id: row.sourceRevisionId } : {}),
      ...(row.approvalId ? { approval_id: row.approvalId } : {}),
      ...(row.canonicalUrl ? { canonical_url: row.canonicalUrl } : {}),
    },
  };
}

export function createWorkProductMemoryDelivery(db: Database, banks: Pick<TeamBanks, "existing" | "destination">, log: Logger) {
  const shutdown = new AbortController();
  let background: Promise<void> | undefined;
  const outstanding = gt(cases.desiredRevision, cases.acknowledgedRevision);
  async function deliverPending(now = new Date()): Promise<number> {
    const retryAt = new Date(now.getTime() + RETRY_MS);
    const auditAt = new Date(now.getTime() + AUDIT_MS);
    const due = (audit: boolean) =>
      db
        .select({ id: cases.id, revision: cases.desiredRevision, companyId: cases.companyId, teamId: cases.teamId, bankId: cases.bankId })
        .from(cases)
        .where(and(lte(cases.nextDeliveryAt, now), audit ? eq(cases.desiredRevision, cases.acknowledgedRevision) : outstanding))
        .orderBy(cases.nextDeliveryAt, cases.id)
        .limit(10);
    const [pending, audits] = await Promise.all([due(false), due(true)]);
    let count = 0;
    for (const { id, revision, companyId, teamId, bankId } of [...pending, ...audits]) {
      if (shutdown.signal.aborted) break;
      const key = and(eq(cases.id, id), eq(cases.desiredRevision, revision), eq(cases.teamId, teamId));
      try {
        const company = await findCompanyById(db, companyId);
        if (!company) throw new Error("Work memory organization unavailable");
        const target = await banks.destination(company, teamId, bankId);
        if (target.bankId !== bankId) throw new Error("Work memory bank unavailable");
        await requireWorkMemoryBank(db, companyId, target);
        count += await db.transaction(async (tx) => {
          // One immutable row per destination and work ID. Capture never takes this advisory lock.
          const locked = await tx.execute<{ acquired: boolean }>(
            sql`select pg_try_advisory_xact_lock(hashtextextended(${`work-memory-delivery:${id}`},0)) as acquired`,
          );
          if (!locked[0]?.acquired) return 0;
          const [row] = await tx
            .select()
            .from(cases)
            .where(and(key, lte(cases.nextDeliveryAt, now)));
          if (!row) return 0;
          const audit = row.acknowledgedRevision === row.desiredRevision;
          if (row.desiredOperation === "retain" && !(await isWorkMemoryCurrent(tx, row))) {
            await refreshWorkMemoryWithin(tx, row.workProductId);
            // The successor stays due. A failed reconciliation is retried.
            await tx.update(cases).set({ nextDeliveryAt: retryAt }).where(key);
            return 0;
          }
          const documentId = `work_product:${row.workProductId}`;
          const retaining = row.desiredOperation === "retain";
          if (retaining) {
            const current = await banks.existing(company, teamId);
            if (!current || current.bankId !== bankId || current.providerFingerprint !== target.providerFingerprint)
              throw new WorkMemoryProviderChanged();
          }
          if (audit) {
            // A provider can finish a timed-out request after a newer HTTP request succeeded. Compare the durable
            // remote document at its exact destination, including tombstones, before deciding an audit is settled.
            const remote = await target.hindsight.getDocumentRevision({ bankId: row.bankId, documentId }, shutdown.signal);
            const settled = retaining ? remote?.revision === String(row.desiredRevision) : remote === null;
            if (settled) {
              if (row.status === "pending_evidence") await refreshWorkMemoryWithin(tx, row.workProductId);
              await tx.update(cases).set({ nextDeliveryAt: auditAt, lastDeliveryError: null }).where(key);
              return 0;
            }
          }
          if (retaining) await target.hindsight.retainDocument(documentOf(row), shutdown.signal);
          else await target.hindsight.removeDocument({ bankId: row.bankId, documentId }, shutdown.signal);
          // Authorization can change during the call, including through a source update outside the workflow.
          if (row.desiredOperation === "retain" && !(await isWorkMemoryCurrent(tx, row)))
            await refreshWorkMemoryWithin(tx, row.workProductId);
          // A newer retain or remove stays queued even when this write succeeds after capture.
          await tx
            .update(cases)
            .set({
              acknowledgedRevision: row.desiredRevision,
              status: sql`case when ${cases.desiredRevision} <> ${row.desiredRevision} then ${cases.status} when ${cases.status} = 'pending_evidence' then ${cases.status} when ${cases.desiredOperation} = 'remove' then 'removed' else 'delivered' end`,
              nextDeliveryAt: sql`case when ${cases.desiredRevision} = ${row.desiredRevision} then ${auditAt.toISOString()}::timestamptz else ${cases.nextDeliveryAt} end`,
              ...(row.desiredOperation === "retain" ? { deliveredAt: now } : {}),
              lastDeliveryError: null,
            })
            .where(eq(cases.id, id));
          return 1;
        });
      } catch (error) {
        log.warn("Work memory delivery will retry", { caseId: id, error: String(error) });
        await db
          .update(cases)
          .set({
            lastDeliveryError: error instanceof WorkMemoryProviderChanged ? error.message : "Work memory delivery could not be confirmed",
            nextDeliveryAt: retryAt,
          })
          .where(and(key, lte(cases.nextDeliveryAt, now)));
      }
    }
    return count;
  }
  async function startDelivery(now: Date) {
    if (!background && !shutdown.signal.aborted)
      background = deliverPending(now)
        .then(() => undefined)
        .catch((error) => log.error("Work memory worker failed", { error: String(error) }))
        .finally(() => {
          background = undefined;
        });
  }
  async function stopDelivery() {
    shutdown.abort();
    await background;
  }
  return { deliverPending, startDelivery, stopDelivery };
}
