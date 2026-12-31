import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import catalogue from "@hindsightai/shared/connectors/catalogue.json" with { type: "json" };
import { and, eq, sql } from "drizzle-orm";
import { companySecretBindings, companySecrets, toolConnections, type Executor, type Database, type Tx } from "@hindsightai/db";
import { LOCAL_BROWSER_IDENTITY, LOCAL_BROWSER_METHOD, type ConnectorConnectDirect, type ConnectorConnectResult, type ConnectorDefinition, type ConnectorMethod, type ToolConnection } from "@hindsightai/shared";
import { lockCompany, settingsOf } from "../repos/companies";
import { deleteBinding, findBindingAtPath } from "../repos/company-secret-bindings";
import { matchesElevenLabs, probeElevenLabs } from "./elevenlabs";
import { providerOf } from "./browsers";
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
  toolConnections: Pick<ToolConnectionsService, "listApplications" | "createApplication" | "listConnections" | "activateDirectOAuth" | "publishElevenLabsCatalog" | "createConnection" | "patchConnection" | "refreshCatalog" | "healthCheck">;
  toolConnectionsWithin(tx: Tx): ConnectorDirectDeps["toolConnections"];
  secrets: Pick<SecretsService, "put" | "bind" | "bindings" | "remove" | "readValue">;
  toolProfiles: Pick<ToolProfilesService, "ensureDefault">;
  publicUrl: string;
  /** The SDK's `auth()`; a test hands in one that never dials out. */
  authFn?: typeof auth | undefined;
}

type DirectHandoff = (tx: Tx, connectionId: string, accountVerified: boolean) => Promise<boolean>;

