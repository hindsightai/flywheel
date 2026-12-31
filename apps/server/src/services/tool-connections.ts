import { isDeepStrictEqual } from "node:util";
import { and, eq, exists, sql } from "drizzle-orm";
import { companySecretBindings, companySecrets, connectorScopes, connectorScopeTeams, toolConnections, newId, type Executor, type Tx } from "@hindsightai/db";
import { connectorIdentity, classifyRisk, type Actor, type ConnectionGrant, type ConnectionGrantCreate, type ConnectionGrantDelegationCreate, type ToolApplication, type ToolApplicationCreate, type ToolCatalogEntry, type ToolCatalogEntryStatus, type ToolCatalogRefresh, type ToolConnection, type ToolConnectionCreate, type ToolConnectionPatch, type ToolRiskLevel } from "@hindsightai/shared";
import { toolVersionHash } from "../crypto/tool-hashes";
import { ConflictError, DomainError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { McpConnector, McpSession, McpToolDescriptor } from "../mcp/client";
import { findAgent } from "../repos/agents";
import { findCompanyById } from "../repos/companies";
import { insertAuditEvent } from "../repos/tool-audit-events";
import * as applications from "../repos/tool-applications";
import * as catalog from "../repos/tool-catalog-entries";
import * as connections from "../repos/tool-connections";
import type { SecretsService } from "./secrets";
import type { SlotCaller, ToolRuntimeService } from "./tool-runtime";
import { ELEVENLABS_TOOLS, elevenLabsSession, matchesElevenLabs, probeElevenLabs } from "./elevenlabs";
import type { TrustService } from "./trust";

export interface ToolConnectionsDeps {
  db: Executor;
  log: Logger;
  /** `resolveForTool` for the credential a session is opened with, `keys` to answer "is it even in the vault". */
  secrets: Pick<SecretsService, "resolveForTool" | "keys" | "unbind">;
  /** The one gate P4 will replace with the sandbox: a reviewed agent is not handed a tool that writes. */
  trust: Pick<TrustService, "assertCanBindConnection">;
  /** The connector seam. The app chooses it once; the tests hand over an in-process fake. */
  connector: McpConnector;
  elevenLabsFetch?: typeof fetch | undefined;
  /** P6b W13: a session backed by a plugin's worker, for connections whose transport is `plugin`. */
  pluginSessions?: { open(companyId: string, pluginKey: string, caller: SlotCaller): Promise<McpSession> } | undefined;
  /**
   * P5b close: the `OAuthClientProvider` a session on an `oauth` connection is opened with, over the vault keys
   * the sign-in wrote. Null for every other kind of connection, and absent where nothing can sign in (tests).
   */
  oauthProvider?: ((row: { id: string; companyId: string; authKind: string; config: Record<string, unknown> }) => OAuthClientProvider | null) | undefined;
  /**
   * Browsers: a connection to the hosted-browser provider is answered by the browser service rather than by a
   * connector — its tools are this server's own, executed here, on the key the vault resolved for the session.
   * The route goes *through* the policy like every other connection's, so the catalogue, the profile, the
   * approvals and the audit row all apply. Also told before a connection's credential goes, so no browser keeps
   * driving on a key that has been removed.
   */
  browserSessions?: { matches(row: connections.ToolConnectionRow): boolean; open(row: connections.ToolConnectionRow, credentials: Record<string, string>, caller: SlotCaller): McpSession; stopAllFor(companyId: string, connectionId: string): Promise<void> } | undefined;
  /**
   * Where a `local_stdio` connection's session comes from: a pooled child process, not a fresh spawn per call.
   * Only a type import, so there is no runtime cycle with the service that imports `sanitizeFailure` from here.
   */
  runtime: Pick<ToolRuntimeService, "session">;
}

/** The key is not patchable: it is the first half of every tool name the catalog has already stored. */
export interface ToolApplicationPatch {
  name?: string | undefined;
  description?: string | undefined;
  type?: ToolApplicationCreate["type"] | undefined;
  status?: ToolApplicationCreate["status"] | undefined;
}

/**
 * One callable tool as the profile and policy layers read it: the catalog row, the application key the decision
 * matches on, the connection's name for the one sentence a refusal carries, and when the row last changed shape
 * (which is not when it was last seen — see `touchLastSeen`).
 */
export interface CallableCatalogItem {
  entry: ToolCatalogEntry;
  applicationKey: string;
  connectionName: string;
  updatedAt: string;
}

/** Long enough for a slow catalog, short enough that a hung connection does not hold a request open. */
const SESSION_TIMEOUT_MS = 20_000;

/** A refresh or a health check is the operator's doing: there is no agent whose boundary could narrow it. */
const NO_CALLER: SlotCaller = { agentId: null, runId: null, taskId: null };

/**
 * A URL can carry a token in its query string or its userinfo, and a failure message goes into the database, onto
 * a page, and back to the agent as the sentence it reads. So every message an upstream failure produces passes
 * through here first — the health check (Task 6) and the invocation path (Task 9) both.
 *
 * Four passes, in order: every URL loses its userinfo and its query string; everything after the first newline
 * goes, because a stack trace is not a sentence; the whole thing is capped; and any run of 32 or more opaque
 * characters left over is replaced, because a long token in an upstream error is the most likely way a credential
 * escapes and this is cheaper than hoping it does not.
 */
export function sanitizeFailure(message: string): string {
  return message
    .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s]*/gi, (match) => {
      try {
        const url = new URL(match);
        return `${url.protocol}//${url.host}${url.pathname}`;
      } catch {
        return "[url]";
      }
    })
    .split("\n")[0]!
    .trim()
    .slice(0, 300)
    .replace(/[A-Za-z0-9_-]{32,}/g, "***");
}

