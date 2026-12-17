import { terminalReadings } from "./terminal-work-account";
import { memoryContext } from "./work-product-memory-evidence";
import { reconcileLegacyLookbacks } from "./legacy-lookback-reconciliation";
import { teams, workProductMemoryBanks as bindings, workProductMemoryCases as cases, workProducts, allWorkProductLookbacks, workProductLookbackHistory, workProductLookbacks, documentRevisions, type Executor, type Database } from "@hindsightai/db";
import type { RetainDocumentInput } from "@hindsightai/hindsight-client";
import { and, eq, gt, lte, sql } from "drizzle-orm";
import type { Logger } from "../log";
import { findCompanyById } from "../repos/companies";
import type { TeamBanks } from "./team-banks";
import { requireWorkMemoryBank, WorkMemoryProviderChanged } from "./work-product-memory-bank";
import { isWorkMemoryCurrent, refreshWorkMemoryWithin } from "./work-product-memory";

type Case = typeof cases.$inferSelect;
const RETRY_MS = 60_000;
const AUDIT_MS = 10 * 60_000;

async function documentOf(tx: Executor, row: Case): Promise<RetainDocumentInput> {
  if (!row.summary || !row.sourceDate || !row.outcome) throw new Error("Work memory is missing its shareable account");
  const timestamp = row.sourceDate.toISOString();
  const [finding] = row.lookbackRevisionId
    ? await tx
        .select({ revision: documentRevisions, findings: allWorkProductLookbacks.findings })
        .from(allWorkProductLookbacks)
        .innerJoin(documentRevisions, eq(documentRevisions.id, allWorkProductLookbacks.reportRevisionId))
        .where(
          and(
            eq(allWorkProductLookbacks.workProductId, row.workProductId),
            eq(allWorkProductLookbacks.teamId, row.teamId),
            eq(allWorkProductLookbacks.businessFunctionId, row.businessFunctionId),
            eq(documentRevisions.companyId, row.companyId),
            eq(documentRevisions.id, row.lookbackRevisionId),
          ),
        )
    : [];
  if (row.lookbackRevisionId && !finding) throw new Error("Lookback revision is unavailable");
  const sections = [...new Set([row.summary.problem, row.summary.details, row.summary.observedOutcome])];
  if (row.receiptRefs.some(r => r.kind === "fact") && row.sourceRevisionId && !row.sourceFingerprint?.startsWith("terminal-")) {
    const ctx = await memoryContext(tx, row.workProductId);
    if (ctx) sections.push(...(await terminalReadings(tx, ctx)).map(r => r.text));
  }
  const [source] = row.sourceRevisionId ? await tx.select({
    documentId: documentRevisions.documentId, number: documentRevisions.revisionNumber,
  }).from(documentRevisions).where(and(eq(documentRevisions.id, row.sourceRevisionId), eq(documentRevisions.companyId, row.companyId))) : [];
  const sourcePath = source ? `/api/v1/companies/${row.companyId}/documents/${source.documentId}/revisions/${source.number}` : null;
  if (sourcePath) sections.push(`[Source revision ${source!.number}](${sourcePath})`);
  if (row.canonicalUrl) sections.push(row.canonicalUrl);
  if (finding) sections.push("## Lookback", finding.revision.body);
  return {
    bankId: row.bankId,
    documentId: `work_product:${row.workProductId}`,
    timestamp,
    content: sections.join("\n\n"),
    tags: [
      "kind:work_product",
      `team:${row.teamId}`,
      `business_function:${row.businessFunctionId}`,
      `work_product_type:${row.typeKey}`,
      `outcome:${row.outcome}`,
      ...(finding ? ["kind:lookback", ...[...new Set(finding.findings.flatMap((f) => f.stageIds))].sort().map((id) => `stage:${id}`)] : []),
    ],
    metadata: {
      ...(finding
        ? {
            local_report_revision: finding.revision.id,
            report_url: `/api/v1/companies/${row.companyId}/documents/${finding.revision.documentId}/revisions/${finding.revision.revisionNumber}`,
          }
        : {}),
      account_quality: row.sourceRevisionId || row.sourceFingerprint === "terminal-evidence" ? "descriptive" : "receipt",
      ...(!row.sourceRevisionId && !row.sourceFingerprint ? { missing_evidence_reason: "no_shareable_source" } : {}),
      work_product_id: row.workProductId,
      work_product_type_id: row.typeId,
      summary_revision: String(row.desiredRevision),
      source_date: timestamp,
      ...(sourcePath ? { source_url: sourcePath } : {}),
      ...(row.receiptRefs.length ? { disposition_sources: JSON.stringify(row.receiptRefs) } : {}),
      ...(row.sourceRevisionId ? { source_revision_id: row.sourceRevisionId } : {}),
      ...(row.approvalId ? { approval_id: row.approvalId } : {}),
      ...(row.canonicalUrl ? { canonical_url: row.canonicalUrl } : {}),
    },
  };
}

