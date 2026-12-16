/**
 * Which services this company's aggregator account has already authorized.
 *
 * A card in the browse catalogue has to say whether *that service* is connected. The only thing that knows is
 * the aggregator, and there are 1,521 Composio services, so the answer cannot be fetched per card and cannot be
 * guessed. Before this, the browse page inferred it by matching a tool connection's **name** against the
 * catalogue identity, which only ever matched Composio and Arcade themselves: GitHub, genuinely authorized in
 * the operator's Composio account, showed nothing on its card.
 *
 * So the answer is recorded. A sweep asks the aggregator in batches of 32 and writes one row per service; the
 * catalogue reads rows. The reasons:
 *
 * - **A failed check is not a disconnection.** When a sweep fails the observation is kept and stamped
 *   `errorAt`, never deleted. "We could not reach Composio" and "Composio says you are not connected" are
 *   different sentences, and showing the second for the first is how a product tells an operator to
 *   re-authorize something that was fine.
 * - **A lease, re-read before every batch.** Two sweeps interleaving writes would commit a mixture of two
 *   credentials' observations. The newer one wins and the older stops.
 * - **The credential is fingerprinted, never hashed.** `credentialKey` is a digest of the *secret ids and
 *   versions* behind the connection, not of their values: a hash of the plaintext would be an offline-verifiable
 *   commitment to the operator's API key, which is the kind of thing that is only ever noticed afterwards.
 *   Swapping the key changes the fingerprint, which retires what the old one saw instead of presenting it as
 *   current.
 *
 * Nothing a provider says leaves this file. A failure becomes a code the web renders from its own `en.json`.
 */
import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, gt, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import {
  companySecretBindings,
  companySecrets,
  connectorAppSnapshots,
  connectorAppSyncs,
  newId,
  type Database,
} from "@hindsight-os/db";
import type { AggregatorProvider, ConnectorAppAccount, ConnectorAppSyncState, ConnectorAppSyncStatus, ConnectorAppsAvailability, ConnectorAppsMessageCode, InstalledServiceAccount, ConnectorDefinition } from "@hindsight-os/shared";
import catalogue from "@hindsight-os/shared/connectors/catalogue.json" with { type: "json" };
import { NotFoundError } from "../errors";
import type { Logger } from "../log";
import { findCompanyById } from "../repos/companies";
import { classifyProbeFailure } from "./aggregator-providers";
import { COMPOSIO_MANAGE, accountsOf, isConnected, payloadsOf } from "./connector-connect";
import type { SecretsService } from "./secrets";
import type { ToolConnectionsService } from "./tool-connections";

/**
 * Every Composio toolkit in the catalogue, in a stable order.
 *
 * Deliberately all of them and not a shortlist: an operator who authorized something obscure inside Composio is
 * precisely the operator who will not believe a catalogue that cannot see it. 1,521 services at 32 to a call
 * is 48 round trips, which is why this is a background job
 * with a progress count rather than something a page waits on.
 */
const COMPOSIO_TOOLKITS: readonly string[] = [
  ...new Set(
    (catalogue as { connectors: ConnectorDefinition[] }).connectors
      .map((connector) => connector.toolkits.composio)
      .filter((toolkit): toolkit is string => typeof toolkit === "string" && toolkit.length > 0),
  ),
].sort();

/** 32: large enough that a full sweep is tens of calls, small enough that one failure costs little. */
const BATCH = 32;

/** A sweep that has not touched its lease in ten minutes is dead, and a newer one may take over. */
const LEASE_MS = 10 * 60_000;

/** A finished sweep is current for six hours; inside that window a request is a no-op unless the operator forced it. */
const TTL_MS = 6 * 60 * 60_000;

export interface ConnectorAppsDeps {
  db: Database;
  log: Logger;
  toolConnections: Pick<ToolConnectionsService, "listConnections" | "listCatalog" | "openCallSession">;
  secrets: Pick<SecretsService, "resolveForTool">;
  /** Tests substitute a short list so a sweep is two calls rather than forty-eight. */
  composioToolkits?: readonly string[];
}

