import { workProductMemoryBanks as banks, type Executor } from "@hindsightai/db";
import { and, eq } from "drizzle-orm";
import type { OrganizationBank } from "../slots/banks";

export class WorkMemoryProviderChanged extends Error {
  constructor() {
    super(
      "The Hindsight endpoint or credential differs from the recorded work-memory destination. Restore the original connection or review the connection in Past work memory settings.",
    );
  }
}

/** Commit the first binding independently, before any request can reach a provider. */
export async function requireWorkMemoryBank(db: Executor, companyId: string, target: OrganizationBank) {
  const key = and(eq(banks.companyId, companyId), eq(banks.bankId, target.bankId));
  const read = async () => (await db.select({ fingerprint: banks.providerFingerprint }).from(banks).where(key))[0];
  let stored = await read();
  if (!stored) {
    await db
      .insert(banks)
      .values({ companyId, bankId: target.bankId, providerFingerprint: target.providerFingerprint })
      .onConflictDoNothing();
    stored = await read();
  }
  if (stored?.fingerprint !== target.providerFingerprint) throw new WorkMemoryProviderChanged();
}
