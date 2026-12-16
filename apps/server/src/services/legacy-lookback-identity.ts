import { and, eq, type SQL } from "drizzle-orm";
import { legacyLookbackDocuments as legacy, workProductMemoryBanks as bindings, type Executor } from "@hindsight-os/db";

interface ReportScope {
  companyId: string; workProductId: string; teamId: string; businessFunctionId: string; reportRevisionId: string;
}

function sameReport(row: typeof legacy.$inferSelect, scope: ReportScope, bankId: string, fingerprint: string) {
  return row.teamId === scope.teamId && row.businessFunctionId === scope.businessFunctionId &&
    row.reportRevisionId === scope.reportRevisionId && row.sourceBankId === bankId && row.sourceProviderFingerprint === fingerprint;
}

export const legacyKey = (row: Pick<ReportScope, "companyId" | "workProductId">): SQL =>
  and(eq(legacy.companyId, row.companyId), eq(legacy.workProductId, row.workProductId))!;

/** A legacy search hit must be the verified original from the current request's team and provider. */
export async function isVerifiedLegacyLookback(db: Executor, scope: ReportScope, bankId: string, fingerprint: string) {
  const [row] = await db.select().from(legacy).where(legacyKey(scope));
  return !!row && (row.status === "verified" || row.status === "retiring") && sameReport(row, scope, bankId, fingerprint);
}

/** Only upgrade candidates require proof of their original audience before copying the report to work history. */
export async function canAttachLookback(db: Executor, scope: ReportScope, bankId: string | null) {
  const [row] = await db.select().from(legacy).where(legacyKey(scope));
  if (!row || (row.status === "retired" && row.reportRevisionId !== scope.reportRevisionId)) return true;
  if (!bankId || row.status === "verify_original" || row.status === "review") return false;
  const [binding] = await db.select().from(bindings).where(and(eq(bindings.companyId, scope.companyId), eq(bindings.bankId, bankId)));
  return !!binding && sameReport(row, scope, bankId, binding.providerFingerprint);
}
