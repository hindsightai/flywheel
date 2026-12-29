import { guardedHttpDestination, verifyCredentialHeader } from "../mcp/destination";
import { createHash } from "node:crypto";
import { and, asc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { agents, runs, companySecretBindings, companySecrets, companySecretVersions, newId, toolConnections, type Database, type Executor } from "@hindsightai/db";
import type {
  Actor,
  CompanySecretBinding,
  CompanySecretBindingCreate,
  CompanySecretDetail,
  CompanySecretSummary,
  CompanySecretVersion,
  SecretAccessEvent,
  SecretAccessOutcome,
  SecretProviderConfig,
  UserSecretDefinition,
} from "@hindsightai/shared";
import type { SecretBox } from "../crypto/secret-box";
import { ConflictError, DomainError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { findAgent } from "../repos/agents";
import {
  deleteBinding,
  deleteBindingsFor,
  findBindingAtPath,
  insertBinding,
  listBindings,
  listBindingsByKey,
  listBindingsFor,
  type CompanySecretBindingRow,
} from "../repos/company-secret-bindings";
import { findCompanyById } from "../repos/companies";
import { insertVersion, listVersions, supersedeCurrent } from "../repos/company-secret-versions";
import { insertAccessEvent, listAccessEvents } from "../repos/secret-access-events";
import { ensureBuiltIn, listProviders, setProviderHealth } from "../repos/secret-provider-configs";
import { sentences } from "./sentences";
import { archiveDefinition, findDefinitionByKey, insertDefinition, listDefinitions } from "../repos/user-secret-definitions";

export interface SecretsServiceDeps {
  db: Database;
  /**
   * The reviewed agent's key allowlist, read at both gates. Only the one reader is needed, so the dep is that one
   * method rather than the whole trust service: nothing here decides trust, it only asks what was decided.
   */
  trust: { boundarySecretKeys(companyId: string, agentId: string, tx?: Executor): Promise<readonly string[] | null> };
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

export interface ResolvedCredentials {
  ok: boolean;
  /** configPath → plaintext. Server-side only: this object is never serialized, logged, or put on a command line. */
  values: Record<string, string>;
  /** key → version actually used, for the invocation record and the access events. */
  versions: Record<string, number>;
  /** Required keys with no secret behind them. */
  missing: string[];
  /** Required keys the caller's boundary does not allow. */
  refused: string[];
}

/** Either one binding by id, or every binding on a target. There is no third selector and no `unbindAll`. */
export type BindingSelector = { id: string } | { targetType: string; targetId: string };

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
    if (!deps.box) throw new DomainError("secrets_unavailable", 503, "Secrets are not configured on this instance; run `flywheel onboard`");
    return deps.box;
  }
  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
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
  /** A pinned version. A revoked one is not a credential any more, so the resolver treats it as absent. */
  async function findVersion(secretId: string, version: number, tx: Executor = db) {
    const [row] = await tx
      .select()
      .from(companySecretVersions)
      .where(and(eq(companySecretVersions.secretId, secretId), eq(companySecretVersions.version, version)))
      .limit(1);
    return row && row.status !== "revoked" ? row : null;
  }
  function usableBindingVersion() {
    const binding = companySecretBindings, secret = companySecrets, version = companySecretVersions;
    return and(eq(version.secretId, secret.id), ne(version.status, "revoked"),
      sql`case when ${binding.versionSelector} = 'latest' then ${version.version} = ${secret.latestVersion} else ${version.version}::text = ${binding.versionSelector} end`);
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

  /** The stored `version_selector` is text (`latest` or digits); the contract is the literal or a number. */
  const toBinding = (row: CompanySecretBindingRow): CompanySecretBinding => ({
    id: row.id,
    companyId: row.companyId,
    key: row.key,
    scope: row.scope,
    targetType: row.targetType as CompanySecretBinding["targetType"],
    targetId: row.targetId,
    ...(row.resourceRead ? { resourceRead: row.resourceRead } : {}),
    configPath: row.configPath,
    versionSelector: row.versionSelector === "latest" ? "latest" : Number(row.versionSelector),
    required: row.required,
    label: row.label,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });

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
      const blocking = (await listBindingsByKey(db, companyId, key)).find((b) => b.required);
      if (blocking) throw new ConflictError("This secret is still required by something that uses it", { key, targetType: blocking.targetType, targetId: blocking.targetId });
      const rows = await db
        .delete(companySecrets)
        .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.key, key), eq(companySecrets.scope, "company")))
        .returning({ id: companySecrets.id });
      if (rows.length === 0) throw new NotFoundError("Secret not found", { key });
      deps.onChanged?.(key);
    },
    /** Server-side only (the executor hands these to adapters). Null when absent or when this instance has no key. */
    async readValue(companyId: string, key: string, tx: Executor = db, usage: "use" | "inspect" = "use"): Promise<string | null> {
      if (!deps.box) return null;
      const row = await findSecret(tx, companyId, key);
      if (!row) return null;
      // Bookkeeping, fire and forget: a failed `last_used_at` write must never fail a run.
      if (usage === "use") void db
        .update(companySecrets)
        .set({ lastUsedAt: new Date() })
        .where(eq(companySecrets.id, row.id))
        .catch((error: unknown) => deps.log.warn("could not stamp a secret's last use", { companyId, key, message: error instanceof Error ? error.message : String(error) }));
      return requireBox().open(row.ciphertext, aad(companyId, key));
    },

    // ---- P5a: the usage trail ----

    /** One row per resolution, including the ones that found nothing. Called by the tool path, never by a route. */
    async recordAccess(input: SecretAccessInput, tx: Executor = db): Promise<void> {
      await insertAccessEvent(tx, {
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

    // ---- P5a: bindings, and the two gates on a reviewed agent's keys ----

    /** Every binding, or the ones on one target, or the ones that depend on one key. Keys and paths; never a value. */
    async bindings(companyId: string, filter: { targetType?: string | undefined; targetId?: string | undefined; key?: string | undefined } = {}): Promise<CompanySecretBinding[]> {
      await requireCompany(companyId);
      return (await listBindings(db, companyId, filter)).map(toBinding);
    },

    /**
     * Which vault key a connection (or an agent) may resolve, and where the value goes. The checks run in this
     * order on purpose: the key before the target, so a typo in the key is named rather than hidden behind a 404
     * on an id the operator did not type; the path conflict before the boundary, so an operator re-binding an
     * already-bound path is told that and not told about trust.
     *
     * The last check is the first of the two gates on a reviewed agent's keys. Refusing the binding is not enough
     * on its own — a boundary can be narrowed after the row exists — which is why `resolveForTool` checks again.
     */
    async bind(companyId: string, input: CompanySecretBindingCreate, actor: Actor | null, tx: Executor = db): Promise<CompanySecretBinding> {
      await requireCompany(companyId);
      if (input.resourceRead) {
        if (input.scope !== "company" || input.targetType !== "agent") throw new ValidationError("A vault read declaration requires an agent's organization-scoped binding");
        try {
          guardedHttpDestination(input.resourceRead.url, process.env.FLYWHEEL_VAULT_READ_INTERNAL_ORIGINS);
          if (input.resourceRead.headerName) verifyCredentialHeader(input.resourceRead.headerName);
        } catch { throw new ValidationError("The endpoint or credential header is outside the allowed policy"); }
      }
      const secret =
        input.scope === "company"
          ? await findSecret(tx, companyId, input.key)
          : // A `user`-scoped binding points at a declaration, not at one member's stored value: the value is per
            // reader and P5a has no reader at call time. The declaration is what must exist.
            await findDefinitionByKey(tx, companyId, input.key);
      if (!secret) throw new NotFoundError("Secret not found", { key: input.key });
      if (input.targetType === "tool_connection") {
        const [connection] = await tx
          .select({ id: toolConnections.id })
          .from(toolConnections)
          .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, input.targetId)))
          .limit(1);
        if (!connection) throw new NotFoundError("Connection not found", { connectionId: input.targetId });
      }
      const agent = input.targetType === "agent" ? await findAgent(tx, companyId, input.targetId) : null;
      if (input.targetType === "agent" && !agent) throw new NotFoundError("Agent not found", { agentId: input.targetId });
      if (await findBindingAtPath(tx, companyId, input.targetType, input.targetId, input.configPath)) {
        throw new ConflictError("Something is already bound at that path", { targetType: input.targetType, targetId: input.targetId, configPath: input.configPath });
      }
      if (agent) {
        const allowed = await deps.trust.boundarySecretKeys(companyId, agent.id);
        if (allowed && !allowed.includes(input.key)) throw new ForbiddenError(sentences.secretNotBound(agent.name, input.key), { code: "secret_not_bound", key: input.key, agentId: agent.id });
      }
      const row = await insertBinding(tx, {
        id: newId(),
        companyId,
        key: input.key,
        scope: input.scope,
        targetType: input.targetType,
        targetId: input.targetId,
        configPath: input.configPath,
        resourceRead: input.resourceRead ?? null,
        versionSelector: input.versionSelector === "latest" ? "latest" : String(input.versionSelector),
        required: input.required,
        label: input.label,
      });
      deps.log.info("secret bound", { companyId, key: input.key, targetType: input.targetType, targetId: input.targetId, actor: actor?.kind ?? "user" });
      return toBinding(row);
    },

    /** One binding by id, or every binding on a target. The id form answers 404 when there was nothing to remove. */
    async unbind(companyId: string, selector: BindingSelector): Promise<void> {
      await requireCompany(companyId);
      if ("id" in selector) {
        if (!(await deleteBinding(db, companyId, selector.id))) throw new NotFoundError("No such binding", { id: selector.id });
        return;
      }
      await deleteBindingsFor(db, companyId, selector.targetType, selector.targetId);
    },

    /** Agent inventory contains only public resource identities and opaque binding IDs. */
    async listAgentResourceReads(companyId: string, agentId: string) {
      const b = companySecretBindings, secret = companySecrets, version = companySecretVersions;
      const allowed = await deps.trust.boundarySecretKeys(companyId, agentId);
      const rows = await db.select({ id: b.id, key: b.key, declaration: b.resourceRead }).from(b)
        .innerJoin(agents, and(eq(agents.id, b.targetId), eq(agents.companyId, companyId), eq(agents.status, "active")))
        .innerJoin(secret, and(eq(secret.companyId, b.companyId), eq(secret.key, b.key), eq(secret.scope, "company")))
        .innerJoin(version, usableBindingVersion())
        .where(and(eq(b.companyId, companyId), eq(b.targetType, "agent"), eq(b.targetId, agentId), eq(b.scope, "company"), isNotNull(b.resourceRead)));
      return rows.flatMap(row => row.declaration && (!allowed || allowed.includes(row.key)) ? [{
        bindingId: row.id, serviceRef: row.declaration.serviceRef, resourceId: row.declaration.resourceId, accountId: row.declaration.accountId ?? row.id,
      }] : []);
    },

    /** Resolve one authorized read; at completion lock the live grant and selected version until the receipt commits. */
    async resolveAgentResourceRead(tx: Executor, input: {
      companyId: string; agentId: string; runId: string | null | undefined; taskId: string | null; teamId: string | null;
      bindingId: string;
    }, completing: boolean) {
      const denied = () => new ConflictError("This run has no current vault binding for the requested read");
      if (!input.runId) throw denied();
      const b = companySecretBindings, secret = companySecrets, version = companySecretVersions;
      const query = tx.select({ binding: b, secretId: secret.id, version: version.version, ciphertext: version.ciphertext }).from(b)
        .innerJoin(agents, and(eq(agents.companyId, b.companyId), eq(agents.id, b.targetId), eq(agents.status, "active")))
        .innerJoin(runs, and(eq(runs.companyId, b.companyId), eq(runs.agentId, agents.id), eq(runs.id, input.runId), eq(runs.status, "running")))
        .innerJoin(secret, and(eq(secret.companyId, b.companyId), eq(secret.key, b.key), eq(secret.scope, "company")))
        .innerJoin(version, usableBindingVersion())
        .where(and(eq(b.id, input.bindingId), eq(b.companyId, input.companyId), eq(b.targetType, "agent"), eq(b.targetId, input.agentId), eq(b.scope, "company"),
          input.teamId ? eq(agents.teamId, input.teamId) : undefined, input.taskId ? eq(runs.taskId, input.taskId) : isNull(runs.taskId)));
      const [row] = completing ? await query.for("share") : await query;
      if (!row?.binding.resourceRead) throw denied();
      const allowed = await deps.trust.boundarySecretKeys(input.companyId, input.agentId, tx);
      if (allowed && !allowed.includes(row.binding.key)) throw denied();
      return { declaration: row.binding.resourceRead, key: row.binding.key, secretId: row.secretId, version: row.version,
        value: completing ? null : requireBox().open(row.ciphertext, aad(input.companyId, row.binding.key)) };
    },

    /**
     * Everything a connection needs for one call, resolved at the moment of the call and thrown away after it.
     * `agentId` is the caller when there is one: a reviewed agent's boundary is the fence, and every key it is
     * refused is recorded as `refused` rather than quietly dropped, because the operator's Secrets page shows the
     * trail. Nothing in the returned object is ever serialized to a response, a log line or a command line.
     */
    async resolveForTool(input: { companyId: string; connectionId: string; agentId: string | null; runId: string | null; taskId: string | null }, tx: Executor = db): Promise<ResolvedCredentials> {
      const bindings = await listBindingsFor(tx, input.companyId, "tool_connection", input.connectionId);
      // The second gate. `null` means the caller is not a reviewed agent and no allowlist applies; an empty array
      // means a reviewed agent whose operator has named no keys, which is the default and refuses everything.
      const allowed = input.agentId ? await deps.trust.boundarySecretKeys(input.companyId, input.agentId, tx) : null;
      const actor: Actor | null = input.agentId ? { kind: "agent", id: input.agentId } : null;
      const resolved: ResolvedCredentials = { ok: true, values: {}, versions: {}, missing: [], refused: [] };
      const record = (key: string, version: number | null, outcome: SecretAccessOutcome, errorCode: string | null) =>
        service.recordAccess({
          companyId: input.companyId,
          key,
          version,
          consumer: `tool_connection:${input.connectionId}`,
          outcome,
          actor,
          connectionId: input.connectionId,
          runId: input.runId,
          taskId: input.taskId,
          errorCode,
        }, tx);
      for (const binding of bindings) {
        if (allowed && !allowed.includes(binding.key)) {
          await record(binding.key, null, "refused", "secret_not_bound");
          if (binding.required) {
            resolved.refused.push(binding.key);
            resolved.ok = false;
          }
          continue;
        }
        // A `user`-scoped binding has no reader at call time (real members arrive in P6), so there is no value to
        // find and saying so is more honest than reporting the company-scoped row that happens to share the key.
        const secret = binding.scope === "company" ? await findSecret(tx, input.companyId, binding.key) : null;
        if (!secret || !deps.box) {
          const errorCode = binding.scope === "user" ? "not_bound" : deps.box ? "not_found" : "secrets_unavailable";
          await record(binding.key, null, binding.scope === "user" ? "not_bound" : "missing", errorCode);
          if (binding.required) {
            resolved.missing.push(binding.key);
            resolved.ok = false;
          }
          continue;
        }
        const version = binding.versionSelector === "latest" ? secret.latestVersion : Number(binding.versionSelector);
        const ciphertext = binding.versionSelector === "latest" ? secret.ciphertext : (await findVersion(secret.id, version, tx))?.ciphertext ?? null;
        if (ciphertext === null) {
          await record(binding.key, version, "missing", "version_not_found");
          if (binding.required) {
            resolved.missing.push(binding.key);
            resolved.ok = false;
          }
          continue;
        }
        resolved.values[binding.configPath] = requireBox().open(ciphertext, aad(input.companyId, binding.key));
        resolved.versions[binding.key] = version;
        await record(binding.key, version, "resolved", null);
      }
      return resolved;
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
      if (await findDefinitionByKey(db, companyId, input.key)) throw new ConflictError("This organization already asks for that key", { key: input.key });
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