export function createWorkProductMemoryDelivery(
  db: Database,
  banks: Pick<TeamBanks, "existing" | "destination" | "ofTeamId">,
  log: Logger,
) {
  const shutdown = new AbortController();
  let background: Promise<void> | undefined;
  const outstanding = gt(cases.desiredRevision, cases.acknowledgedRevision);
  async function deliverPending(now = new Date()): Promise<number> {
    const retryAt = new Date(now.getTime() + RETRY_MS);
    const auditAt = new Date(now.getTime() + AUDIT_MS);
    const due = (audit: boolean) =>
      db
        .select({ id: cases.id, revision: cases.desiredRevision, companyId: cases.companyId, teamId: cases.teamId, bankId: cases.bankId, operation: cases.desiredOperation, workId: cases.workProductId })
        .from(cases)
        .where(and(lte(cases.nextDeliveryAt, now), audit ? eq(cases.desiredRevision, cases.acknowledgedRevision) : outstanding))
        .orderBy(cases.nextDeliveryAt, cases.id)
        .limit(10);
    const [pending, audits] = await Promise.all([due(false), due(true)]);
    let count = 0;
    for (const { id, revision, companyId, teamId, bankId, operation, workId } of [...pending, ...audits]) {
      if (shutdown.signal.aborted) break;
      const key = and(eq(cases.id, id), eq(cases.desiredRevision, revision), eq(cases.teamId, teamId));
      try {
        const company = await findCompanyById(db, companyId);
        if (!company) throw new Error("Work memory organization unavailable");
        if (!bankId) {
          const [pendingCase] = await db.select().from(cases).where(key);
          if (!pendingCase) continue;
          if (pendingCase.desiredOperation === "retain" && !(await banks.ofTeamId(company, teamId)))
            throw new Error("Team bank unavailable");
          await db.transaction(async (tx) => {
            const [claimed] = await tx.delete(cases).where(key).returning({ workId: cases.workProductId });
            if (claimed) await refreshWorkMemoryWithin(tx, claimed.workId);
          });
          continue;
        }
        const target = await banks.destination(company, teamId, bankId);
        if (target.bankId !== bankId) throw new Error("Work memory bank unavailable");
        await requireWorkMemoryBank(db, companyId, target);
        count += await db.transaction(async (tx) => {
          // A reconnect takes the exclusive lock before replaying acknowledgements.
          const [binding] = await tx.select().from(bindings)
            .where(and(eq(bindings.companyId, companyId), eq(bindings.bankId, bankId))).for("share");
          if (binding?.providerFingerprint !== target.providerFingerprint) throw new WorkMemoryProviderChanged();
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
          if (retaining) await target.hindsight.retainDocument(await documentOf(tx, row), shutdown.signal);
          else await target.hindsight.removeDocument({ bankId: row.bankId, documentId }, shutdown.signal);
          await tx.select({ id: workProducts.id }).from(workProducts).where(eq(workProducts.id, row.workProductId)).for("update");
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
          if (retaining && row.lookbackRevisionId) {
            for (const reviews of [workProductLookbacks, workProductLookbackHistory]) {
              const delivered = await tx.update(reviews)
                .set({ retentionStatus: "delivered", retainedRevisionId: row.lookbackRevisionId, lastDeliveryError: null })
                .where(and(eq(reviews.workProductId, row.workProductId), eq(reviews.reportRevisionId, row.lookbackRevisionId),
                  eq(reviews.retentionStatus, "pending"))).returning({ generation: reviews.generation });
              if (delivered.length) {
                await refreshWorkMemoryWithin(tx, row.workProductId);
                break;
              }
            }
          }
          return 1;
        });
      } catch (error) {
        if (error instanceof WorkMemoryProviderChanged && operation === "retain") {
          // A capture in flight during replacement may still refer to the former bank.
          // Reconcile that local address even while its provider is unavailable.
          const [team] = await db.select({ bank: teams.hindsightBankId }).from(teams)
            .where(and(eq(teams.companyId, companyId), eq(teams.id, teamId)));
          if (team?.bank !== bankId) {
            await db.transaction(tx => refreshWorkMemoryWithin(tx, workId));
            continue;
          }
        }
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
    await reconcileLegacyLookbacks(db, banks, now, shutdown.signal);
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
  return {
    deliverPending,
    startDelivery,
    stopDelivery,
    idleDelivery: async () => {
      await background;
    },
  };
}
