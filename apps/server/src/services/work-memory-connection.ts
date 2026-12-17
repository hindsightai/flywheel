import { createHash } from "node:crypto";
import { newId, teams, workProductMemoryBanks as bindings, workProductMemoryCases as cases, type Database, type Executor } from "@hindsightai/db";
import { and, count, desc, eq, gt, ne, or } from "drizzle-orm";
import { ConflictError } from "../errors";
import { findCompanyById, lockCompany } from "../repos/companies";
import { defaultBankId } from "../slots/defaults";
import type { TeamBanks } from "./team-banks";
import { refreshWorkMemoryWithin } from "./work-product-memory";

type ConnectionBanks = Pick<TeamBanks, "existing" | "provisionReplacement">;
type Recovery = { confirmation: string; mode: "same_bank" | "replacement" };

function confirmation(teamId: string, bankId: string, previous: string, current: string) {
  return createHash("sha256").update(JSON.stringify([teamId, bankId, previous, current])).digest("hex");
}

export async function workMemoryConnection(db: Executor, banks: ConnectionBanks, companyId: string, teamId: string) {
  const company = await findCompanyById(db, companyId);
  const target = company && await banks.existing(company, teamId);
  if (!target) return { connectionChange: null, formerBanks: [] };
  const [binding] = await db.select().from(bindings).where(and(eq(bindings.companyId, companyId), eq(bindings.bankId, target.bankId)));
  const formerBanks = await db.select({ bankId: cases.bankId, pendingDeletions: count() }).from(cases).where(and(eq(cases.companyId, companyId),
    eq(cases.teamId, teamId), ne(cases.bankId, target.bankId), eq(cases.desiredOperation, "remove"),
    gt(cases.desiredRevision, cases.acknowledgedRevision))).groupBy(cases.bankId).orderBy(cases.bankId);
  return {
    connectionChange: binding && binding.providerFingerprint !== target.providerFingerprint ? {
      bankId: target.bankId, origin: target.serviceOrigin ?? null,
      confirmation: confirmation(teamId, target.bankId, binding.providerFingerprint, target.providerFingerprint),
    } : null,
    formerBanks,
  };
}

export async function recoverWorkMemoryConnection(db: Database, banks: ConnectionBanks, companyId: string, teamId: string, input: Recovery) {
  await db.transaction(async tx => {
    const company = await lockCompany(tx, companyId);
    const [team] = await tx.select().from(teams).where(and(eq(teams.companyId, companyId), eq(teams.id, teamId))).for("update");
    const target = company && team && await banks.existing(company, teamId);
    if (!company || !team || !target || team.hindsightBankId !== target.bankId)
      throw new ConflictError("The team bank changed. Reload its memory settings.");
    const key = and(eq(bindings.companyId, companyId), eq(bindings.bankId, target.bankId));
    const [binding] = await tx.select().from(bindings).where(key).for("update");
    if (!binding || binding.providerFingerprint === target.providerFingerprint ||
        confirmation(team.id, target.bankId, binding.providerFingerprint, target.providerFingerprint) !== input.confirmation)
      throw new ConflictError("The connection changed. Reload its memory settings.");
    const bankCases = and(eq(cases.companyId, companyId), eq(cases.teamId, teamId), eq(cases.bankId, target.bankId));
    if (input.mode === "same_bank") {
      const [otherTeam] = await tx.select({ id: teams.id }).from(teams).where(and(eq(teams.companyId, companyId),
        eq(teams.hindsightBankId, target.bankId), ne(teams.id, teamId))).limit(1);
      if (otherTeam) throw new ConflictError("Another team uses this bank. Start a separate replacement bank for this team.");
      const [witness] = await tx.select().from(cases).where(and(bankCases, eq(cases.desiredOperation, "retain"),
        gt(cases.acknowledgedRevision, 0))).orderBy(desc(cases.deliveredAt)).limit(1);
      const remote = witness && await target.hindsight.getDocumentRevision({
        bankId: target.bankId, documentId: `work_product:${witness.workProductId}`, includeProof: true,
      });
      if (!witness || remote?.revision !== String(witness.acknowledgedRevision) ||
          remote.proof?.metadata.work_product_id !== witness.workProductId || !remote.proof.tags.includes(`team:${teamId}`))
        throw new ConflictError("An acknowledged work record could not be verified in this bank. Restore the original connection or start a replacement bank.");
      const [withdrawal] = await tx.select({ id: cases.id }).from(cases).where(and(bankCases, eq(cases.desiredOperation, "remove"),
        gt(cases.desiredRevision, cases.acknowledgedRevision))).limit(1);
      if (withdrawal)
        throw new ConflictError("Deletions are pending at the original destination. Restore its original connection or start a replacement bank.");
      // An existing record corroborates the owner's confirmation. Former-destination withdrawals stay pinned.
      await tx.update(bindings).set({ providerFingerprint: target.providerFingerprint }).where(key);
      await tx.update(cases).set({ nextDeliveryAt: new Date(), lastDeliveryError: null }).where(bankCases);
      return;
    }
    // A deterministic fresh ID lets a retry reuse a remotely created bank after a local rollback.
    const bankId = defaultBankId(company.slug, team.slug, input.confirmation);
    await banks.provisionReplacement(company, team, bankId, target.providerFingerprint);
    await tx.insert(bindings).values({ companyId, bankId, providerFingerprint: target.providerFingerprint });
    await tx.update(teams).set({ hindsightBankId: bankId }).where(eq(teams.id, teamId));
    const accounts = await tx.select().from(cases).where(and(bankCases,
      or(eq(cases.desiredOperation, "retain"), eq(cases.status, "pending_evidence")))).orderBy(cases.workProductId);
    for (const row of accounts) {
      // Carry the local source forward, including lead nominations. Reconciliation rechecks eligibility,
      // captures the current revision and queues a separate withdrawal at the original destination.
      await tx.insert(cases).values({ ...row, id: newId(), bankId,
        acknowledgedRevision: row.desiredOperation === "remove" ? row.desiredRevision : 0,
        status: row.desiredOperation === "remove" ? "pending_evidence" : "queued",
        deliveredAt: null, nextDeliveryAt: new Date(), lastDeliveryError: null });
      await refreshWorkMemoryWithin(tx, row.workProductId);
    }
  });
}
