import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import catalogue from "@hindsight-os/shared/connectors/catalogue.json" with { type: "json" };
import { and, eq, sql } from "drizzle-orm";
import { toolConnections, type Database } from "@hindsight-os/db";
import type { ConnectorConnectDirect, ConnectorConnectResult, ConnectorDefinition, ConnectorMethod, ToolConnection } from "@hindsight-os/shared";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import type { Logger } from "../log";
import { createAggregatorOAuthProvider, newOAuthState, oauthRedirectUri, type AggregatorOAuthStore } from "./aggregator-oauth";
import type { SecretsService } from "./secrets";
import type { ToolConnectionsService } from "./tool-connections";
import type { ToolProfilesService } from "./tool-profiles";

/**
 * Connecting a service *directly*, by one of the methods its definition declares.
 *
 * Most of the catalogue is reached through an aggregator (`connector-connect.ts`); this is the rest — the
 * services that publish an MCP endpoint of their own, and the few reached over REST with a key. Three methods,
 * one outcome: a `tool_connections` row named after the service, so the card marks it connected by the same
 * rule it marks everything else (`connectorIdentity(row.name)`), and its tools reach agents through the same
 * catalogue, profile and policy as every other connection's.
 *
 *   - `none`: the row, a catalogue refresh, done.
 *   - `api_key`: the value goes to the vault under `CONNECTOR_<IDENTITY>_<FIELD>` and is bound to the row at
 *     the method's placement (`headers.<name>`, with its prefix); the row itself never holds it.
 *   - `oauth`: the row is written first, off, with the sign-in's state on it; the SDK's `auth()` discovers and
 *     registers against the server's own URL, with the client registration, the tokens and the verifier kept
 *     in the vault under keys named by the connection. The one browser callback finishes it. A session on the
 *     connection carries an `OAuthClientProvider` over the same store, so the SDK refreshes on its own.
 */
export interface ConnectorDirectDeps {
  db: Database;
  log: Logger;
  toolConnections: Pick<ToolConnectionsService, "listApplications" | "createApplication" | "listConnections" | "createConnection" | "patchConnection" | "refreshCatalog" | "healthCheck">;
  secrets: Pick<SecretsService, "put" | "bind" | "bindings" | "remove" | "readValue">;
  toolProfiles: Pick<ToolProfilesService, "ensureDefault">;
  publicUrl: string;
  /** The SDK's `auth()`; a test hands in one that never dials out. */
  authFn?: typeof auth | undefined;
}

const ALL = (catalogue as { connectors: ConnectorDefinition[] }).connectors;

/** A vault key is `^[A-Z][A-Z0-9_]{1,63}$`; an identity is lower-case letters and digits, so this always fits. */
const vaultKeyFor = (identity: string, field: string) => `CONNECTOR_${identity.toUpperCase()}_${field.replace(/[^A-Za-z0-9]/g, "_").toUpperCase()}`.slice(0, 64);

/** The three keys one connection's OAuth state occupies. Named by the row, so two connections to one service cannot share a token. */
export const connectionOAuthKeys = (connectionId: string) => {
  const id = connectionId.replace(/-/g, "").toUpperCase();
  return { client: `CONN_${id}_OAUTH_CLIENT`, tokens: `CONN_${id}_OAUTH_TOKENS`, verifier: `CONN_${id}_OAUTH_VERIFIER` };
};

