import { createHash } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import { companySecretBindings, companySecrets, companySecretVersions, newId, type Database, type Executor } from "@hindsight-os/db";
import type { Actor, CompanySecretDetail, CompanySecretSummary, CompanySecretVersion, SecretAccessEvent, SecretAccessOutcome, SecretProviderConfig, UserSecretDefinition } from "@hindsight-os/shared";
import type { SecretBox } from "../crypto/secret-box";
import { ConflictError, DomainError, NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { insertVersion, listVersions, supersedeCurrent } from "../repos/company-secret-versions";
import { insertAccessEvent, listAccessEvents } from "../repos/secret-access-events";
import { ensureBuiltIn, listProviders, setProviderHealth } from "../repos/secret-provider-configs";
import { archiveDefinition, findDefinitionByKey, insertDefinition, listDefinitions } from "../repos/user-secret-definitions";

export interface SecretsServiceDeps {
  db: Database;
  /** Null when the instance has no key yet (no `onboard`): writes answer 503, reads find nothing. */
  box: SecretBox | null;
  log: { info: (message: string, fields?: Record<string, unknown>) => void; warn: (message: string, fields?: Record<string, unknown>) => void };
  /**
   * Told which key changed, so the supervisor can pick a new sign-in up for the memory service, which is one process
   * per instance and read its environment when it started. Nothing to tell when the server runs outside one.
   */
  onChanged?: ((key: string) => void) | undefined;
}

const aad = (companyId: string, key: string) => `company:${companyId}:${key}`;

/** sha256 of the plaintext. Only its first 8 characters ever leave the server. */
const fingerprintOf = (value: string) => createHash("sha256").update(value).digest("hex");

/** What `recordAccess` is told. Nothing here can carry a value, which is the point of the shape. */
export interface SecretAccessInput {
  companyId: string;
  key: string;
  version: number | null;
  /** What asked for it: `tool_connection:<id>`, `runtime_slot:<id>`, `executor`. */
  consumer: string;
  outcome: SecretAccessOutcome;
  actor: Actor | null;
  connectionId?: string | null;
  runId?: string | null;
  taskId?: string | null;
  errorCode?: string | null;
}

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
  /** The company-scoped row for a key. A `user`-scoped row shares the key and is reached through `userValueOf`. */
  async function findSecret(tx: Executor, companyId: string, key: string) {
    const [row] = await tx
      .select()
      .from(companySecrets)
      .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.key, key), eq(companySecrets.scope, "company")))
      .limit(1);
    return row ?? null;
  }
  async function findUserSecret(tx: Executor, companyId: string, key: string, ownerUserId: string) {
    const [row] = await tx
      .select()
      .from(companySecrets)
      .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.key, key), eq(companySecrets.scope, "user"), eq(companySecrets.ownerUserId, ownerUserId)))
      .limit(1);
    return row ?? null;
  }

  /**
   * One write path for both scopes: store the ciphertext, append a version, supersede the one it replaces. A value
   * identical to the current one is a no-op, so saving a form twice does not invent a rotation.
   */
  async function writeValue(
    companyId: string,
    key: string,
    value: string,
    where: { scope: "company"; ownerUserId: null; definitionId: null } | { scope: "user"; ownerUserId: string; definitionId: string | null },
    tx: Executor,
  ): Promise<void> {
    const ciphertext = requireBox().seal(value, aad(companyId, key));
    const fingerprint = fingerprintOf(value);
    await tx.transaction(async (trx) => {
      await ensureBuiltIn(trx, companyId);
      const existing = where.scope === "company" ? await findSecret(trx, companyId, key) : await findUserSecret(trx, companyId, key, where.ownerUserId);
      if (existing && existing.fingerprint === fingerprint.slice(0, 8)) return; // the same value: nothing happened
      if (!existing) {
        const id = newId();
        await trx.insert(companySecrets).values({
          id,
          companyId,
          key,
          name: key,
          ciphertext,
          scope: where.scope,
          ownerUserId: where.ownerUserId,
          userSecretDefinitionId: where.definitionId,
          fingerprint: fingerprint.slice(0, 8),
          latestVersion: 1,
        });
        await insertVersion(trx, { id: newId(), companyId, secretId: id, version: 1, ciphertext, fingerprintSha256: fingerprint, status: "current" });
        return;
      }
      await supersedeCurrent(trx, existing.id);
      const version = existing.latestVersion + 1;
      await insertVersion(trx, { id: newId(), companyId, secretId: existing.id, version, ciphertext, fingerprintSha256: fingerprint, status: "current" });
      await trx
        .update(companySecrets)
        .set({ ciphertext, fingerprint: fingerprint.slice(0, 8), latestVersion: version, lastRotatedAt: new Date(), updatedAt: new Date() })
        .where(eq(companySecrets.id, existing.id));
    });
  }

  /**
   * 0008 migrated every P1 row with an empty fingerprint, because a migration cannot decrypt. The contract is eight
   * hex characters, so the first read that needs one computes it and writes it back: the value is hashed and dropped
   * inside this function, and nothing of it is returned, logged or stored.
   */
  async function backfillFingerprints(companyId: string): Promise<void> {
    if (!deps.box) return;
    const stale = await db
      .select()
      .from(companySecrets)
      .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.fingerprint, "")));
    for (const row of stale) {
      let fingerprint: string;
      try {
        fingerprint = fingerprintOf(requireBox().open(row.ciphertext, aad(row.companyId, row.key)));
      } catch {
        continue; // sealed with another instance key: there is nothing true to say about it
      }
      await db.transaction(async (trx) => {
        await trx.update(companySecrets).set({ fingerprint: fingerprint.slice(0, 8) }).where(eq(companySecrets.id, row.id));
        await trx
          .update(companySecretVersions)
          .set({ fingerprintSha256: fingerprint })
          .where(and(eq(companySecretVersions.secretId, row.id), eq(companySecretVersions.status, "current"), eq(companySecretVersions.fingerprintSha256, "")));
      });
    }
  }

  const toVersion = (row: typeof companySecretVersions.$inferSelect): CompanySecretVersion => ({
    version: row.version,
    status: row.status,
    fingerprint: row.fingerprintSha256.slice(0, 8),
    createdAt: row.createdAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
  });

  const service = {
    async list(companyId: string): Promise<CompanySecretSummary[]> {
      await requireCompany(companyId);
      const rows = await db
        .select()
        .from(companySecrets)
        .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.scope, "company")))
        .orderBy(asc(companySecrets.key));
      return rows.map((r) => ({ key: r.key, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() }));
    },
    /** Just the keys, for harness detection (a stored key counts as a sign-in). */
    async keys(companyId: string): Promise<string[]> {
      return (
        await db
          .select({ key: companySecrets.key })
          .from(companySecrets)
          .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.scope, "company")))
      ).map((r) => r.key);
    },
    /**
     * Store or replace a value. Unchanged for every existing caller: two arguments and an optional executor. The
     * uniqueness rule is now a partial unique index (migration 0008), so the write reads the row it is replacing
     * inside the transaction rather than leaning on an ON CONFLICT target that no longer resolves on its own.
     */
    async put(companyId: string, key: string, value: string, tx: Executor = db): Promise<void> {
      await requireCompany(companyId);
      await writeValue(companyId, key, value, { scope: "company", ownerUserId: null, definitionId: null }, tx);
      deps.onChanged?.(key);
    },
    /** The same write, with a name: it refuses to create, so an operator rotating a typo gets a 404 rather than a new secret. */
    async rotate(companyId: string, key: string, value: string, actor: Actor | null): Promise<void> {
      await requireCompany(companyId);
      if (!(await findSecret(db, companyId, key))) throw new NotFoundError("Secret not found", { key });
      await service.put(companyId, key, value);
      deps.log.info("secret rotated", { companyId, key, actor: actor?.kind ?? "user" }); // the value is not a field here and never will be
    },
    /** Newest first, eight hex characters per version and never a ciphertext. */
    async versions(companyId: string, key: string): Promise<CompanySecretVersion[]> {
      await requireCompany(companyId);
      await backfillFingerprints(companyId);
      const secret = await findSecret(db, companyId, key);
      if (!secret) throw new NotFoundError("Secret not found", { key });
      return (await listVersions(db, secret.id)).map(toVersion);
    },
    /**
     * The list the Secrets page reads: what exists, which version it is on, when it last moved, and how many
     * connections depend on it. There is no branch here that can reach a value.
     */
    async detail(companyId: string): Promise<CompanySecretDetail[]> {
      await requireCompany(companyId);
      await backfillFingerprints(companyId);
      const rows = await db
        .select({
          secret: companySecrets,
          bindingCount: sql<number>`cast(count(${companySecretBindings.id}) as int)`,
        })
        .from(companySecrets)
        .leftJoin(
          companySecretBindings,
          and(eq(companySecretBindings.companyId, companySecrets.companyId), eq(companySecretBindings.key, companySecrets.key), eq(companySecretBindings.scope, companySecrets.scope)),
        )
        .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.scope, "company")))
        .groupBy(companySecrets.id)
        .orderBy(asc(companySecrets.key));
      return rows.map(({ secret, bindingCount }) => ({
        key: secret.key,
        name: secret.name === "" ? secret.key : secret.name,
        description: secret.description,
        scope: secret.scope,
        provider: secret.provider,
        latestVersion: secret.latestVersion,
        fingerprint: secret.fingerprint,
        lastRotatedAt: secret.lastRotatedAt?.toISOString() ?? null,
        lastUsedAt: secret.lastUsedAt?.toISOString() ?? null,
        bindingCount,
        createdAt: secret.createdAt.toISOString(),
        updatedAt: secret.updatedAt.toISOString(),
      }));
    },
    async remove(companyId: string, key: string): Promise<void> {
      await requireCompany(companyId);
      // Deleting a key a connection still needs would break that connection silently, so it is refused with the
      // target named rather than cascading into a tool call that fails much later.
      const [blocking] = await db
        .select({ targetType: companySecretBindings.targetType, targetId: companySecretBindings.targetId })
        .from(companySecretBindings)
        .where(and(eq(companySecretBindings.companyId, companyId), eq(companySecretBindings.key, key), eq(companySecretBindings.required, true)))
        .limit(1);
      if (blocking) throw new ConflictError("This secret is still required by something that uses it", { key, targetType: blocking.targetType, targetId: blocking.targetId });
      const rows = await db
        .delete(companySecrets)
        .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.key, key), eq(companySecrets.scope, "company")))
        .returning({ id: companySecrets.id });
      if (rows.length === 0) throw new NotFoundError("Secret not found", { key });
      deps.onChanged?.(key);
    },
    /** Server-side only (the executor hands these to adapters). Null when absent or when this instance has no key. */
    async readValue(companyId: string, key: string): Promise<string | null> {
      if (!deps.box) return null;
      const row = await findSecret(db, companyId, key);
      if (!row) return null;
      // Bookkeeping, fire and forget: a failed `last_used_at` write must never fail a run.
      void db
        .update(companySecrets)
        .set({ lastUsedAt: new Date() })
        .where(eq(companySecrets.id, row.id))
        .catch((error: unknown) => deps.log.warn("could not stamp a secret's last use", { companyId, key, message: error instanceof Error ? error.message : String(error) }));
      return requireBox().open(row.ciphertext, aad(companyId, key));
    },

    // ---- P5a: the usage trail ----

    /** One row per resolution, including the ones that found nothing. Called by the tool path, never by a route. */
    async recordAccess(input: SecretAccessInput): Promise<void> {
      await insertAccessEvent(db, {
        id: newId(),
        companyId: input.companyId,
        key: input.key,
        version: input.version,
        actorKind: input.actor?.kind ?? null,
        actorId: input.actor?.id ?? null,
        consumer: input.consumer,
        connectionId: input.connectionId ?? null,
        runId: input.runId ?? null,
        taskId: input.taskId ?? null,
        outcome: input.outcome,
        errorCode: input.errorCode ?? null,
      });
    },
    async accessEvents(companyId: string, filter: { key?: string | undefined; limit?: number | undefined } = {}): Promise<SecretAccessEvent[]> {
      await requireCompany(companyId);
      const rows = await listAccessEvents(db, companyId, { key: filter.key, limit: Math.min(filter.limit ?? 100, 500) });
      return rows.map((r) => ({
        id: r.id,
        companyId: r.companyId,
        key: r.key,
        version: r.version,
        actor: r.actorKind && r.actorId ? `${r.actorKind}:${r.actorId}` : "system",
        consumer: r.consumer,
        connectionId: r.connectionId,
        runId: r.runId,
        taskId: r.taskId,
        outcome: r.outcome as SecretAccessOutcome,
        errorCode: r.errorCode,
        createdAt: r.createdAt.toISOString(),
      }));
    },

    // ---- P5a: the provider the vault is ----

    /**
     * The one built-in provider, with a health check stamped as it is read: this instance either holds the key the
     * ciphertexts are sealed with or it does not, and that is the whole of the health question in P5a.
     */
    async providers(companyId: string): Promise<SecretProviderConfig[]> {
      await requireCompany(companyId);
      await ensureBuiltIn(db, companyId);
      const healthy = deps.box !== null;
      const checkedAt = new Date();
      const rows = await listProviders(db, companyId);
      for (const row of rows) {
        await setProviderHealth(db, row.id, { status: healthy ? "ready" : "unavailable", health: healthy ? "healthy" : "failed", healthMessage: null, healthCheckedAt: checkedAt });
      }
      return rows.map((r) => ({
        id: r.id,
        companyId: r.companyId,
        provider: "local_encrypted" as const,
        displayName: r.displayName,
        status: healthy ? ("ready" as const) : ("unavailable" as const),
        isDefault: r.isDefault,
        health: healthy ? ("healthy" as const) : ("failed" as const),
        healthMessage: null,
        healthCheckedAt: checkedAt.toISOString(),
      }));
    },

    // ---- P5a: what every member must supply ----

    /** The declarations, each with whether this reader has filled it in. The value behind a `true` is never read. */
    async userSecrets(companyId: string, userId: string): Promise<UserSecretDefinition[]> {
      await requireCompany(companyId);
      const definitions = await listDefinitions(db, companyId);
      const filled = new Set(
        (
          await db
            .select({ key: companySecrets.key })
            .from(companySecrets)
            .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.scope, "user"), eq(companySecrets.ownerUserId, userId)))
        ).map((r) => r.key),
      );
      return definitions.map((d) => ({
        id: d.id,
        companyId: d.companyId,
        key: d.key,
        name: d.name,
        description: d.description,
        usageGuidance: d.usageGuidance,
        status: d.status as "active" | "archived",
        filledIn: filled.has(d.key),
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      }));
    },
    async declareUserSecret(companyId: string, input: { key: string; name: string; description: string; usageGuidance: string }, userId: string): Promise<UserSecretDefinition> {
      await requireCompany(companyId);
      if (await findDefinitionByKey(db, companyId, input.key)) throw new ConflictError("This company already asks for that key", { key: input.key });
      const row = await insertDefinition(db, { id: newId(), companyId, key: input.key, name: input.name, description: input.description, usageGuidance: input.usageGuidance });
      const [definition] = await service.userSecrets(companyId, userId).then((items) => items.filter((d) => d.key === row.key));
      if (!definition) throw new Error("the declaration that was just inserted is not in the list");
      return definition;
    },
    /** Archived, never deleted: a stored value keeps pointing at the declaration that asked for it. */
    async archiveUserSecret(companyId: string, key: string): Promise<void> {
      await requireCompany(companyId);
      if (!(await archiveDefinition(db, companyId, key))) throw new NotFoundError("No such declaration", { key });
    },
    /** This reader's own value for a declared key. Stored `user`-scoped, with the same version history as any other. */
    async putUserSecretValue(companyId: string, key: string, userId: string, value: string): Promise<void> {
      await requireCompany(companyId);
      const definition = await findDefinitionByKey(db, companyId, key);
      if (!definition || definition.status !== "active") throw new NotFoundError("No such declaration", { key });
      await writeValue(companyId, key, value, { scope: "user", ownerUserId: userId, definitionId: definition.id }, db);
    },
  };
  return service;
}
export type SecretsService = ReturnType<typeof createSecretsService>;
