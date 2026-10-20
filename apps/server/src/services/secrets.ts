import { and, asc, eq, sql } from "drizzle-orm";
import { companySecrets, newId, type Database, type Executor } from "@hindsight-os/db";
import type { CompanySecretSummary } from "@hindsight-os/shared";
import type { SecretBox } from "../crypto/secret-box";
import { DomainError, NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";

export interface SecretsServiceDeps {
  db: Database;
  /** Null when the instance has no key yet (no `onboard`): writes answer 503, reads find nothing. */
  box: SecretBox | null;
  /**
   * Told which key changed, so the supervisor can pick a new sign-in up for the memory service, which is one process
   * per instance and read its environment when it started. Nothing to tell when the server runs outside one.
   */
  onChanged?: ((key: string) => void) | undefined;
}

const aad = (companyId: string, key: string) => `company:${companyId}:${key}`;

/** Provider credentials per company, encrypted at rest. No method here returns a value except `readValue`, which no route calls. */
export function createSecretsService(deps: SecretsServiceDeps) {
  const { db } = deps;
  function requireBox(): SecretBox {
    if (!deps.box) throw new DomainError("secrets_unavailable", 503, "Secrets are not configured on this instance; run `hindsight-os onboard`");
    return deps.box;
  }
  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }
  return {
    async list(companyId: string): Promise<CompanySecretSummary[]> {
      await requireCompany(companyId);
      const rows = await db.select().from(companySecrets).where(eq(companySecrets.companyId, companyId)).orderBy(asc(companySecrets.key));
      return rows.map((r) => ({ key: r.key, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() }));
    },
    /** Just the keys, for harness detection (a stored key counts as a sign-in). */
    async keys(companyId: string): Promise<string[]> {
      return (await db.select({ key: companySecrets.key }).from(companySecrets).where(eq(companySecrets.companyId, companyId))).map((r) => r.key);
    },
    async put(companyId: string, key: string, value: string, tx: Executor = db): Promise<void> {
      await requireCompany(companyId);
      const ciphertext = requireBox().seal(value, aad(companyId, key));
      await tx
        .insert(companySecrets)
        .values({ id: newId(), companyId, key, ciphertext })
        // `targetWhere` is not decoration: migration 0008 replaced the `(company_id, key)` table constraint with two
        // partial unique indexes, and Postgres cannot pick a partial index for ON CONFLICT without the same predicate.
        .onConflictDoUpdate({ target: [companySecrets.companyId, companySecrets.key], targetWhere: sql`${companySecrets.scope} = 'company'`, set: { ciphertext, updatedAt: new Date() } });
      deps.onChanged?.(key);
    },
    async remove(companyId: string, key: string): Promise<void> {
      await requireCompany(companyId);
      const rows = await db
        .delete(companySecrets)
        .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.key, key)))
        .returning({ id: companySecrets.id });
      if (rows.length === 0) throw new NotFoundError("Secret not found", { key });
      deps.onChanged?.(key);
    },
    /** Server-side only (the executor hands these to adapters). Null when absent or when this instance has no key. */
    async readValue(companyId: string, key: string): Promise<string | null> {
      if (!deps.box) return null;
      const [row] = await db
        .select()
        .from(companySecrets)
        .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.key, key)))
        .limit(1);
      return row ? requireBox().open(row.ciphertext, aad(companyId, key)) : null;
    },
  };
}
export type SecretsService = ReturnType<typeof createSecretsService>;
