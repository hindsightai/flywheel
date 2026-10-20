import { asc, eq } from "drizzle-orm";
import { newId, secretProviderConfigs, type Executor } from "@hindsight-os/db";

export type SecretProviderConfigRow = typeof secretProviderConfigs.$inferSelect;

/**
 * The one built-in provider every company has: this instance's own encrypted vault. The row exists so that an
 * external vault later is a provider rather than a migration; `do nothing` makes calling it on every write free.
 */
export async function ensureBuiltIn(tx: Executor, companyId: string): Promise<void> {
  await tx
    .insert(secretProviderConfigs)
    .values({ id: newId(), companyId, provider: "local_encrypted", displayName: "Local encrypted vault", isDefault: true })
    .onConflictDoNothing({ target: [secretProviderConfigs.companyId, secretProviderConfigs.provider] });
}

export async function listProviders(db: Executor, companyId: string): Promise<SecretProviderConfigRow[]> {
  return db.select().from(secretProviderConfigs).where(eq(secretProviderConfigs.companyId, companyId)).orderBy(asc(secretProviderConfigs.provider));
}

/** A health check is a write: `healthCheckedAt` means nothing unless something stamps it. */
export async function setProviderHealth(tx: Executor, id: string, health: { status: string; health: string; healthMessage: string | null; healthCheckedAt: Date }): Promise<void> {
  await tx.update(secretProviderConfigs).set({ ...health, updatedAt: new Date() }).where(eq(secretProviderConfigs.id, id));
}
