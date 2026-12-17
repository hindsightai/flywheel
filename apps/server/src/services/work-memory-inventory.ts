import { businessFunctions, documentRevisions, legacyLookbackDocuments, teams, workProductLookbacks, workProductMemoryCases, workProducts, type Database, type Executor } from "@hindsightai/db";
import { and, asc, desc, sql, gte, lt, eq, gt, isNotNull, or } from "drizzle-orm";
import { refreshWorkMemoryWithin } from "./work-product-memory";
import { captureLookbackWithin } from "./work-product-lookbacks";

type Scope = { companyId: string; functionId?: string; typeId?: string; workId?: string; after?: string; from?: Date; until?: Date; latest?: boolean; limit: number };

/** A stable ID cursor also covers stopped work and tracked cases without a delivery date. */
export async function workMemoryInventory(tx: Executor, scope: Scope) {
  const c = workProductMemoryCases, l = workProductLookbacks, g = legacyLookbackDocuments;
  const rows = await tx.select({
    work: workProducts.id, title: c.title, fingerprint: c.sourceFingerprint, team: teams.id, fn: businessFunctions.id, enabled: businessFunctions.lookbacksEnabled,
    bank: teams.hindsightBankId, destination: c.bankId, desired: c.desiredRevision, acknowledged: c.acknowledgedRevision,
    source: c.sourceRevisionId, doc: documentRevisions.documentId, number: documentRevisions.revisionNumber,
    delivery: c.status, deliveryError: c.lastDeliveryError, receipt: l.workProductId, owner: l.teamId, historicalFunction: l.businessFunctionId,
    disposition: l.disposition, retired: l.retiredReason, legacy: g.status, finding: c.lookbackRevisionId, report: l.reportRevisionId,
  }).from(workProducts)
    .innerJoin(businessFunctions, eq(businessFunctions.id, workProducts.businessFunctionId))
    .innerJoin(teams, eq(teams.id, businessFunctions.teamId))
    .leftJoin(c, and(eq(c.workProductId, workProducts.id), eq(c.teamId, teams.id), eq(c.businessFunctionId, businessFunctions.id),
      eq(c.bankId, sql<string>`coalesce(${teams.hindsightBankId}, '')`), eq(c.desiredOperation, "retain")))
    .leftJoin(documentRevisions, eq(documentRevisions.id, c.sourceRevisionId))
    .leftJoin(l, eq(l.workProductId, workProducts.id))
    .leftJoin(g, eq(g.workProductId, workProducts.id))
    .where(and(eq(workProducts.companyId, scope.companyId), or(isNotNull(workProducts.closedAt), isNotNull(workProducts.sentOutAt)),
      scope.from ? gte(sql`coalesce(${workProducts.sentOutAt}, ${workProducts.closedAt})`, scope.from.toISOString()) : undefined,
      scope.until ? lt(sql`coalesce(${workProducts.sentOutAt}, ${workProducts.closedAt})`, scope.until.toISOString()) : undefined,
      scope.workId ? eq(workProducts.id, scope.workId) : undefined, scope.functionId ? eq(businessFunctions.id, scope.functionId) : undefined,
      scope.typeId ? eq(workProducts.typeId, scope.typeId) : undefined, scope.after ? gt(workProducts.id, scope.after) : undefined))
    .orderBy(...(scope.latest ? [desc(sql`coalesce(${workProducts.sentOutAt}, ${workProducts.closedAt})`), desc(workProducts.id)] : [asc(workProducts.id)])).limit(scope.limit);
  return rows.map(r => {
    const repairBlock = !r.bank ? "Team bank has not been provisioned."
      : r.legacy && r.legacy !== "retired" ? "Legacy ownership needs verification."
      : r.retired ? "The original review was retired."
      : r.owner && (r.owner !== r.team || r.historicalFunction !== r.fn) ? "The original team or function differs."
      : !r.owner && !r.destination ? "No historical record establishes the destination."
      : null;
    return {
      workProductId: r.work, title: r.title ?? null, teamId: r.team, functionId: r.fn,
      quality: !r.delivery ? "missing" : (r.source || r.fingerprint === "terminal-evidence") ? "descriptive" : "receipt",
      reason: r.delivery && !r.source && r.fingerprint !== "terminal-evidence" ? "No eligible source revision attached" : null,
      review: r.legacy === "review" ? "legacy_unresolved" : r.retired ? "retired" : r.disposition === "finding"
        ? (r.finding && r.finding === r.report && r.desired === r.acknowledged && r.delivery === "delivered" ? "finding_attached" : "finding_pending")
        : r.disposition ?? (r.receipt ? "pending" : r.enabled === false ? "disabled" : "missing"),
      delivery: r.delivery ?? "missing", deliveryError: r.deliveryError, desiredRevision: r.desired, acknowledgedRevision: r.acknowledged,
      sourcePath: r.doc && r.number ? `/api/v1/companies/${scope.companyId}/documents/${r.doc}/revisions/${r.number}` : null,
      repairable: repairBlock === null, repairBlock,
    };
  });
}

export async function repairWorkMemory(db: Database, scope: Scope, includeReviews: boolean) {
  const candidates = await workMemoryInventory(db, scope);
  for (const candidate of candidates) {
    if (!candidate.repairable) continue;
    await db.transaction(async tx => {
      const [work] = await tx.select().from(workProducts).where(and(eq(workProducts.companyId, scope.companyId), eq(workProducts.id, candidate.workProductId))).for("update");
      if (!work) return;
      await tx.select({ id: businessFunctions.id }).from(businessFunctions).where(eq(businessFunctions.id, work.businessFunctionId)).for("update");
      const [current] = await workMemoryInventory(tx, {companyId: scope.companyId, workId: work.id, limit: 1});
      if (!current?.repairable || current.teamId !== candidate.teamId || current.functionId !== candidate.functionId) return;
      if (includeReviews && current.review === "missing") await captureLookbackWithin(tx, work);
      await refreshWorkMemoryWithin(tx, work.id);
    });
  }
  return workMemoryInventory(db, scope);
}