/** The store an `OAuthClientProvider` reads and writes, over the vault, for one connection. */
export function connectionOAuthStore(secrets: Pick<SecretsService, "put" | "readValue">, companyId: string, connectionId: string): AggregatorOAuthStore {
  const keys = connectionOAuthKeys(connectionId);
  const readJson = async <T>(key: string): Promise<T | undefined> => {
    const raw = await secrets.readValue(companyId, key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  };
  return {
    readClient: () => readJson<OAuthClientInformationMixed>(keys.client),
    writeClient: (client) => secrets.put(companyId, keys.client, JSON.stringify(client)),
    readTokens: () => readJson<OAuthTokens>(keys.tokens),
    writeTokens: (tokens) => secrets.put(companyId, keys.tokens, JSON.stringify(tokens)),
    readVerifier: () => secrets.readValue(companyId, keys.verifier).then((v) => v ?? undefined),
    writeVerifier: (verifier) => secrets.put(companyId, keys.verifier, verifier),
  };
}

export function createConnectorDirectService(deps: ConnectorDirectDeps) {
  const { db, log } = deps;
  const authFn = deps.authFn ?? auth;

  function definitionOf(identity: string): ConnectorDefinition {
    const definition = ALL.find((entry) => entry.identity === identity);
    if (!definition) throw new NotFoundError("No such connector", { identity });
    return definition;
  }
  function methodOf(definition: ConnectorDefinition, key: string): ConnectorMethod {
    const method = definition.methods.find((m) => m.key === key);
    if (!method) throw new ValidationError(`${definition.name} has no ${key} method`, { fields: [{ path: "method", message: `one of: ${definition.methods.map((m) => m.key).join(", ") || "nothing — this service is reached through an aggregator"}` }] });
    return method;
  }
  async function connectionOf(companyId: string, definition: ConnectorDefinition): Promise<ToolConnection | null> {
    return (await deps.toolConnections.listConnections(companyId)).find((row) => row.applicationKey === applicationKeyOf(definition)) ?? null;
  }
  /** The first half of every tool name the harness sees; the slug with dashes folded, under the key's limit. */
  const applicationKeyOf = (definition: ConnectorDefinition) => definition.slug.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);

  async function ensureRow(companyId: string, definition: ConnectorDefinition, method: ConnectorMethod, serverUrl: string, authKind: "none" | "api_key" | "oauth"): Promise<ToolConnection> {
    const key = applicationKeyOf(definition);
    const applications = await deps.toolConnections.listApplications(companyId);
    const application = applications.find((a) => a.key === key) ?? (await deps.toolConnections.createApplication(companyId, { key, name: definition.name, description: definition.description, type: method.transport === "rest_api" ? "rest_api" : "mcp_http", status: "active" }));
    const existing = await connectionOf(companyId, definition);
    const config = { url: serverUrl, method: method.key };
    if (existing) {
      return deps.toolConnections.patchConnection(companyId, existing.id, { config: { ...existing.config, ...config }, enabled: false, status: "draft" });
    }
    return deps.toolConnections.createConnection(companyId, { applicationId: application.id, name: definition.name, description: "", transport: method.transport === "rest_api" ? "rest_api" : "mcp_http", authKind, credentialPolicy: "shared", config, credentialKeys: [], stdioTemplateKey: null });
  }

  /** The catalogue read and the profile seeded: the moment a connection becomes something an agent can reach. */
  async function finish(companyId: string, connection: ToolConnection, credentialKeys: string[]): Promise<ToolConnection> {
    await deps.toolConnections.patchConnection(companyId, connection.id, { credentialKeys, enabled: true, status: "active" });
    try {
      await deps.toolConnections.refreshCatalog(companyId, connection.id);
    } catch (err) {
      // A service that cannot be reached is an answer, not a crash: the health check below records the sentence
      // and the card says "not connected" with it, which is what the person needs in order to fix it.
      log.warn("direct connect: the first catalogue read failed", { companyId, connectionId: connection.id, message: err instanceof Error ? err.message : String(err) });
    }
    await deps.toolProfiles.ensureDefault(companyId);
    return deps.toolConnections.healthCheck(companyId, connection.id);
  }

  const result = (definition: ConnectorDefinition, connection: ToolConnection | null, status: ConnectorConnectResult["status"], authorizationUrl: string | null, messageCode: ConnectorConnectResult["messageCode"]): ConnectorConnectResult => ({
    identity: definition.identity,
    provider: "direct",
    toolkit: connection?.name ?? definition.name,
    status,
    authorizationUrl,
    accounts: [],
    messageCode,
    messageParams: { service: definition.name },
  });

  const service = {
    /** Connect by one of the definition's own methods. The answer says connected, or hands back the URL to sign in at. */
    async connect(companyId: string, identity: string, input: ConnectorConnectDirect): Promise<ConnectorConnectResult> {
      const definition = definitionOf(identity);
      const method = methodOf(definition, input.method);
      const serverUrl = method.serverUrl ?? input.serverUrl;
      if (!serverUrl) throw new ValidationError(`${definition.name} needs an address for this method`, { fields: [{ path: "serverUrl", message: method.serverUrlPlaceholder ?? "the server's URL" }] });
      for (const field of method.fields) {
        if (field.required && !(input.values[field.key] ?? "").trim()) throw new ValidationError(`${field.label} is required`, { fields: [{ path: `values.${field.key}`, message: "required" }] });
      }

      if (method.auth === "none") {
        const row = await ensureRow(companyId, definition, method, serverUrl, "none");
        const done = await finish(companyId, row, []);
        return result(definition, done, done.health === "healthy" ? "connected" : "not_connected", null, done.health === "healthy" ? "connected" : "unreachable");
      }

      if (method.auth === "api_key") {
        const row = await ensureRow(companyId, definition, method, serverUrl, "api_key");
        const placement = method.keyPlacement ?? { location: "header" as const, name: "Authorization", prefix: "Bearer " };
        const keys: string[] = [];
        for (const field of method.fields) {
          const value = input.values[field.key];
          if (value === undefined || value === "") continue;
          const vaultKey = vaultKeyFor(definition.identity, field.key);
          // The prefix travels with the value so the header is complete when the vault hands it over, and the row
          // never learns what follows "Bearer ".
          await deps.secrets.put(companyId, vaultKey, field.secret && placement.location === "header" && placement.prefix ? `${placement.prefix}${value}` : value);
          keys.push(vaultKey);
          const configPath = field.secret ? (placement.location === "header" ? `headers.${placement.name}` : `query.${placement.name}`) : `config.${field.key}`;
          const bound = await deps.secrets.bindings(companyId, { targetType: "tool_connection", targetId: row.id });
          if (!bound.some((b) => b.configPath === configPath)) {
            await deps.secrets.bind(companyId, { key: vaultKey, scope: "company", targetType: "tool_connection", targetId: row.id, configPath, versionSelector: "latest", required: field.required, label: field.label }, null);
          }
        }
        const done = await finish(companyId, row, keys);
        return result(definition, done, done.health === "healthy" ? "connected" : "not_connected", null, done.health === "healthy" ? "connected" : done.health === "failed" ? "key_rejected" : "unreachable");
      }

      // oauth: the row first, with the state, so the bare callback can find its way back.
      const row = await ensureRow(companyId, definition, method, serverUrl, "oauth");
      const state = newOAuthState();
      await db.update(toolConnections).set({ config: sql`${toolConnections.config} || ${JSON.stringify({ oauthState: state })}::jsonb`, updatedAt: new Date() }).where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, row.id)));
      let authorizationUrl: URL | null = null;
      const provider = createAggregatorOAuthProvider({ store: connectionOAuthStore(deps.secrets, companyId, row.id), redirectUri: oauthRedirectUri(deps.publicUrl), state, onAuthorizationUrl: (url) => (authorizationUrl = url) });
      const outcome = await authFn(provider, { serverUrl });
      if (outcome === "AUTHORIZED") {
        // Tokens from an earlier sign-in were still good: nothing for the operator to do.
        const done = await finish(companyId, row, []);
        return result(definition, done, "connected", null, "connected");
      }
      if (!authorizationUrl) throw new ConflictError(`${definition.name} did not offer a sign-in`, { identity });
      log.info("direct connector sign-in started", { companyId, identity, connectionId: row.id });
      return result(definition, row, "authorization_required", (authorizationUrl as URL).toString(), "authorization_required");
    },

    /** The browser came back. The state is the only thing that identifies the connection, so an unknown one is refused, never guessed. */
    async completeOAuth(state: string, code: string): Promise<{ companyId: string; name: string }> {
      const [row] = await db.select().from(toolConnections).where(sql`${toolConnections.config}->>'oauthState' = ${state}`).limit(1);
      if (!row) throw new NotFoundError("No sign-in is in progress", {});
      const serverUrl = String(row.config.url ?? "");
      const provider = createAggregatorOAuthProvider({ store: connectionOAuthStore(deps.secrets, row.companyId, row.id), redirectUri: oauthRedirectUri(deps.publicUrl), state });
      await authFn(provider, { serverUrl, authorizationCode: code });
      await deps.secrets.remove(row.companyId, connectionOAuthKeys(row.id).verifier).catch(() => undefined);
      const { oauthState: _spent, ...config } = row.config as Record<string, unknown>;
      void _spent;
      await deps.toolConnections.patchConnection(row.companyId, row.id, { config });
      const connection = await deps.toolConnections.healthCheck(row.companyId, row.id);
      await finish(row.companyId, connection, []);
      log.info("direct connector signed in", { companyId: row.companyId, connectionId: row.id });
      return { companyId: row.companyId, name: row.name };
    },

    /** Whether the company's own connection to this service is up: the card polls this while a sign-in is in another tab. */
    async status(companyId: string, identity: string): Promise<ConnectorConnectResult> {
      const definition = definitionOf(identity);
      const connection = await connectionOf(companyId, definition);
      if (!connection || !connection.enabled) return result(definition, connection, "not_connected", null, "not_connected");
      return result(definition, connection, connection.health === "healthy" ? "connected" : "not_connected", null, connection.health === "healthy" ? "connected" : "unreachable");
    },

    /** The provider a session on an `oauth` connection is opened with. Null for every other kind. */
    oauthProviderFor(row: { id: string; companyId: string; authKind: string }): OAuthClientProvider | null {
      if (row.authKind !== "oauth") return null;
      return createAggregatorOAuthProvider({ store: connectionOAuthStore(deps.secrets, row.companyId, row.id), redirectUri: oauthRedirectUri(deps.publicUrl), state: "" });
    },
  };
  return service;
}
export type ConnectorDirectService = ReturnType<typeof createConnectorDirectService>;