export function createConnectorAppsService(deps: ConnectorAppsDeps) {
  const toolkitsFor = (provider: AggregatorProvider) => (provider === "composio" ? (deps.composioToolkits ?? COMPOSIO_TOOLKITS) : []);

  /** Lets tests and a shutdown await a sweep that a request deliberately did not wait on. */
  const running = new Map<string, Promise<void>>();

  const aggregatorConnection = async (companyId: string, provider: AggregatorProvider) =>
    (await deps.toolConnections.listConnections(companyId)).find((candidate) => candidate.applicationKey === provider && candidate.enabled);

  /**
   * A fingerprint of *which* credential is in use, computed from vault identities and versions and never from a
   * value. Two observations with different fingerprints were made by different credentials and are not
   * comparable; one whose fingerprint has changed is stale by definition.
   */
  async function credentialKeyFor(connectionId: string, companyId: string, config: Record<string, unknown>): Promise<string> {
    const bindings = await deps.db
      .select({ key: companySecretBindings.key, configPath: companySecretBindings.configPath, selector: companySecretBindings.versionSelector, version: companySecrets.latestVersion, secretId: companySecrets.id })
      .from(companySecretBindings)
      .leftJoin(companySecrets, and(eq(companySecrets.companyId, companySecretBindings.companyId), eq(companySecrets.key, companySecretBindings.key)))
      .where(and(eq(companySecretBindings.companyId, companyId), eq(companySecretBindings.targetType, "tool_connection"), eq(companySecretBindings.targetId, connectionId)))
      .orderBy(asc(companySecretBindings.configPath));
    const oauth = config.oauth !== null && typeof config.oauth === "object" ? (config.oauth as Record<string, unknown>) : {};
    return createHash("sha256").update(JSON.stringify({ connectionId, bindings, connectedAt: oauth.connectedAt ?? null })).digest("hex");
  }

  /** Whether a sweep can run at all, and if not, which sentence the page should show. */
  async function availability(companyId: string, provider: AggregatorProvider): Promise<{ availability: ConnectorAppsAvailability; messageCode: ConnectorAppsMessageCode | null; connectionId: string | null }> {
    const connection = await aggregatorConnection(companyId, provider);
    if (!connection) return { availability: "not_configured", messageCode: "no_account", connectionId: null };
    if (connection.status !== "active") return { availability: "disabled", messageCode: "account_disabled", connectionId: connection.id };
    /**
     * Arcade's own account list is not on its MCP endpoint. Arcade's REST admin API serves it
     * (`/v1/admin/user_connections`) with a *project* API key, which is a second credential an OAuth sign-in
     * never produces — so an operator who connected Arcade the recommended way has nothing to sweep with. The
     * honest answer is to say so rather than to sweep by calling each toolkit's `ManageAuthorization`, which
     * would start 101 real authorizations to find out whether any had already happened.
     */
    if (provider === "arcade") return { availability: "setup_required", messageCode: "arcade_needs_project_key", connectionId: connection.id };
    const catalog = await deps.toolConnections.listCatalog(companyId, connection.id);
    if (!catalog.some((entry) => entry.toolName === COMPOSIO_MANAGE)) return { availability: "unsupported", messageCode: "no_management_tool", connectionId: connection.id };
    return { availability: "available", messageCode: null, connectionId: connection.id };
  }

  async function readSync(companyId: string, connectionId: string, userId: string, credentialKey: string) {
    const [row] = await deps.db
      .select()
      .from(connectorAppSyncs)
      .where(and(eq(connectorAppSyncs.companyId, companyId), eq(connectorAppSyncs.connectionId, connectionId), eq(connectorAppSyncs.userId, userId), eq(connectorAppSyncs.credentialKey, credentialKey)));
    return row ?? null;
  }

  async function state(companyId: string, provider: AggregatorProvider, userId: string): Promise<ConnectorAppSyncState> {
    const where = await availability(companyId, provider);
    const idle = { status: "never" as const, checked: 0, total: toolkitsFor(provider).length, failed: 0, lastCompletedAt: null, stale: true };
    if (!where.connectionId || where.availability !== "available") {
      return { provider, availability: where.availability, messageCode: where.messageCode, ...idle, connectedCount: 0 };
    }
    const connection = (await deps.toolConnections.listConnections(companyId)).find((candidate) => candidate.id === where.connectionId)!;
    const credentialKey = await credentialKeyFor(connection.id, companyId, connection.config);
    const row = await readSync(companyId, connection.id, userId, credentialKey);
    const [counted] = await deps.db
      .select({ count: sql<number>`count(*)::int` })
      .from(connectorAppSnapshots)
      .where(and(eq(connectorAppSnapshots.companyId, companyId), eq(connectorAppSnapshots.connectionId, connection.id), eq(connectorAppSnapshots.userId, userId), eq(connectorAppSnapshots.status, "connected")));
    return {
      provider,
      availability: where.availability,
      messageCode: where.messageCode,
      status: (row?.status ?? "never") as ConnectorAppSyncStatus,
      checked: row?.checked ?? 0,
      total: row?.total ?? toolkitsFor(provider).length,
      failed: row?.failed ?? 0,
      lastCompletedAt: row?.lastCompletedAt?.toISOString() ?? null,
      // What the page needs in order to say "checked 20 minutes ago" versus "check again".
      stale: !row?.lastCompletedAt || Date.now() - row.lastCompletedAt.getTime() > TTL_MS,
      connectedCount: counted?.count ?? 0,
    };
  }

  /** One batch: ask about 32 toolkits in a single call, then write one row per toolkit. Returns how many could not be read. */
  async function sweepBatch(input: { companyId: string; connectionId: string; userId: string; credentialKey: string; toolkits: string[] }): Promise<number> {
    const checkedAt = new Date();
    const credentials = await deps.secrets.resolveForTool({ companyId: input.companyId, connectionId: input.connectionId, agentId: null, runId: null, taskId: null });
    if (!credentials.ok) throw new Error("credential_unavailable");
    let session = null as Awaited<ReturnType<typeof deps.toolConnections.openCallSession>> | null;
    let response: unknown;
    try {
      session = await deps.toolConnections.openCallSession(input.companyId, input.connectionId, credentials.values);
      response = await session.callTool(COMPOSIO_MANAGE, { toolkits: input.toolkits.map((name) => ({ name, action: "list" })) });
    } finally {
      if (session) await session.close().catch(() => undefined);
    }

    const payloads = payloadsOf(response);
    // Serialised once for the whole batch rather than once per toolkit: 32 toolkits against 48 batches would
    // otherwise be fifteen hundred stringifications of the same payloads.
    const serialised = payloads.map((payload) => JSON.stringify(payload).toLowerCase());
    let failed = 0;
    for (const toolkit of input.toolkits) {
      const accounts: ConnectorAppAccount[] = accountsOf(payloads, toolkit);
      const connected = isConnected(payloads, toolkit);
      /**
       * A toolkit the answer says nothing about is a *failed* check, not a disconnection. Composio answers a
       * 32-toolkit batch with the ones it recognised; the rest got no answer, and recording "not connected"
       * for those would be inventing an observation.
       */
      if (!connected && accounts.length === 0 && !mentions(serialised, toolkit)) {
        failed += 1;
        continue;
      }
      await upsertSnapshot({ ...input, toolkit, accounts, status: connected ? "connected" : "not_connected", checkedAt });
    }
    return failed;
  }

  /**
   * Whether the answer said anything at all about this toolkit — the difference between "no" and "no answer".
   *
   * The quotes are the whole of the precision here. JSON renders a toolkit as `"slack":` where it is a key and
   * `"slack"` where it is a value, so searching for the quoted name matches both and matches neither `slackbot`
   * nor `slack_sheets`. A bare substring test would have read Composio's answer about `slackbot` as an answer
   * about `slack`, and recorded "not connected" against a Slack account that was live.
   */
  function mentions(serialised: string[], toolkit: string): boolean {
    const needle = `"${toolkit.toLowerCase()}"`;
    return serialised.some((payload) => payload.includes(needle));
  }

  async function upsertSnapshot(input: { companyId: string; connectionId: string; userId: string; credentialKey: string; toolkit: string; accounts: ConnectorAppAccount[]; status: "connected" | "not_connected"; checkedAt: Date }) {
    await deps.db
      .insert(connectorAppSnapshots)
      .values({ id: newId(), companyId: input.companyId, connectionId: input.connectionId, userId: input.userId, credentialKey: input.credentialKey, toolkit: input.toolkit, status: input.status, accounts: input.accounts, checkedAt: input.checkedAt, errorAt: null })
      .onConflictDoUpdate({
        target: [connectorAppSnapshots.companyId, connectorAppSnapshots.connectionId, connectorAppSnapshots.userId, connectorAppSnapshots.toolkit],
        set: { status: input.status, accounts: input.accounts, credentialKey: input.credentialKey, checkedAt: input.checkedAt, errorAt: null },
        // A slow batch that lands after a newer one must not overwrite the newer observation.
        setWhere: lte(connectorAppSnapshots.checkedAt, input.checkedAt),
      });
  }

  /** Stamp, never delete: the observation stays and the page shows it as stale rather than as a disconnection. */
  async function markStale(companyId: string, connectionId: string, userId: string, credentialKey: string, startedAt: Date) {
    await deps.db
      .update(connectorAppSnapshots)
      .set({ errorAt: new Date() })
      .where(and(eq(connectorAppSnapshots.companyId, companyId), eq(connectorAppSnapshots.connectionId, connectionId), eq(connectorAppSnapshots.userId, userId), eq(connectorAppSnapshots.credentialKey, credentialKey), lte(connectorAppSnapshots.checkedAt, startedAt)));
  }

  return {
    state,

    async accounts(companyId: string, userId: string): Promise<InstalledServiceAccount[]> {
      const connections = await deps.toolConnections.listConnections(companyId);
      const rows = await deps.db.select().from(connectorAppSnapshots)
        .where(and(eq(connectorAppSnapshots.companyId, companyId), eq(connectorAppSnapshots.userId, userId)))
        .orderBy(asc(connectorAppSnapshots.toolkit));
      const inventory: InstalledServiceAccount[] = [];
      for (const connection of connections) {
        if (connection.config.customMcp === true && connection.enabled) {
          inventory.push({ connectionId: connection.id, identity: connection.applicationKey, name: connection.name, provider: "direct", account: null, checkedAt: connection.healthCheckedAt ?? connection.createdAt });
          continue;
        }
        const provider = connection.applicationKey;
        if (provider !== "composio" && provider !== "arcade") continue;
        const snapshots = rows.filter(row => row.connectionId === connection.id);
        if (!snapshots.length) continue;
        const key = await credentialKeyFor(connection.id, companyId, connection.config);
        const definitions = new Map((catalogue as { connectors: ConnectorDefinition[] }).connectors
          .map(definition => [definition.toolkits[provider]?.toLowerCase(), definition]));
        for (const snapshot of snapshots) {
          if (snapshot.credentialKey !== key) continue;
          const definition = definitions.get(snapshot.toolkit.toLowerCase());
          const accounts = snapshot.accounts.length ? snapshot.accounts : snapshot.status === "connected" ? [null] : [];
          for (const account of accounts) inventory.push({
            connectionId: connection.id, identity: definition?.identity ?? snapshot.toolkit,
            name: definition?.name ?? snapshot.toolkit, provider, account,
            checkedAt: snapshot.checkedAt.toISOString(),
          });
        }
      }
      return inventory;
    },

    /** Lets a test — and a clean shutdown — wait for a sweep a request did not wait on. */
    async settle(): Promise<void> {
      await Promise.allSettled([...running.values()]);
    },

    /**
     * Start a sweep, and answer with the state rather than the result.
     *
     * It returns immediately because a full sweep is forty-eight round trips: the page watches `checked` of
     * `total` and the cards fill in as rows land. `force` is the operator pressing "Check again" — without it a
     * sweep that finished inside the TTL is a no-op, so opening the page does not re-ask Composio about fifteen
     * hundred services.
     */
    async sync(companyId: string, provider: AggregatorProvider, userId: string, force = false): Promise<ConnectorAppSyncState> {
      if (!(await findCompanyById(deps.db, companyId))) throw new NotFoundError("Organization not found", { companyId });
      const where = await availability(companyId, provider);
      if (where.availability !== "available" || !where.connectionId) return state(companyId, provider, userId);

      const connection = (await deps.toolConnections.listConnections(companyId)).find((candidate) => candidate.id === where.connectionId)!;
      const credentialKey = await credentialKeyFor(connection.id, companyId, connection.config);
      const toolkits = [...toolkitsFor(provider)];
      const leaseId = randomUUID();
      const startedAt = new Date();

      // One statement decides whether this request owns the sweep: it wins only if no live lease exists and
      // (unless forced) no completed sweep is still current. Two operators pressing the button at once produce
      // one sweep, because the second one's update matches nothing.
      /** No live lease: either the row says it is not sweeping, or its sweep stopped touching the lease. */
      const abandoned = or(ne(connectorAppSyncs.status, "syncing"), lt(connectorAppSyncs.updatedAt, new Date(Date.now() - LEASE_MS)));
      /** And, unless forced, nothing current to reuse. */
      const notCurrent = or(ne(connectorAppSyncs.status, "ready"), isNull(connectorAppSyncs.lastCompletedAt), lt(connectorAppSyncs.lastCompletedAt, new Date(Date.now() - TTL_MS)));
      const [lease] = await deps.db
        .insert(connectorAppSyncs)
        .values({ id: newId(), companyId, connectionId: connection.id, userId, credentialKey, leaseId, status: "syncing", checked: 0, total: toolkits.length, failed: 0, updatedAt: startedAt })
        .onConflictDoUpdate({
          target: [connectorAppSyncs.companyId, connectorAppSyncs.connectionId, connectorAppSyncs.userId, connectorAppSyncs.credentialKey],
          set: { leaseId, status: "syncing", checked: 0, total: toolkits.length, failed: 0, updatedAt: startedAt },
          // `and`/`or` are typed as possibly-undefined for the empty-argument case; neither is empty here.
          setWhere: (force ? abandoned : and(abandoned, notCurrent)) ?? sql`true`,
        })
        .returning({ id: connectorAppSyncs.id });

      if (lease) {
        /** Every write checks the lease it still holds; a sweep that has been taken over stops instead of writing. */
        const hold = async (values: Partial<typeof connectorAppSyncs.$inferInsert>) => {
          const held = await deps.db
            .update(connectorAppSyncs)
            .set({ ...values, updatedAt: new Date() })
            .where(and(eq(connectorAppSyncs.id, lease.id), eq(connectorAppSyncs.leaseId, leaseId)))
            .returning({ id: connectorAppSyncs.id });
          if (held.length === 0) throw new Error("lease_lost");
        };

        const job = (async () => {
          let failed = 0;
          try {
            for (let start = 0; start < toolkits.length; start += BATCH) {
              if (Date.now() - startedAt.getTime() > LEASE_MS) throw new Error("deadline_exceeded");
              const batch = toolkits.slice(start, start + BATCH);
              await hold({});
              failed += await sweepBatch({ companyId, connectionId: connection.id, userId, credentialKey, toolkits: batch });
              await hold({ checked: start + batch.length, failed });
            }
            await hold({ status: failed > 0 ? "error" : "ready", failed, lastCompletedAt: new Date() });
          } catch (error) {
            const code = error instanceof Error && (error.message === "lease_lost" || error.message === "deadline_exceeded" || error.message === "credential_unavailable") ? error.message : classifyProbeFailure(error);
            deps.log.warn("connector account sweep did not finish", { companyId, provider, code });
            // A sweep this one did not own must not touch its successor's rows or its lease.
            if (code === "lease_lost") return;
            await markStale(companyId, connection.id, userId, credentialKey, startedAt).catch(() => undefined);
            await hold({ status: "error", failed }).catch(() => undefined);
          }
        })();
        running.set(leaseId, job);
        void job.finally(() => running.delete(leaseId));
      }

      return state(companyId, provider, userId);
    },

    /**
     * Ask the aggregator now about a few toolkits, in one call, and write what it says.
     *
     * The connect task calls it on each load, so a tool the organization authorized elsewhere shows as connected
     * without a Connect click. A toolkit checked in the last `maxAgeMs` is not asked again. A failed check writes
     * nothing and is logged: the task then shows what the last check saw.
     */
    async checkToolkits(companyId: string, provider: AggregatorProvider, userId: string, toolkits: string[], maxAgeMs = 15_000): Promise<void> {
      if (toolkits.length === 0) return;
      const where = await availability(companyId, provider);
      if (where.availability !== "available" || !where.connectionId) return;
      const connection = (await deps.toolConnections.listConnections(companyId)).find((candidate) => candidate.id === where.connectionId)!;
      const credentialKey = await credentialKeyFor(connection.id, companyId, connection.config);
      const recent = await deps.db
        .select({ toolkit: connectorAppSnapshots.toolkit })
        .from(connectorAppSnapshots)
        .where(and(eq(connectorAppSnapshots.companyId, companyId), eq(connectorAppSnapshots.connectionId, connection.id), eq(connectorAppSnapshots.userId, userId), eq(connectorAppSnapshots.credentialKey, credentialKey), gt(connectorAppSnapshots.checkedAt, new Date(Date.now() - maxAgeMs))));
      const fresh = new Set(recent.map((row) => row.toolkit.toLowerCase()));
      const ask = toolkits.filter((toolkit) => !fresh.has(toolkit.toLowerCase()));
      if (ask.length === 0) return;
      try {
        await sweepBatch({ companyId, connectionId: connection.id, userId, credentialKey, toolkits: ask });
      } catch (error) {
        deps.log.warn("connector check did not finish", { companyId, provider, code: error instanceof Error && error.message === "credential_unavailable" ? error.message : classifyProbeFailure(error) });
      }
    },

    /**
     * Record what a single-toolkit check saw, so authorizing one service updates its card without a sweep.
     *
     * Called from the connect and status paths, which already have the answer in hand: not recording it would
     * mean an operator authorizes Slack, watches the dialog say "connected", closes it, and sees a card that
     * says nothing until the next sweep.
     */
    async record(companyId: string, provider: AggregatorProvider, userId: string, toolkit: string, status: "connected" | "not_connected", accounts: ConnectorAppAccount[]): Promise<void> {
      const connection = await aggregatorConnection(companyId, provider);
      if (!connection) return;
      const credentialKey = await credentialKeyFor(connection.id, companyId, connection.config);
      await upsertSnapshot({ companyId, connectionId: connection.id, userId, credentialKey, toolkit, accounts, status, checkedAt: new Date() });
    },

    /**
     * Every service this company has authorized, as catalogue identities.
     *
     * The browse page's one read. Scoped to the acting operator because a snapshot is an observation made by
     * *their* credential — see the schema comment: today there is one operator, and when there are more this
     * does not quietly show one person's authorizations to everybody.
     */
    async connectedToolkits(companyId: string, userId: string, provider?: AggregatorProvider): Promise<Set<string>> {
      const connection = provider ? await aggregatorConnection(companyId, provider) : undefined;
      if (provider && !connection) return new Set();
      const rows = await deps.db
        .select({ toolkit: connectorAppSnapshots.toolkit })
        .from(connectorAppSnapshots)
        .where(and(eq(connectorAppSnapshots.companyId, companyId), eq(connectorAppSnapshots.userId, userId), connection ? eq(connectorAppSnapshots.connectionId, connection.id) : undefined, eq(connectorAppSnapshots.status, "connected")));
      return new Set(rows.map((row) => row.toolkit.toLowerCase()));
    },
  };
}

export type ConnectorAppsService = ReturnType<typeof createConnectorAppsService>;