type ToolAnnotations = { readOnlyHint?: boolean; destructiveHint?: boolean };

/** The two hints the effect reads. Any other key a server sends is not stored. */
function annotationsOf(tool: McpToolDescriptor): ToolAnnotations {
  const out: ToolAnnotations = {};
  if (typeof tool.annotations?.readOnlyHint === "boolean") out.readOnlyHint = tool.annotations.readOnlyHint;
  if (typeof tool.annotations?.destructiveHint === "boolean") out.destructiveHint = tool.annotations.destructiveHint;
  return out;
}

const sameAnnotations = (a: ToolAnnotations | null, b: ToolAnnotations): boolean => a !== null && a.readOnlyHint === b.readOnlyHint && a.destructiveHint === b.destructiveHint;

export function createToolConnectionsService(deps: ToolConnectionsDeps) {
  const { db } = deps;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  const applicationView = (row: applications.ToolApplicationRow): ToolApplication => ({
    id: row.id,
    companyId: row.companyId,
    key: row.key,
    name: row.name,
    description: row.description,
    type: row.type as ToolApplication["type"],
    status: row.status as ToolApplication["status"],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });

  const connectionView = (view: connections.ToolConnectionView): ToolConnection => ({
    id: view.row.id,
    companyId: view.row.companyId,
    applicationId: view.row.applicationId,
    applicationKey: view.applicationKey,
    name: view.row.name,
    description: view.row.description,
    transport: view.row.transport as ToolConnection["transport"],
    authKind: view.row.authKind as ToolConnection["authKind"],
    credentialPolicy: view.row.credentialPolicy as ToolConnection["credentialPolicy"],
    status: view.row.status as ToolConnection["status"],
    enabled: view.row.enabled,
    config: view.row.config,
    credentialKeys: view.row.credentialKeys,
    stdioTemplateKey: view.row.stdioTemplateKey,
    health: view.row.health as ToolConnection["health"],
    healthMessage: view.row.healthMessage,
    healthCheckedAt: view.row.healthCheckedAt?.toISOString() ?? null,
    catalogRefreshedAt: view.row.catalogRefreshedAt?.toISOString() ?? null,
    toolCount: view.toolCount,
    createdAt: view.row.createdAt.toISOString(),
    updatedAt: view.row.updatedAt.toISOString(),
  });

  const entryView = (row: catalog.ToolCatalogEntryRow): ToolCatalogEntry => ({
    id: row.id,
    companyId: row.companyId,
    connectionId: row.connectionId,
    name: row.name,
    toolName: row.toolName,
    title: row.title,
    description: row.description,
    inputSchema: row.inputSchema,
    riskLevel: row.riskLevel,
    ...(row.annotations?.readOnlyHint !== undefined ? { readOnlyHint: row.annotations.readOnlyHint } : {}),
    status: row.status as ToolCatalogEntryStatus,
    versionHash: row.versionHash,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    quarantineReason: row.quarantineReason,
  });

  const grantView = (row: connections.ConnectionGrantRow): ConnectionGrant => ({
    id: row.id,
    companyId: row.companyId,
    connectionId: row.connectionId,
    kind: row.kind as ConnectionGrant["kind"],
    agentId: row.agentId,
    status: row.status as ConnectionGrant["status"],
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  });

  async function requireApplication(companyId: string, id: string): Promise<applications.ToolApplicationRow> {
    const row = await applications.findApplication(db, companyId, id);
    if (!row) throw new NotFoundError("Application not found", { applicationId: id });
    return row;
  }

  async function requireConnection(companyId: string, id: string): Promise<connections.ToolConnectionView> {
    const view = await connections.findConnection(db, companyId, id);
    if (!view) throw new NotFoundError("Connection not found", { connectionId: id });
    return view;
  }

  /** Every credential key the connection names that the vault has nothing behind. The honest health answer. */
  async function missingCredentialKeys(companyId: string, row: connections.ToolConnectionRow): Promise<string[]> {
    if (row.credentialKeys.length === 0) return [];
    const held = await deps.secrets.keys(companyId);
    return row.credentialKeys.filter((key) => !held.includes(key));
  }

  async function setHealth(companyId: string, connectionId: string, health: ToolConnection["health"], message: string | null): Promise<void> {
    await connections.updateConnection(db, companyId, connectionId, { health, healthMessage: message, healthCheckedAt: new Date() });
  }

  /**
   * The only place the connector is called. The `__connectionId` line is test-only plumbing: `McpConnector`'s
   * signature deliberately says nothing about connections, so the fake reads the id back off the config to know
   * which connection it is standing in for. `defaultConnector` reads only `config.url` and ignores it.
   */
  async function openSession(applicationKey: string, row: connections.ToolConnectionRow, credentials: Record<string, string>, caller: SlotCaller = NO_CALLER): Promise<McpSession> {
    // A local server is a child process, and a child process is a slot: it is started once, reused, and reaped.
    // What comes back is a lease, so the `finally { session.close() }` every caller writes releases it rather
    // than killing a process the next call would have reused.
    if (row.transport === "local_stdio") return deps.runtime.session({ companyId: row.companyId, connection: row, credentials, caller });
    /**
     * P6b W13: a plugin's tools. The session is the plugin's worker, so the call goes through this same path
     * — the policy, the approval, the audit row and the deadline — and the only thing a plugin adds is where
     * the tool runs. Routed *through* the policy, never around it.
     */
    if (row.transport === "plugin") {
      if (!deps.pluginSessions) throw new ConflictError("This instance has no plugin host", { connectionId: row.id });
      return deps.pluginSessions.open(row.companyId, String(row.config.pluginKey ?? ""), caller);
    }
    if (matchesElevenLabs(applicationKey, row)) return elevenLabsSession(credentials, deps.elevenLabsFetch);
    if (applicationKey === "elevenlabs" && row.transport === "rest_api" && row.config.method === "api_key") {
      throw new ConflictError("The direct ElevenLabs account has an invalid configuration.");
    }
    if (deps.browserSessions?.matches(row)) return deps.browserSessions.open(row, credentials, caller);
    const authProvider = deps.oauthProvider?.(row) ?? undefined;
    const session = await deps.connector({
      transport: row.transport as "mcp_http" | "local_stdio" | "rest_api",
      config: { ...row.config, __connectionId: row.id },
      credentials,
      ...(authProvider ? { authProvider } : {}),
      ...(row.config.customMcp === true && authProvider ? {
        onScopeChallenge: async (operation: string, scope: string) => {
          if (!Array.isArray(row.config.selectedOperations) || !row.config.selectedOperations.includes(operation)) return;
          const challenge = JSON.stringify({ operation, scope });
          await db.update(toolConnections).set({ config: sql`jsonb_set(${toolConnections.config}, '{scopeChallenge}', ${challenge}::jsonb)` })
            .where(and(eq(toolConnections.id, row.id), eq(toolConnections.companyId, row.companyId), sql`${toolConnections.config}->>'oauthGeneration' = ${String(row.config.oauthGeneration)}`));
        },
      } : {}),
      signal: AbortSignal.timeout(SESSION_TIMEOUT_MS),
    });
    if (row.config.customMcp === true && authProvider && typeof row.config.oauthGeneration === "string") {
      session.oauthGeneration = row.config.oauthGeneration;
    }
    return session;
  }

  /**
   * What one tool becomes: the harness-facing name, the derived effect, the annotations it was derived from, and the
   * hash a trust rule pins. A tool with no annotations gets `{}`, so a refreshed row never has null.
   */
  function describe(applicationKey: string, tool: McpToolDescriptor): { name: string; toolName: string; description: string; inputSchema: Record<string, unknown>; riskLevel: ToolRiskLevel; annotations: ToolAnnotations; versionHash: string } {
    return {
      name: `${applicationKey}__${tool.name}`,
      toolName: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      riskLevel: classifyRisk(tool),
      annotations: annotationsOf(tool),
      versionHash: toolVersionHash({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema }),
    };
  }

  async function persistCatalog(executor: Executor, companyId: string, connection: connections.ToolConnectionView, tools: McpToolDescriptor[]): Promise<ToolCatalogRefresh> {
    const connectionId = connection.row.id;
    const localElevenLabs = matchesElevenLabs(connection.applicationKey, connection.row);
    const existing = await catalog.listEntries(executor, companyId, { connectionId, status: "all" });
    const byToolName = new Map(existing.map((row) => [row.toolName, row]));
    const now = new Date();
    let added = 0;
    let changed = 0;
    const seenAgain: string[] = [];
    for (const tool of tools) {
      const described = describe(connection.applicationKey, tool);
      const row = byToolName.get(tool.name);
      // A new label can make a policy with a `riskLevel` selector stop matching. The event lets Part C show it.
      if (row && row.riskLevel !== described.riskLevel) {
        await insertAuditEvent(executor, { id: newId(), companyId, type: "label_changed", outcome: "success", connectionId, toolName: tool.name, details: { catalogEntryId: row.id, from: row.riskLevel, to: described.riskLevel } });
      }
      if (!row) {
        await catalog.insertEntry(executor, {
          id: newId(),
          companyId,
          connectionId,
          name: described.name,
          toolName: described.toolName,
          title: tool.name,
          description: described.description,
          inputSchema: described.inputSchema,
          riskLevel: described.riskLevel,
          annotations: described.annotations,
          status: "active",
          versionHash: described.versionHash,
          lastSeenAt: now,
        });
        added += 1;
        continue;
      }
      const reviewedCustom = connection.row.config.customMcp === true;
      const changedEffect = row.riskLevel !== described.riskLevel || !sameAnnotations(row.annotations ?? null, described.annotations);
      if (row.versionHash !== described.versionHash || row.status === "removed" || (reviewedCustom && changedEffect)) {
        // A changed tool is sent back through the review. Its label is derived again, as on every pass.
        await catalog.updateEntry(executor, companyId, row.id, {
          name: described.name,
          description: described.description,
          inputSchema: described.inputSchema,
          riskLevel: described.riskLevel,
          annotations: described.annotations,
          status: localElevenLabs && (row.status === "disabled" || row.status === "quarantined") ? row.status : reviewedCustom ? "quarantined" : "active",
          ...(reviewedCustom ? { quarantineReason: "This operation changed after the account was reviewed." } : {}),
          versionHash: described.versionHash,
          lastSeenAt: now,
          reviewedAt: null,
        });
        changed += 1;
        continue;
      }
      // Unchanged: `lastSeenAt` moves and `updatedAt` does not, so the new-tools review (Task 7) can tell a row
      // that is new or has changed shape from one that was merely seen again.
      seenAgain.push(row.id);
      // The label is derived on every pass, so a corrected annotation or verb list reaches a row with the same hash.
      // The hash does not read the annotations. The refresh writes no permission row (decision 4 of the plan).
      if (row.riskLevel !== described.riskLevel || !sameAnnotations(row.annotations ?? null, described.annotations)) {
        await catalog.rederiveEffect(executor, companyId, row.id, { riskLevel: described.riskLevel, annotations: described.annotations });
      }
    }
    await catalog.touchLastSeen(executor, companyId, seenAgain, now);
    const removed = await catalog.markRemoved(
      executor,
      companyId,
      connectionId,
      tools.map((t) => t.name),
    );
    await connections.updateConnection(executor, companyId, connectionId, { catalogRefreshedAt: now, ...(!localElevenLabs && { health: "healthy", healthMessage: null, healthCheckedAt: now }) });
    const total = await catalog.countActiveEntries(executor, companyId, connectionId);
    await insertAuditEvent(executor, { id: newId(), companyId, type: "catalog_refreshed", outcome: "success", connectionId, details: { added, changed, removed, total } });
    deps.log.info("tool catalog refreshed", { companyId, connectionId, added, changed, removed, total });
    return { added, changed, removed, total };
  }

  async function publishElevenLabsCatalog(companyId: string, connectionId: string, tx: Executor) {
    await tx.select({ id: toolConnections.id }).from(toolConnections).where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, connectionId))).for("update");
    const connection = await connections.findConnection(tx, companyId, connectionId);
    if (!connection || !matchesElevenLabs(connection.applicationKey, connection.row)) throw new ConflictError("The ElevenLabs account changed during setup.");
    return persistCatalog(tx, companyId, connection, ELEVENLABS_TOOLS);
  }

  /** Record the account check only while the bound header still selects the key version that answered. */
  async function checkElevenLabs(companyId: string, connection: connections.ToolConnectionView) {
    const row = connection.row;
    const binding = db.select({ id: companySecretBindings.id, key: companySecretBindings.key, version: companySecrets.latestVersion, secretId: sql<string>`${companySecrets.id}`.as("secret_id") })
      .from(companySecretBindings).innerJoin(companySecrets, and(eq(companySecrets.companyId, companyId), eq(companySecrets.key, companySecretBindings.key), eq(companySecrets.scope, "company")))
      .where(and(eq(companySecretBindings.companyId, companyId), eq(companySecretBindings.targetType, "tool_connection"),
        eq(companySecretBindings.targetId, row.id), eq(companySecretBindings.configPath, "headers.xi-api-key"),
        eq(companySecretBindings.scope, "company"), eq(companySecretBindings.versionSelector, "latest"))).as("bound_header");
    const [before] = await db.select().from(binding);
    const sameAccount = and(eq(toolConnections.id, row.id), eq(toolConnections.companyId, companyId), eq(toolConnections.config, row.config));
    if (!before) {
      await db.update(toolConnections).set({ health: "missing_secret", healthMessage: "Bind the ElevenLabs API key to check this account.", healthCheckedAt: new Date() })
        .where(and(sameAccount, sql`not exists (${db.select().from(binding)})`));
      return;
    }
    const credentials = await deps.secrets.resolveForTool({ companyId, connectionId: row.id, agentId: null, runId: null, taskId: null }, db);
    const key = credentials.values["headers.xi-api-key"];
    if (credentials.versions[before.key] !== before.version || !credentials.ok || !key) return;
    const checked = await probeElevenLabs(key, deps.elevenLabsFetch);
    const health = checked.status === "connected" ? "healthy" : checked.status === "key_rejected" ? "failed" : "degraded";
    const sameHeader = db.select().from(binding).where(and(eq(binding.id, before.id), eq(binding.secretId, before.secretId), eq(binding.version, before.version)));
    await db.update(toolConnections).set({ health, healthMessage: checked.message, healthCheckedAt: new Date(), updatedAt: new Date(),
      config: { ...row.config, elevenLabsAccountCheck: { status: checked.status, key: before.key, version: before.version, secretId: before.secretId } } })
      .where(and(sameAccount, exists(sameHeader)));
  }

  const service = {
    publishElevenLabsCatalog,
    /** Read the new grant before it replaces the working grant, then publish its catalog and credential together. */
    async activateDirectOAuth(companyId: string, connectionId: string, generation: string, serverUrl: string, method: string) {
      const connection = await requireConnection(companyId, connectionId);
      const current = connection.row;
      if (current.config.url !== serverUrl || current.config.method !== method || current.authKind !== "oauth" ||
          current.transport !== "mcp_http" || current.config.customMcp === true || current.config.oauthExchange !== generation) {
        throw new ConflictError("The connection changed during sign-in");
      }
      const candidate = { ...current, config: { ...current.config, googleOAuthGrant: generation } };
      let session: McpSession | undefined;
      let tools: McpToolDescriptor[];
      try {
        session = await openSession(connection.applicationKey, candidate, {});
        tools = await session.listTools();
      } catch {
        throw new ConflictError("Google Workspace did not allow this account to list tools", { code: "connector_oauth_service_unavailable" });
      } finally {
        await session?.close().catch(() => undefined);
      }
      return db.transaction(async tx => {
        const [locked] = await tx.select().from(toolConnections).where(and(eq(toolConnections.id, connectionId), eq(toolConnections.companyId, companyId))).for("update");
        if (!locked || locked.config.oauthExchange !== generation || locked.config.url !== serverUrl || locked.config.method !== method ||
            locked.transport !== "mcp_http" || locked.authKind !== "oauth" || locked.config.customMcp === true) {
          throw new ConflictError("The connection changed during sign-in");
        }
        const config = { ...locked.config };
        delete config.oauthExchange;
        await connections.updateConnection(tx, companyId, connectionId, { config: { ...config, googleOAuthGrant: generation }, credentialKeys: [], enabled: true, status: "active" });
        await persistCatalog(tx, companyId, connection, tools);
        return locked.config.googleOAuthGrant;
      });
    },

    /** Publish exactly the previewed account and operations in the same transaction as its vault bindings. */
    async installCustomMcp(tx: Tx, companyId: string, input: {
      teamId?: string | undefined; bank?: { id: string; protocol: "mcp" | "rest" } | undefined; id: string; generation: string; previousGeneration?: string | undefined; name: string; origin: string; issuerOrigin?: string | undefined; oauthResource?: string | undefined; userId: string;
      authKind: "api_key" | "oauth" | "none"; credentialKeys: string[]; tools: McpToolDescriptor[];
    }) {
      const existingName = await connections.findConnectionByName(tx, companyId, input.name);
      if (existingName && existingName.id !== input.id) throw new ConflictError("An account already uses this name");
      const key = "mcp_" + input.id.replaceAll("-", "");
      const now = new Date();
      const config = { url: input.origin, customMcp: true, ...(input.bank && { bank: input.bank }), selectedOperations: input.tools.map(tool => tool.name), ...(input.issuerOrigin ? { issuerOrigin: input.issuerOrigin } : {}), ...(input.authKind === "oauth" ? { oauthGeneration: input.generation, oauthResource: input.oauthResource } : {}) };
      const account = { name: input.name, config, health: "healthy", healthCheckedAt: now, catalogRefreshedAt: now };
      const connectionId = input.id;
      if (input.previousGeneration) {
        const [prior] = await tx.select().from(toolConnections).where(and(eq(toolConnections.id, connectionId), eq(toolConnections.companyId, companyId))).for("update");
        if (!prior || prior.config.customMcp !== true || prior.config.oauthGeneration !== input.previousGeneration || prior.config.url !== input.origin || prior.config.issuerOrigin !== input.issuerOrigin || prior.config.oauthResource !== input.oauthResource) throw new ConflictError("The account changed during sign-in");
        await connections.updateConnection(tx, companyId, connectionId, account);
      } else {
        // Tool names are unique organization-wide, including tools from two accounts on the same endpoint.
        const application = await applications.insertApplication(tx, { id: newId(), companyId, key, name: input.name, type: "mcp_http" });
        await connections.insertConnection(tx, { id: connectionId, companyId, applicationId: application.id, transport: "mcp_http", authKind: input.authKind, credentialKeys: input.credentialKeys, enabled: true, status: "active", ...account });
      }
      if (input.teamId) {
        const identity = connectorIdentity(key);
        await tx.insert(connectorScopes).values({ companyId, connectionId, identity, scope: "teams" });
        await tx.insert(connectorScopeTeams).values({ companyId, connectionId, identity, teamId: input.teamId });
      }
      const priorTools = await catalog.listEntries(tx, companyId, { connectionId, status: "all" });
      const byName = new Map(priorTools.map(tool => [tool.toolName, tool]));
      for (const tool of input.tools) {
        const descriptor = describe(key, tool);
        const previous = byName.get(tool.name);
        if (previous) {
          await catalog.updateEntry(tx, companyId, previous.id, { ...descriptor, lastSeenAt: now, ...(previous.versionHash !== descriptor.versionHash ? { reviewedAt: null } : {}), ...(previous.status === "removed" ? { status: "active", reviewedAt: null } : {}) });
        } else {
          await catalog.insertEntry(tx, { id: newId(), companyId, connectionId, ...descriptor, title: tool.name, status: "active", lastSeenAt: now });
        }
      }
      await catalog.markRemoved(tx, companyId, connectionId, input.tools.map(tool => tool.name));
      await insertAuditEvent(tx, { id: newId(), companyId, connectionId, type: "connection_changed", outcome: "success", actorKind: "user", actorId: input.userId, details: { action: input.previousGeneration ? "reconnected" : "created" } });
      return connectionId;
    },

    // ---- Applications: a provider this company can configure connections of ----

    async listApplications(companyId: string): Promise<ToolApplication[]> {
      await requireCompany(companyId);
      return (await applications.listApplications(db, companyId)).map(applicationView);
    },

    async createApplication(companyId: string, input: ToolApplicationCreate): Promise<ToolApplication> {
      await requireCompany(companyId);
      if (await applications.findApplicationByKey(db, companyId, input.key)) throw new ConflictError("This organization already has an application with that key", { key: input.key });
      const row = await applications.insertApplication(db, {
        id: newId(),
        companyId,
        key: input.key,
        name: input.name,
        description: input.description,
        type: input.type,
        status: input.status,
      });
      deps.log.info("tool application created", { companyId, key: row.key });
      return applicationView(row);
    },

    async patchApplication(companyId: string, id: string, patch: ToolApplicationPatch): Promise<ToolApplication> {
      await requireApplication(companyId, id);
      // The key is the first half of every tool name the catalog has already stored, so it is not patchable here.
      const next: Partial<applications.NewToolApplicationRow> = {};
      if (patch.name !== undefined) next.name = patch.name;
      if (patch.description !== undefined) next.description = patch.description;
      if (patch.type !== undefined) next.type = patch.type;
      if (patch.status !== undefined) next.status = patch.status;
      const row = await applications.updateApplication(db, companyId, id, next);
      if (!row) throw new NotFoundError("Application not found", { applicationId: id });
      return applicationView(row);
    },

    /** Refused while a connection still uses it, and the refusal says how many, so the operator knows what to look at. */
    async deleteApplication(companyId: string, id: string): Promise<void> {
      await requireApplication(companyId, id);
      const used = await connections.countConnectionsForApplication(db, companyId, id);
      if (used > 0) throw new ConflictError("Something still uses this application", { connections: used });
      await applications.deleteApplication(db, companyId, id);
      deps.log.info("tool application deleted", { companyId, applicationId: id });
    },

    // ---- Connections: one configured instance of an application ----

    async listConnections(companyId: string): Promise<ToolConnection[]> {
      await requireCompany(companyId);
      return (await connections.listConnections(db, companyId)).map(connectionView);
    },

    async getConnection(companyId: string, id: string): Promise<ToolConnection> {
      await requireCompany(companyId);
      return connectionView(await requireConnection(companyId, id));
    },

    /**
     * A connection is created as a draft and disabled: nothing can call it until its catalog has been read and the
     * operator has turned it on. Nothing in the request body can carry a value — `credentialKeys` names vault
     * keys, and an unknown field (a pasted token, say) is dropped by the schema before it reaches here.
     */
    async createConnection(companyId: string, input: ToolConnectionCreate): Promise<ToolConnection> {
      await requireCompany(companyId);
      const application = await requireApplication(companyId, input.applicationId);
      if (input.config.elevenLabsAccountCheck !== undefined) throw new ValidationError("Account verification requires a provider check.");
      if (input.transport === "local_stdio" && !input.stdioTemplateKey) {
        throw new ValidationError("Request validation failed", { fields: [{ path: "stdioTemplateKey", message: "A local tool server needs a command template to start from" }] });
      }
      if (await connections.findConnectionByName(db, companyId, input.name)) throw new ConflictError("This organization already has a connection with that name", { name: input.name });
      const row = await connections.insertConnection(db, {
        id: newId(),
        companyId,
        applicationId: application.id,
        name: input.name,
        description: input.description,
        transport: input.transport,
        authKind: input.authKind,
        credentialPolicy: input.credentialPolicy,
        status: "draft",
        enabled: false,
        config: input.config,
        credentialKeys: input.credentialKeys,
        stdioTemplateKey: input.stdioTemplateKey,
      });
      await insertAuditEvent(db, { id: newId(), companyId, type: "connection_changed", outcome: "success", connectionId: row.id, details: { action: "created", name: row.name } });
      deps.log.info("tool connection created", { companyId, connectionId: row.id, transport: row.transport });
      return connectionView({ row, applicationKey: application.key, toolCount: 0 });
    },

    async patchConnection(companyId: string, id: string, patch: ToolConnectionPatch): Promise<ToolConnection> {
      const current = await requireConnection(companyId, id);
      const transport = patch.transport ?? current.row.transport;
      if (patch.config && !isDeepStrictEqual(patch.config.elevenLabsAccountCheck, current.row.config.elevenLabsAccountCheck)) {
        throw new ValidationError("Account verification requires a provider check.");
      }
      if (matchesElevenLabs(current.applicationKey, current.row)) {
        const candidate = { transport, authKind: patch.authKind ?? current.row.authKind, credentialPolicy: patch.credentialPolicy ?? current.row.credentialPolicy, config: patch.config ?? current.row.config };
        if ((patch.applicationId && patch.applicationId !== current.row.applicationId) || !matchesElevenLabs(current.applicationKey, candidate)) {
          throw new ValidationError("Use ElevenLabs account setup to change this connection.");
        }
      }
      if (current.row.config.customMcp === true && (patch.config !== undefined || patch.authKind !== undefined || patch.transport !== undefined || patch.applicationId !== undefined)) {
        throw new ValidationError("Use custom connection setup to change the reviewed endpoint or authentication");
      }
      const templateKey = patch.stdioTemplateKey !== undefined ? patch.stdioTemplateKey : current.row.stdioTemplateKey;
      if (transport === "local_stdio" && !templateKey) {
        throw new ValidationError("Request validation failed", { fields: [{ path: "stdioTemplateKey", message: "A local tool server needs a command template to start from" }] });
      }
      const next: Partial<connections.NewToolConnectionRow> = {};
      if (patch.name !== undefined) next.name = patch.name;
      if (patch.description !== undefined) next.description = patch.description;
      if (patch.transport !== undefined) next.transport = patch.transport;
      if (patch.authKind !== undefined) next.authKind = patch.authKind;
      if (patch.credentialPolicy !== undefined) next.credentialPolicy = patch.credentialPolicy;
      if (patch.config !== undefined) next.config = patch.config;
      if (patch.credentialKeys !== undefined) next.credentialKeys = patch.credentialKeys;
      if (patch.stdioTemplateKey !== undefined) next.stdioTemplateKey = patch.stdioTemplateKey;
      if (patch.enabled !== undefined) next.enabled = patch.enabled;
      if (patch.status !== undefined) next.status = patch.status;
      if (patch.applicationId !== undefined) next.applicationId = (await requireApplication(companyId, patch.applicationId)).id;
      const row = await connections.updateConnection(db, companyId, id, next);
      if (!row) throw new NotFoundError("Connection not found", { connectionId: id });
      await insertAuditEvent(db, { id: newId(), companyId, type: "connection_changed", outcome: "success", connectionId: id, details: { action: "updated", fields: Object.keys(next) } });
      return connectionView(await requireConnection(companyId, id));
    },

    /** The catalog entries, the grants and the delegations go with it; so do the secret bindings pointed at it. */
    async deleteConnection(companyId: string, id: string): Promise<void> {
      const row = await requireConnection(companyId, id);
      if (deps.browserSessions?.matches(row.row)) await deps.browserSessions.stopAllFor(companyId, id);
      await deps.secrets.unbind(companyId, { targetType: "tool_connection", targetId: id });
      await connections.deleteConnection(db, companyId, id);
      deps.log.info("tool connection deleted", { companyId, connectionId: id });
    },

    // ---- The catalog ----

    async listCatalog(companyId: string, connectionId: string, status: ToolCatalogEntryStatus | "all" = "active"): Promise<ToolCatalogEntry[]> {
      await requireConnection(companyId, connectionId);
      return (await catalog.listEntries(db, companyId, { connectionId, status })).map(entryView);
    },

    /**
     * Every tool the company is offering right now, with the application key beside it, in one query. The one
     * catalog read the profile and policy layers share: they decide over `applicationKey` and the derived
     * `riskLevel`, and asking the connector again would make the answer depend on whether it happened to be up.
     * Entries on a connection that is turned off are left out — a tool behind a disabled connection is not a
     * tool anyone can call, so it must not appear in a list that says what can be called.
     */
    async callableCatalog(companyId: string): Promise<CallableCatalogItem[]> {
      const rows = await catalog.listEntriesWithApplication(db, companyId, { status: "active" });
      return rows
        .filter((r) => r.connectionEnabled)
        .map((r) => ({
          entry: entryView(r.row),
          applicationKey: r.applicationKey,
          connectionName: r.connectionName,
          updatedAt: r.row.updatedAt.toISOString(),
        }));
    },

    /**
     * Every credential key this connection names that the vault has nothing behind. Exposed because the
     * invocation path (Task 9) asks the same question before it opens anything: a call that would fail upstream
     * for a missing credential should say so without reaching the connector at all, and the honest answer must be
     * the same one the health check gives.
     */
    async missingCredentials(companyId: string, connectionId: string): Promise<string[]> {
      const connection = await requireConnection(companyId, connectionId);
      return missingCredentialKeys(companyId, connection.row);
    },

    /**
     * A session for one connection, with credentials the caller has already resolved. The one place `openSession`
     * is reachable from outside this service, so the `__connectionId` plumbing, the transport choice and the
     * deadline stay in one function — which is what let `local_stdio` become a reused runtime slot without a
     * single call site moving. `caller` travels with it because that slot is a child process holding credentials
     * on its environment, and a reviewed agent's boundary is checked there too.
     */
    async openCallSession(companyId: string, connectionId: string, credentials: Record<string, string>, caller: SlotCaller = NO_CALLER): Promise<McpSession> {
      const connection = await requireConnection(companyId, connectionId);
      return openSession(connection.applicationKey, connection.row, credentials, caller);
    },

    /**
     * The operator stops offering a tool, or offers it again. The risk label is always derived (decision 4 of the
     * tool permissions plan), so a patch cannot set it. The person sets what a call of the tool does on the Tools page.
     */
    async patchCatalogEntry(companyId: string, connectionId: string, entryId: string, patch: { status?: ToolCatalogEntryStatus | undefined; quarantineReason?: string | null | undefined }): Promise<ToolCatalogEntry> {
      await requireConnection(companyId, connectionId);
      const existing = await catalog.findEntry(db, companyId, entryId);
      if (!existing || existing.connectionId !== connectionId) throw new NotFoundError("No such tool on this connection", { entryId });
      const next: Partial<catalog.NewToolCatalogEntryRow> = {};
      if (patch.status !== undefined) next.status = patch.status;
      if (patch.quarantineReason !== undefined) next.quarantineReason = patch.quarantineReason;
      const row = await catalog.updateEntry(db, companyId, entryId, next);
      if (!row) throw new NotFoundError("No such tool on this connection", { entryId });
      return entryView(row);
    },

    /**
     * Refresh is an upsert over `(connectionId, toolName)` with three outcomes per tool. A tool that stopped being
     * offered becomes `removed` and is kept: an invocation row points at it, and a trust rule that named it should
     * say what it named rather than dangling.
     *
     * What it stores per tool is everything the policy layer later decides on without going back upstream: the
     * harness-facing name, the upstream name, the description and input schema the model reads, the derived effect
     * (`riskLevel`) and the annotations it reads, the `versionHash` a remembered permission pins, and when it was
     * first and last seen. The effect is derived on every pass. Nobody sets it by hand.
     */
    async refreshCatalog(companyId: string, connectionId: string): Promise<ToolCatalogRefresh> {
      const connection = await requireConnection(companyId, connectionId);
      if (matchesElevenLabs(connection.applicationKey, connection.row)) {
        return db.transaction(tx => publishElevenLabsCatalog(companyId, connectionId, tx));
      }
      const missing = await missingCredentialKeys(companyId, connection.row);
      if (missing.length > 0) {
        await setHealth(companyId, connectionId, "missing_secret", `Waiting on ${missing.join(", ")}`);
        throw new ConflictError("This connection is waiting on a credential", { missing });
      }
      const credentials = await deps.secrets.resolveForTool({ companyId, connectionId, agentId: null, runId: null, taskId: null }, db);
      if (!credentials.ok) {
        await setHealth(companyId, connectionId, "missing_secret", `Waiting on ${[...credentials.missing, ...credentials.refused].join(", ")}`);
        throw new ConflictError("This connection is waiting on a credential", { missing: credentials.missing, refused: credentials.refused });
      }
      let tools: McpToolDescriptor[];
      let session: McpSession | null = null;
      try {
        session = await openSession(connection.applicationKey, connection.row, credentials.values);
        tools = await session.listTools();
        if (connection.row.config.customMcp === true) {
          const selected = connection.row.config.selectedOperations;
          tools = tools.filter(tool => Array.isArray(selected) && selected.includes(tool.name));
        }
      } catch (error) {
        const reason = sanitizeFailure(error instanceof Error ? error.message : String(error));
        await setHealth(companyId, connectionId, "failed", reason);
        await insertAuditEvent(db, { id: newId(), companyId, type: "catalog_refreshed", outcome: "failure", connectionId, reasonCode: "unreachable", details: { reason } });
        // `catalogRefreshedAt` is deliberately untouched: a catalog nobody could read is not a current one.
        throw new DomainError("tool_runtime_unavailable", 502, `Could not reach ${connection.row.name}: ${reason}`, { connectionId, reason });
      } finally {
        if (session) await session.close().catch(() => undefined);
      }
      return persistCatalog(db, companyId, connection, tools);
    },

    /**
     * Health is one question asked in order: is the credential there, and does the connection answer. A failure
     * here is reported, not thrown — the operator asked what the state is, and "failed" is an answer.
     */
    async healthCheck(companyId: string, connectionId: string): Promise<ToolConnection> {
      const connection = await requireConnection(companyId, connectionId);
      if (matchesElevenLabs(connection.applicationKey, connection.row)) {
        await checkElevenLabs(companyId, connection);
        return connectionView(await requireConnection(companyId, connectionId));
      }
      const missing = await missingCredentialKeys(companyId, connection.row);
      if (missing.length > 0) {
        await setHealth(companyId, connectionId, "missing_secret", `Waiting on ${missing.join(", ")}`);
        return connectionView(await requireConnection(companyId, connectionId));
      }
      const credentials = await deps.secrets.resolveForTool({ companyId, connectionId, agentId: null, runId: null, taskId: null }, db);
      if (!credentials.ok) {
        await setHealth(companyId, connectionId, "missing_secret", `Waiting on ${[...credentials.missing, ...credentials.refused].join(", ")}`);
        return connectionView(await requireConnection(companyId, connectionId));
      }
      let session: McpSession | null = null;
      try {
        session = await openSession(connection.applicationKey, connection.row, credentials.values);
        await session.listTools();
        await setHealth(companyId, connectionId, "healthy", null);
      } catch (error) {
        await setHealth(companyId, connectionId, "failed", sanitizeFailure(error instanceof Error ? error.message : String(error)));
      } finally {
        if (session) await session.close().catch(() => undefined);
      }
      return connectionView(await requireConnection(companyId, connectionId));
    },

    // ---- Grants and the one delegation ----

    async listGrants(companyId: string, connectionId: string): Promise<ConnectionGrant[]> {
      await requireConnection(companyId, connectionId);
      return (await connections.listGrants(db, companyId, connectionId)).map(grantView);
    },

    /**
     * Who may use this connection: the whole organization, or one agent. An agent grant passes the one gate the
     * roadmap's P5 item 2 lives in, so a reviewed agent is never handed a tool that writes while no sandbox exists.
     */
    async createGrant(companyId: string, connectionId: string, input: ConnectionGrantCreate, by: Actor | null): Promise<ConnectionGrant> {
      const connection = await requireConnection(companyId, connectionId);
      const agentId = input.kind === "agent" ? input.agentId! : null;
      if (agentId) {
        if (!(await findAgent(db, companyId, agentId))) throw new NotFoundError("Agent not found", { agentId });
        await deps.trust.assertCanBindConnection(companyId, agentId, { id: connection.row.id, name: connection.row.name });
      }
      if (await connections.findGrantFor(db, companyId, connectionId, agentId)) {
        throw new ConflictError(agentId ? "That agent already has this connection" : "The organization already has this connection", { ...(agentId ? { agentId } : {}) });
      }
      const row = await connections.insertGrant(db, { id: newId(), companyId, connectionId, kind: input.kind, agentId, status: "active" });
      await insertAuditEvent(db, {
        id: newId(),
        companyId,
        type: "grant_changed",
        outcome: "success",
        connectionId,
        ...(by ? { actorKind: by.kind, actorId: by.id } : {}),
        details: { action: "granted", kind: row.kind, ...(agentId ? { agentId } : {}) },
      });
      return grantView(row);
    },

    /** Revoking takes the delegation with it; the trail is the audit event, not a row left behind. */
    async revokeGrant(companyId: string, connectionId: string, grantId: string, by: Actor | null): Promise<void> {
      await requireConnection(companyId, connectionId);
      const grant = await connections.findGrant(db, companyId, connectionId, grantId);
      if (!grant) throw new NotFoundError("No such grant", { grantId });
      await connections.deleteGrant(db, companyId, connectionId, grantId);
      await insertAuditEvent(db, {
        id: newId(),
        companyId,
        type: "grant_changed",
        outcome: "success",
        connectionId,
        ...(by ? { actorKind: by.kind, actorId: by.id } : {}),
        details: { action: "revoked", kind: grant.kind, ...(grant.agentId ? { agentId: grant.agentId } : {}) },
      });
    },

    async delegateGrant(companyId: string, connectionId: string, grantId: string, input: ConnectionGrantDelegationCreate): Promise<{ id: string; grantId: string; agentId: string; createdAt: string }> {
      const connection = await requireConnection(companyId, connectionId);
      const grant = await connections.findGrant(db, companyId, connectionId, grantId);
      if (!grant) throw new NotFoundError("No such grant", { grantId });
      if (!(await findAgent(db, companyId, input.agentId))) throw new NotFoundError("Agent not found", { agentId: input.agentId });
      await deps.trust.assertCanBindConnection(companyId, input.agentId, { id: connection.row.id, name: connection.row.name });
      if (await connections.findDelegation(db, companyId, grantId, input.agentId)) throw new ConflictError("That agent already uses this grant", { agentId: input.agentId });
      const row = await connections.insertDelegation(db, { id: newId(), companyId, grantId, agentId: input.agentId });
      return { id: row.id, grantId: row.grantId, agentId: row.agentId, createdAt: row.createdAt.toISOString() };
    },

    async revokeDelegation(companyId: string, connectionId: string, grantId: string, delegationId: string): Promise<void> {
      await requireConnection(companyId, connectionId);
      if (!(await connections.deleteDelegation(db, companyId, grantId, delegationId))) throw new NotFoundError("No such delegation", { delegationId });
    },
  };

  return service;
}

export type ToolConnectionsService = ReturnType<typeof createToolConnectionsService>;
