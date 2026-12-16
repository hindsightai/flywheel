import { and, eq, inArray, isNull, lte } from "drizzle-orm";
import {
  businessFunctions, documentRevisions, documents, legacyLookbackDocuments as legacy,
  allWorkProductLookbacks as reports, workProductMemoryCases as cases, type Database, type Executor,
} from "@hindsight-os/db";
import type { HindsightDocumentProof } from "@hindsight-os/hindsight-client";
import { findCompanyById } from "../repos/companies";
import { legacyKey } from "./legacy-lookback-identity";
import type { TeamBanks } from "./team-banks";
import { isWorkMemoryCurrent, refreshWorkMemoryWithin } from "./work-product-memory";
import { requireWorkMemoryBank, WorkMemoryProviderChanged } from "./work-product-memory-bank";

type Candidate = typeof legacy.$inferSelect;
type TeamDestination = Pick<TeamBanks, "existing">;
const active = ["verify_original", "verified", "retiring"] as const;
const retryMs = 60_000;

async function localReport(tx: Executor, row: Candidate) {
  const [report] = await tx.select({ revision: documentRevisions, findings: reports.findings })
    .from(reports)
    .innerJoin(businessFunctions, and(eq(businessFunctions.id, reports.businessFunctionId), eq(businessFunctions.teamId, row.teamId), eq(businessFunctions.companyId, row.companyId)))
    .innerJoin(documentRevisions, and(eq(documentRevisions.id, row.reportRevisionId), eq(documentRevisions.companyId, row.companyId)))
    .innerJoin(documents, and(eq(documents.id, documentRevisions.documentId), eq(documents.companyId, row.companyId),
      eq(documents.ownerKind, "task"), eq(documents.ownerId, reports.leadTaskId), eq(documents.key, "lookback")))
    .where(and(eq(reports.companyId, row.companyId), eq(reports.workProductId, row.workProductId),
      eq(reports.businessFunctionId, row.businessFunctionId), eq(reports.teamId, row.teamId),
      eq(reports.reportRevisionId, row.reportRevisionId), eq(reports.disposition, "finding"), isNull(reports.retiredReason)));
  if (!report || row.localReportUrl !== `/api/v1/companies/${row.companyId}/documents/${report.revision.documentId}/revisions/${report.revision.revisionNumber}`) return null;
  return report;
}

function hasMatchingIdentity(proof: HindsightDocumentProof | undefined, row: Candidate, report: NonNullable<Awaited<ReturnType<typeof localReport>>>) {
  if (!proof || proof.metadata.local_report_revision !== row.reportRevisionId || proof.metadata.work_product_id !== row.workProductId ||
      proof.metadata.report_url !== row.localReportUrl || !proof.tags.includes("kind:lookback")) return false;
  const audience = proof.tags.filter(tag => tag.startsWith("team:") || tag.startsWith("business_function:"));
  if (audience.length !== 2 || !audience.includes(`team:${row.teamId}`) || !audience.includes(`business_function:${row.businessFunctionId}`)) return false;
  const stageTags = new Set(report.findings.flatMap(f => f.stageIds).map(id => `stage:${id}`));
  const stages = proof.tags.filter(tag => tag.startsWith("stage:"));
  return stages.length === stageTags.size && stages.every(tag => stageTags.has(tag));
}

/** The legacy writer lacked a destination receipt. Discover only its exact original copy in the recorded team's bank.
 * A durable retiring intent covers a timeout after deletion. A missing original before that point is ambiguous.
 */