const GOOGLE_CLIENT = "FLYWHEEL_GOOGLE_WORKSPACE_OAUTH_CLIENT";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const googleGrant = (rowId: string, generation: string) => digest(rowId + ":" + generation).slice(0, 32);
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
  async function connectionOf(companyId: string, definition: ConnectorDefinition, connections = deps.toolConnections): Promise<ToolConnection | null> {
    const registered = definition.methods.find(method => method.oauthClient);
    const rows = await connections.listConnections(companyId);
    if (definition.identity === "elevenlabs") return rows.find(row => matchesElevenLabs(row.applicationKey, row)) ?? null;
    return rows.find(row =>
      row.applicationKey === applicationKeyOf(definition) && (!registered ||
        (row.transport === "mcp_http" && row.authKind === "oauth" && row.config.customMcp !== true &&
          row.config.url === registered.serverUrl && row.config.method === registered.key))) ?? null;
  }
  /** The first half of every tool name the harness sees; the slug with dashes folded, under the key's limit. */
  const applicationKeyOf = (definition: ConnectorDefinition) => definition.slug.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);

  async function ensureRow(companyId: string, definition: ConnectorDefinition, method: ConnectorMethod, serverUrl: string, authKind: "none" | "api_key" | "oauth", connections = deps.toolConnections): Promise<ToolConnection> {
    const key = applicationKeyOf(definition);
    const applications = await connections.listApplications(companyId);
    const application = applications.find((a) => a.key === key) ?? (await connections.createApplication(companyId, { key, name: definition.name, description: definition.description, type: method.transport === "rest_api" ? "rest_api" : "mcp_http", status: "active" }));
    const existing = await connectionOf(companyId, definition, connections);
    const config = { url: serverUrl, method: method.key };
    if (existing) {
      if (method.oauthClient && existing.config.method === method.key && existing.config.url === serverUrl) return existing;
      return connections.patchConnection(companyId, existing.id, { config: { ...existing.config, ...config }, enabled: false, status: "draft" });
    }
    return connections.createConnection(companyId, { applicationId: application.id, name: definition.name, description: "", transport: method.transport === "rest_api" ? "rest_api" : "mcp_http", authKind, credentialPolicy: "shared", config, credentialKeys: [], stdioTemplateKey: null });
  }

  /** The catalogue read and the profile seeded: the moment a connection becomes something an agent can reach. */
  async function finish(companyId: string, connection: ToolConnection, credentialKeys: string[], connections = deps.toolConnections, tx?: Tx): Promise<ToolConnection> {
    await connections.patchConnection(companyId, connection.id, { credentialKeys, enabled: true, status: "active" });
    try {
      await connections.refreshCatalog(companyId, connection.id);
    } catch (err) {
      // A service that cannot be reached is an answer, not a crash: the health check below records the sentence
      // and the card says "not connected" with it, which is what the person needs in order to fix it.
      log.warn("direct connect: the first catalogue read failed", { companyId, connectionId: connection.id, message: err instanceof Error ? err.message : String(err) });
    }
    await deps.toolProfiles.ensureDefault(companyId, tx);
    return connections.healthCheck(companyId, connection.id);
  }

  // Browser discovery is local. Keep the application, connection, catalog and profile in one
  // transaction so concurrent opens on different server replicas see a complete setup.
  async function provisionLocalBrowser(companyId: string, explicitConnect: boolean): Promise<ToolConnection> {
    const definition = definitionOf(LOCAL_BROWSER_IDENTITY);
    const method = methodOf(definition, LOCAL_BROWSER_METHOD);
    if (!method.serverUrl) throw new ConflictError("The built-in browser has no configured address");
    const serverUrl = method.serverUrl;
    return db.transaction(async tx => {
      const company = await lockCompany(tx, companyId, "no key update");
      if (!company) throw new NotFoundError("Organization not found", { companyId });
      const connections = deps.toolConnectionsWithin(tx);
      if (!explicitConnect) {
        if (settingsOf(company).browsers.maxOpen === 0) {
          throw new ConflictError(`${company.name} does not allow self-hosted browsers; raise the limit in Settings.`, { maxOpen: 0 });
        }
        const rows = await connections.listConnections(companyId);
        const browsers = rows.filter(row => providerOf(row) === "self_hosted");
        const enabled = browsers.find(row => row.enabled);
        if (enabled) return enabled;
        if (browsers.length) throw new ConflictError("Flywheel Browser is disabled. Enable the connection to open a browser.");
        if (rows.some(row => row.applicationKey === applicationKeyOf(definition))) {
          throw new ConflictError("The browser application already has a different connection configured.");
        }
      }
      const row = await ensureRow(companyId, definition, method, serverUrl, "none", connections);
      return finish(companyId, row, [], connections, tx);
    });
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

  const headerPath = "headers.xi-api-key";

  async function secretVersion(executor: Executor, companyId: string, key: string, lock = false) {
    const query = executor.select({ id: companySecrets.id, version: companySecrets.latestVersion }).from(companySecrets)
      .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.key, key), eq(companySecrets.scope, "company")));
    return (await (lock ? query.for("update") : query))[0];
  }

  async function connectElevenLabs(companyId: string, definition: ConnectorDefinition, method: ConnectorMethod, input: ConnectorConnectDirect, handoff?: DirectHandoff) {
    const saved = input.savedSecretKey;
    const pasted = input.values.apiKey?.trim();
    if (saved ? Object.keys(input.values).length > 0 : !pasted || Object.keys(input.values).length !== 1)
      throw new ValidationError("Choose a saved ElevenLabs key or paste one key");
    const key = saved ?? vaultKeyFor(definition.identity, "apiKey");
    const savedVersion = saved && await secretVersion(db, companyId, saved);
    const candidate = saved ? await deps.secrets.readValue(companyId, saved, db, "inspect") : pasted;
    if (!candidate) throw new NotFoundError("ElevenLabs key not found");
    const previous = await connectionOf(companyId, definition);
    async function snapshot(executor: Executor, connection: ToolConnection | null, lock = false) {
      if (!connection) return null;
      const bindings = companySecretBindings;
      const query = executor.select().from(bindings).where(and(eq(bindings.companyId, companyId),
        eq(bindings.targetType, "tool_connection"), eq(bindings.targetId, connection.id), eq(bindings.configPath, headerPath)));
      const [binding] = await (lock ? query.for("update") : query);
      const secret = binding && await secretVersion(executor, companyId, binding.key, lock);
      return { connectionId: connection.id, binding, secret };
    }
    const before = await snapshot(db, previous);
    const checked = await probeElevenLabs(candidate);
    if (checked.status !== "connected" && checked.status !== "account_read_unavailable")
      return result(definition, previous, "not_connected", null, checked.status);
    if (checked.status === "account_read_unavailable" && !input.confirmRestricted)
      return result(definition, previous, "confirmation_required", null, "confirm_restricted");
    const status = checked.status === "connected" ? "connected" : "configured_unverified";
    return db.transaction(async tx => {
      await lockCompany(tx, companyId, "no key update");
      const connections = deps.toolConnectionsWithin(tx);
      const found = await connectionOf(companyId, definition, connections);
      // Generic connection edits and vault changes do not take the organization lock.
      // Lock the account, its header binding and the selected version before comparing the preflight snapshot.
      const [locked] = found ? await tx.select().from(toolConnections)
        .where(and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, found.id))).for("update") : [];
      if (found && (!locked || locked.applicationId !== found.applicationId || !matchesElevenLabs(found.applicationKey, locked)))
        throw new ConflictError("The ElevenLabs connection changed. Try again.");
      const existing = found && locked ? { ...found, enabled: locked.enabled, config: locked.config } : null;
      const now = await snapshot(tx, existing, true);
      const binding = now?.binding;
      const current = await secretVersion(tx, companyId, key, true);
      if (saved && (!savedVersion || !isDeepStrictEqual(savedVersion, current)))
        throw new ConflictError("The saved key changed while it was being checked. Try again.");
      if (!isDeepStrictEqual(before, now)) {
        const recorded = existing?.config.elevenLabsAccountCheck as { status?: string; version?: number; secretId?: string } | undefined;
        if (!existing?.enabled || !binding || binding.key !== key || binding.versionSelector !== "latest" ||
          !recorded || recorded.status !== checked.status || recorded.version !== current?.version || recorded.secretId !== current?.id ||
          await deps.secrets.readValue(companyId, key, tx, "inspect") !== candidate)
          throw new ConflictError("The ElevenLabs connection changed while the key was being checked. Try again.");
        const matched = await handoff?.(tx, existing.id, status === "connected");
        return { ...result(definition, existing, status, null, checked.status), ...(matched && { accessHandoffMatched: true }) };
      }
      const row = existing ?? await ensureRow(companyId, definition, method, method.serverUrl!, "api_key", connections);
      if (!saved) await deps.secrets.put(companyId, key, candidate, tx);
      const stored = await secretVersion(tx, companyId, key);
      if (!stored) throw new ConflictError("The checked key is no longer available");
      if (!binding || binding.key !== key || binding.scope !== "company" || binding.versionSelector !== "latest") {
        if (binding) await deleteBinding(tx, companyId, binding.id);
        await deps.secrets.bind(companyId, { key, scope: "company", targetType: "tool_connection", targetId: row.id,
          configPath: headerPath, versionSelector: "latest", required: true, label: "ElevenLabs API key" }, null, tx);
      }
      await connections.patchConnection(companyId, row.id, { enabled: true, status: "active", credentialKeys: [key] });
      await connections.publishElevenLabsCatalog(companyId, row.id, tx);
      await tx.update(toolConnections).set({
        config: { ...row.config, elevenLabsAccountCheck: { status: checked.status, key, version: stored.version, secretId: stored.id } },
        health: status === "connected" ? "healthy" : "degraded",
        healthMessage: checked.message, healthCheckedAt: new Date() }).where(and(eq(toolConnections.id, row.id), eq(toolConnections.companyId, companyId)));
      await deps.toolProfiles.ensureDefault(companyId, tx);
      const matched = await handoff?.(tx, row.id, status === "connected");
      return { ...result(definition, row, status, null, checked.status), ...(matched && { accessHandoffMatched: true }) };
    });
  }

  const redirectUri = oauthRedirectUri(deps.publicUrl);
  const googleMethods = ALL.flatMap(definition => definition.methods.filter(m => m.oauthClient === "google"));
  function scopeFor(method: ConnectorMethod) {
    if (!method.oauthScopes?.length) throw new ConflictError("The connector must declare the permissions it requests from Google");
    return { scope: method.oauthScopes.join(" ") };
  }
  function registeredProvider(companyId: string, grant: string, state: string, authorize?: (url: URL) => void): OAuthClientProvider {
    const store = connectionOAuthStore(deps.secrets, companyId, grant);
    const provider = createAggregatorOAuthProvider({ store, redirectUri, state });
    // Only the fixed Google token endpoint receives the client secret. Never dynamically register this client.
    delete provider.saveClientInformation;
    provider.addClientAuthentication = async (_headers, params, url) => {
      if (new URL(url).href !== "https://oauth2.googleapis.com/token") throw new ConflictError("Unexpected Google token endpoint");
      const client = await store.readClient();
      if (!client?.client_secret) throw new ConflictError("The Google OAuth registration for this sign-in is unavailable");
      params.set("client_id", client.client_id);
      params.set("client_secret", client.client_secret);
    };
    provider.redirectToAuthorization = url => {
      if (url.origin !== "https://accounts.google.com") throw new ConflictError("Unexpected Google sign-in destination");
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("prompt", "consent");
      authorize?.(url);
    };
    return provider;
  }

  async function removeGrant(companyId: string, grant: string) {
    for (const key of Object.values(connectionOAuthKeys(grant))) await deps.secrets.remove(companyId, key).catch(() => undefined);
  }

  const service = {
    async ensureLocalBrowser(companyId: string): Promise<string> {
      return (await provisionLocalBrowser(companyId, false)).id;
    },
    async googleRegistration(companyId: string) {
      return { configured: !!await deps.secrets.readValue(companyId, GOOGLE_CLIENT), redirectUri };
    },
    async configureGoogle(companyId: string, input: {clientId: string; clientSecret: string}) {
      await deps.secrets.put(companyId, GOOGLE_CLIENT, JSON.stringify({ client_id: input.clientId, client_secret: input.clientSecret,
        token_endpoint_auth_method: "client_secret_post", issuer: "https://accounts.google.com/" }));
      return { configured: true, redirectUri };
    },
    /** Connect by one of the definition's own methods. The answer says connected, or hands back the URL to sign in at. */
    async connect(companyId: string, identity: string, input: ConnectorConnectDirect, handoff?: DirectHandoff): Promise<ConnectorConnectResult> {
      const definition = definitionOf(identity);
      const method = methodOf(definition, input.method);
      const serverUrl = method.serverUrl ?? input.serverUrl;
      if (!serverUrl) throw new ValidationError(`${definition.name} needs an address for this method`, { fields: [{ path: "serverUrl", message: method.serverUrlPlaceholder ?? "the server's URL" }] });
      if (identity === "elevenlabs" && method.key === "api_key") return connectElevenLabs(companyId, definition, method, input, handoff);
      if (input.accessRequest) throw new ValidationError("This direct method does not support an access request handoff");
      if (input.savedSecretKey) throw new ValidationError("This method does not accept a saved key");
      for (const field of method.fields) {
        if (field.required && !(input.values[field.key] ?? "").trim()) throw new ValidationError(`${field.label} is required`, { fields: [{ path: `values.${field.key}`, message: "required" }] });
      }

      if (method.auth === "none") {
        const done = identity === LOCAL_BROWSER_IDENTITY && method.key === LOCAL_BROWSER_METHOD
          ? await provisionLocalBrowser(companyId, true)
          : await finish(companyId, await ensureRow(companyId, definition, method, serverUrl, "none"), []);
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

      if (method.oauthClient === "google") {
        const registration = await deps.secrets.readValue(companyId, GOOGLE_CLIENT);
        if (!registration) throw new ConflictError("Register the Google OAuth client for this organization before signing in.", {
          code: "connector_oauth_client_required", provider: "google", redirectUri,
        });
        const row = await ensureRow(companyId, definition, method, serverUrl, "oauth");
        const state = newOAuthState();
        const generation = digest(state);
        const grant = googleGrant(row.id, generation);
        const secretStore = connectionOAuthStore(deps.secrets, companyId, grant);
        await secretStore.writeClient(JSON.parse(registration));
        let url: URL | undefined;
        const provider = registeredProvider(companyId, grant, state, location => { url = location; });
        try {
          await authFn(provider, { serverUrl, ...scopeFor(method) });
          if (!url) throw new ConflictError("Google did not provide a sign-in URL");
          const previous = await db.transaction(async tx => {
            const filter = and(eq(toolConnections.companyId, companyId), eq(toolConnections.id, row.id));
            const [current] = await tx.select({ config: toolConnections.config }).from(toolConnections).where(filter).for("update");
            if (!current) throw new NotFoundError("Connection no longer exists");
            const config = { ...current.config };
            delete config.oauthExchange;
            await tx.update(toolConnections).set({ config: { ...config, oauthState: generation }, updatedAt: new Date() }).where(filter);
            return current.config.oauthState;
          });
          if (typeof previous === "string" && /^[a-f0-9]{64}$/.test(previous)) await removeGrant(companyId, googleGrant(row.id, previous));
          return result(definition, row, "authorization_required", url.toString(), "authorization_required");
        } catch (error) {
          await removeGrant(companyId, grant);
          log.warn("Google OAuth discovery failed", { companyId, identity, errorType: error instanceof Error ? error.name : "unknown" });
          throw new ConflictError("Google sign-in could not start. Check the OAuth client and Google Workspace MCP service configuration.");
        }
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
      const [row] = await db.select().from(toolConnections).where(sql`${toolConnections.config}->>'oauthState' in (${state}, ${digest(state)})`).limit(1);
      if (!row) throw new NotFoundError("No sign-in is in progress", {});
      const serverUrl = String(row.config.url ?? "");
      const method = googleMethods.find(m => m.serverUrl === serverUrl);
      if (method) {
        if (row.config.oauthState !== digest(state)) throw new NotFoundError("No sign-in is in progress");
        const generation = digest(state);
        const grant = googleGrant(row.id, generation);
        const provider = registeredProvider(row.companyId, grant, state);
        const filter = and(eq(toolConnections.id, row.id), eq(toolConnections.companyId, row.companyId));
        const claimed = await db.update(toolConnections).set({ config: sql`(${toolConnections.config} - 'oauthState') || ${JSON.stringify({ oauthExchange: generation })}::jsonb` })
          .where(and(filter, sql`${toolConnections.config}->>'oauthState' = ${generation}`)).returning({ id: toolConnections.id });
        if (!claimed.length) throw new NotFoundError("No sign-in is in progress");
        let previous: unknown;
        try {
          const outcome = await authFn(provider, { serverUrl, authorizationCode: code, ...scopeFor(method) });
          const tokens = await provider.tokens();
          if (outcome !== "AUTHORIZED" || !tokens?.access_token) throw new ConflictError("Google did not authorize this connection");
          if (!tokens.refresh_token) throw new ConflictError("Google did not grant offline access", { code: "connector_oauth_offline_required" });
          await deps.toolProfiles.ensureDefault(row.companyId);
          previous = await deps.toolConnections.activateDirectOAuth(row.companyId, row.id, generation, serverUrl, method.key);
        } catch (error) {
          await db.update(toolConnections).set({ config: sql`${toolConnections.config} - 'oauthExchange'` }).where(and(filter, sql`${toolConnections.config}->>'oauthExchange' = ${generation}`));
          await removeGrant(row.companyId, grant);
          throw error;
        }
        await deps.secrets.remove(row.companyId, connectionOAuthKeys(grant).verifier).catch(() => undefined);
        if (typeof previous === "string") await removeGrant(row.companyId, googleGrant(row.id, previous));
        return { companyId: row.companyId, name: row.name };
      }
      if (row.config.oauthState !== state) throw new NotFoundError("No sign-in is in progress");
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
      if (matchesElevenLabs(connection.applicationKey, connection)) {
        const check = connection.config.elevenLabsAccountCheck as { status?: string; key?: string; version?: number; secretId?: string } | undefined;
        const binding = await findBindingAtPath(db, companyId, "tool_connection", connection.id, headerPath);
        const version = binding && await secretVersion(db, companyId, binding.key);
        if (!check || !binding || check.key !== binding.key || binding.scope !== "company" || binding.versionSelector !== "latest" || check.secretId !== version?.id || check.version !== version?.version)
          return result(definition, connection, "configured_unverified", null, "check_unavailable");
        if (check.status === "account_read_unavailable" || check.status === "check_unavailable" || check.status === "quota")
          return result(definition, connection, "configured_unverified", null, check.status);
        if (check.status === "key_rejected") return result(definition, connection, "not_connected", null, "key_rejected");
      }
      return result(definition, connection, connection.health === "healthy" ? "connected" : "not_connected", null, connection.health === "healthy" ? "connected" : "unreachable");
    },

    /** The provider a session on an `oauth` connection is opened with. Null for every other kind. */
    oauthProviderFor(row: { id: string; companyId: string; authKind: string; config: Record<string, unknown> }): OAuthClientProvider | null {
      if (row.authKind !== "oauth") return null;
      if (typeof row.config.googleOAuthGrant === "string") {
        if (!googleMethods.some(method => method.serverUrl === row.config.url)) return null;
        return registeredProvider(row.companyId, googleGrant(row.id, row.config.googleOAuthGrant), "");
      }
      return createAggregatorOAuthProvider({ store: connectionOAuthStore(deps.secrets, row.companyId, row.id), redirectUri: oauthRedirectUri(deps.publicUrl), state: "" });
    },
  };
  return service;
}
export type ConnectorDirectService = ReturnType<typeof createConnectorDirectService>;
