import { and, desc, eq } from "drizzle-orm";
import { companySecretVersions, type Executor } from "@hindsight-os/db";

export type CompanySecretVersionRow = typeof companySecretVersions.$inferSelect;
export type NewCompanySecretVersionRow = typeof companySecretVersions.$inferInsert;

export async function insertVersion(tx: Executor, row: NewCompanySecretVersionRow): Promise<CompanySecretVersionRow> {
  const [inserted] = await tx.insert(companySecretVersions).values(row).returning();
  if (!inserted) throw new Error("insert into company_secret_versions returned no row");
  return inserted;
}

/**
 * Mark whatever is current superseded. `company_secret_versions_one_current_uq` is a partial unique index over
 * `status = 'current'`, so this has to run before the new version is inserted, inside the same transaction.
 */
export async function supersedeCurrent(tx: Executor, secretId: string): Promise<void> {
  await tx
    .update(companySecretVersions)
    .set({ status: "superseded" })
    .where(and(eq(companySecretVersions.secretId, secretId), eq(companySecretVersions.status, "current")));
}

/** Newest first: the history a version list reads. The ciphertext comes back on the row and never leaves the service. */
export async function listVersions(db: Executor, secretId: string): Promise<CompanySecretVersionRow[]> {
  return db.select().from(companySecretVersions).where(eq(companySecretVersions.secretId, secretId)).orderBy(desc(companySecretVersions.version));
}

export async function findCurrent(db: Executor, secretId: string): Promise<CompanySecretVersionRow | null> {
  const [row] = await db
    .select()
    .from(companySecretVersions)
    .where(and(eq(companySecretVersions.secretId, secretId), eq(companySecretVersions.status, "current")))
    .limit(1);
  return row ?? null;
}