export async function reconcileLegacyLookbacks(db: Database, banks: TeamDestination, now = new Date(), signal?: AbortSignal) {
  const due = and(inArray(legacy.status, [...active]), lte(legacy.nextAttemptAt, now));
  const batch = await db.select().from(legacy).where(due).orderBy(legacy.nextAttemptAt, legacy.workProductId).limit(5);
  for (const candidate of batch) {
    if (signal?.aborted) break;
    const key = legacyKey(candidate);
    try {
      await db.transaction(async tx => {
        const [row] = await tx.select().from(legacy).where(and(key, due)).for("update", { skipLocked: true });
        if (!row) return;
        async function review(detail: string) {
          await tx.update(legacy).set({status: "review", detail}).where(key);
          await refreshWorkMemoryWithin(tx, candidate.workProductId);
        }
        const company = await findCompanyById(tx, row.companyId);
        const target = company && await banks.existing(company, row.teamId);
        if (!target || !row.sourceBankId || !row.sourceProviderFingerprint || target.bankId !== row.sourceBankId ||
          target.providerFingerprint !== row.sourceProviderFingerprint) {
          return review("The original bank, provider or team cannot be verified.");
        }
        const report = await localReport(tx, row);
        if (!report) return review("The saved report, revision or source team has changed.");
        const address = { bankId: target.bankId, documentId: `lookback:${row.workProductId}` };
        const original = await target.hindsight.getDocumentRevision({ ...address, includeProof: true }, signal);
        if (original) {
          const declaredTags = new Set(["kind:lookback", `team:${row.teamId}`, `business_function:${row.businessFunctionId}`,
            ...report.findings.flatMap(f => f.stageIds.map(stage => `stage:${stage}`))]);
          if (!hasMatchingIdentity(original.proof, row, report) || original.proof?.content !== report.revision.body ||
            original.proof.tags.some(tag => !declaredTags.has(tag))) {
            return review("The legacy document does not match the local report and audience.");
          }
        } else if (row.status !== "retiring") {
          return review("The original remote document could not be located at its recorded team destination.");
        }
        await requireWorkMemoryBank(tx, row.companyId, target);
        if (row.status === "verify_original") {
          await tx.update(legacy).set({status:"verified", sourceProviderFingerprint:target.providerFingerprint,
            detail:null, nextAttemptAt:now}).where(key);
          await refreshWorkMemoryWithin(tx, row.workProductId);
          return;
        }
        const [combined] = await tx.select().from(cases).where(and(eq(cases.companyId, row.companyId),
          eq(cases.workProductId,row.workProductId), eq(cases.teamId,row.teamId),
          eq(cases.businessFunctionId,row.businessFunctionId),eq(cases.bankId,target.bankId))).for("update");
        if (!combined || combined.acknowledgedRevision !== combined.desiredRevision || combined.status !== "delivered") {
          await tx.update(legacy).set({nextAttemptAt:new Date(now.getTime()+retryMs), detail:"Waiting for work-history delivery."}).where(key);
          return;
        }
        if (combined.lookbackRevisionId !== row.reportRevisionId || !await isWorkMemoryCurrent(tx, combined)) {
          return review("The current work-history audience or permitted report has changed.");
        }
        const replacement = await target.hindsight.getDocumentRevision({
          bankId:target.bankId,documentId:`work_product:${row.workProductId}`,includeProof:true,
        }, signal);
        if (replacement?.revision !== String(combined.acknowledgedRevision)) {
          await tx.update(legacy).set({nextAttemptAt:new Date(now.getTime()+retryMs),detail:"Waiting for a matching replacement revision."}).where(key);
          return;
        }
        if (!hasMatchingIdentity(replacement.proof,row,report) || !replacement.proof?.tags.includes("kind:work_product") ||
          !replacement.proof.content?.endsWith("\n\n## Lookback\n\n"+report.revision.body)) {
          return review("The replacement revision does not contain the same report and audience.");
        }
        if (row.status === "verified" || row.replacementRevision !== combined.acknowledgedRevision) {
          await tx.update(legacy).set({status:"retiring", replacementRevision:combined.acknowledgedRevision,detail:null,nextAttemptAt:now}).where(key);
          return;
        }
        if (original) {
          await target.hindsight.removeDocument(address,signal);
          if (await target.hindsight.getDocumentRevision(address,signal)) throw new Error("Legacy document is still present.");
        }
        await tx.update(legacy).set({status:"retired",detail:null}).where(key);
      });
    } catch (error) {
      if (signal?.aborted) break;
      await db.update(legacy).set(error instanceof WorkMemoryProviderChanged ?
        {status:"review",detail:"The provider differs from the pinned bank."} :
        {nextAttemptAt:new Date(now.getTime()+retryMs),detail:"Remote reconciliation could not be confirmed. Retrying."}
      ).where(and(key,due,eq(legacy.status,candidate.status)));
    }
  }
}
