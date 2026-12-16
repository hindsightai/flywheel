import { acceptsResearchQuestion } from "./task-research-source";
import { createHash } from "node:crypto";
import { and, eq, gt, lte } from "drizzle-orm";
import { accessRequests, customMcpDrafts, toolConnections, newId, type Database, type SecretBox, type Tx } from "@hindsight-os/db";
import { classifyRisk, type AccessConnectBinding, type CustomMcpDraftCreate, type CustomMcpCredential, type CustomMcpOAuth, type CustomMcpProbeResult, type CustomMcpSave } from "@hindsight-os/shared";
import type { z } from "zod";
import { auth, discoverAuthorizationServerMetadata, discoverOAuthProtectedResourceMetadata, extractWWWAuthenticateParams } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { ConflictError, DomainError, NotFoundError, ValidationError } from "../errors";
import { customMcpDestination, customMcpFetch, verifyCredentialHeader } from "../mcp/destination";
import type { McpConnector, McpToolDescriptor } from "../mcp/client";
import { createAggregatorOAuthProvider, newOAuthState } from "./aggregator-oauth";
import { connectionOAuthKeys, connectionOAuthStore } from "./connector-direct";
import type { SecretsService } from "./secrets";
import type { ToolProfilesService } from "./tool-profiles";
import type { ToolConnectionsService } from "./tool-connections";

type Credential = z.infer<typeof CustomMcpCredential>;
type Draft = {
  bank?: z.infer<typeof CustomMcpDraftCreate>["bank"];
  url: string; binding?: AccessConnectBinding | undefined; credential?: Credential | undefined;
  reconnect?: { id: string; generation: string; scope?: string };
  tools?: McpToolDescriptor[]; issuerOrigin?: string; metadataUrl?: string; scope?: string; publicResource?: string;
  client?: OAuthClientInformationMixed; tokens?: OAuthTokens; verifier?: string; redirectUri?: string;
};
const table = customMcpDrafts;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const oauthKeyId = (id: string, generation: string) => hash(id + ":" + generation).slice(0, 32);
const unavailable = () => new NotFoundError("No current setup draft");
export const customMcpCallbackPath = "/api/v1/connectors/custom-mcp/oauth/callback";

function headers(credential?: Credential): Record<string, string> {
  if (!credential || credential.kind === "none" || credential.kind === "saved_bearer") return {};
  if (credential.kind === "bearer") return { "headers.Authorization": "Bearer " + credential.value };
  try { verifyCredentialHeader(credential.headerName); } catch { throw new ValidationError("Choose a service credential header"); }
  return { ["headers." + credential.headerName]: credential.value };
}

/** Pin the resource the server reviewed across the authorization, exchange and refresh. */
function resourceValidator(expected: string | undefined) {
  return async (_server: string | URL, advertised?: string) => {
    if (!expected) throw new Error("The OAuth resource has not been reviewed");
    if (advertised && new URL(advertised).href !== expected) throw new Error("The OAuth resource changed during sign-in");
    return new URL(expected);
  };
}

function oauthProvider(draft: Draft, redirectUri: string, state: string, redirect?: (url: URL) => void) {
  const provider = createAggregatorOAuthProvider({
    redirectUri, state, ...(redirect ? { onAuthorizationUrl: redirect } : {}),
    store: {
      readClient: async () => draft.client, writeClient: async client => { draft.client = client; },
      readTokens: async () => draft.tokens, writeTokens: async tokens => { draft.tokens = tokens; },
      readVerifier: async () => draft.verifier, writeVerifier: async verifier => { draft.verifier = verifier; },
    },
  });
  provider.validateResourceURL = resourceValidator(draft.publicResource);
  return provider;
}

export function createCustomMcpService(deps: {
  db: Database; box: SecretBox | null; publicUrl: string; connector: McpConnector; oauthAuth?: typeof auth | undefined;
  profiles: Pick<ToolProfilesService, "ensureDefault">;
  secrets: Pick<SecretsService, "put" | "bind" | "readValue" | "bindings">; connections: Pick<ToolConnectionsService, "installCustomMcp">;
}) {
  const callbackUrl = deps.publicUrl.replace(/\/+$/, "") + customMcpCallbackPath;
  const authFn = deps.oauthAuth ?? auth;
  function box() {
    if (!deps.box) throw new DomainError("secrets_unavailable", 503, "Configure instance encryption before adding a connection");
    return deps.box;
  }
  const aad = (company: string, user: string, id: string) => `custom-mcp:${company}:${user}:${id}`;
  async function withDraft<T>(companyId: string, userId: string, id: string, run: (draft: Draft, tx: Tx) => Promise<T>) {
    return deps.db.transaction(async tx => {
      const [row] = await tx.select().from(table).where(and(eq(table.companyId, companyId), eq(table.userId, userId), eq(table.id, id), gt(table.expiresAt, new Date()))).for("update");
      if (!row) throw unavailable();
      const context = aad(companyId, userId, id);
      const draft = JSON.parse(box().open(row.payload, context)) as Draft;
      const result = await run(draft, tx);
      await tx.update(table).set({ payload: box().seal(JSON.stringify(draft), context) }).where(eq(table.id, id));
      return result;
    });
  }
  return {
    oauthProviderFor(row: { id: string; companyId: string; authKind: string; config: Record<string, unknown> }) {
      if (row.authKind !== "oauth" || row.config.customMcp !== true || typeof row.config.oauthGeneration !== "string") return null;
      const provider = createAggregatorOAuthProvider({ store: connectionOAuthStore(deps.secrets, row.companyId, oauthKeyId(row.id, row.config.oauthGeneration)), redirectUri: callbackUrl, state: "" });
      provider.validateResourceURL = resourceValidator(typeof row.config.oauthResource === "string" ? row.config.oauthResource : undefined);
      return provider;
    },
    async reconnect(companyId: string, userId: string, connectionId: string) {
      const [row] = await deps.db.select().from(toolConnections).where(and(eq(toolConnections.id, connectionId), eq(toolConnections.companyId, companyId)));
      if (row?.config.customMcp !== true || row.authKind !== "oauth" || typeof row.config.oauthGeneration !== "string") throw unavailable();
      const binding = (await deps.secrets.bindings(companyId, { targetType: "tool_connection", targetId: connectionId })).find(b => b.configPath === "url" && b.scope === "company");
      const url = binding && await deps.secrets.readValue(companyId, binding.key);
      if (!url || customMcpDestination(url).url.origin !== row.config.url) throw new ConflictError("The reviewed endpoint is unavailable");
      const id = newId();
      const draft: Draft = { url, ...(row.config.bank ? { bank: row.config.bank as NonNullable<Draft["bank"]> } : {}), reconnect: { id: connectionId, generation: row.config.oauthGeneration } };
      const challenge = row.config.scopeChallenge;
      if (challenge && typeof challenge === "object" && "scope" in challenge && typeof challenge.scope === "string") draft.reconnect!.scope = challenge.scope;
      if (typeof row.config.oauthResource === "string") draft.publicResource = row.config.oauthResource;
      if (typeof row.config.issuerOrigin === "string") draft.issuerOrigin = row.config.issuerOrigin;
      const client = await connectionOAuthStore(deps.secrets, companyId, oauthKeyId(connectionId, row.config.oauthGeneration)).readClient();
      if (client) draft.client = client;
      await deps.db.insert(table).values({ id, companyId, userId, payload: box().seal(JSON.stringify(draft), aad(companyId, userId, id)), expiresAt: new Date(Date.now() + 15 * 60_000) });
      return { draftId: id, origin: new URL(url).origin, callbackUrl };
    },
    async expire() { await deps.db.delete(table).where(lte(table.expiresAt, new Date())); },
    async create(companyId: string, userId: string, input: z.infer<typeof CustomMcpDraftCreate>) {
      let url: URL;
      try { url = customMcpDestination(input.url).url; } catch { throw new ValidationError("Enter an allowed HTTP MCP endpoint"); }
      const id = newId();
      await deps.db.delete(table).where(lte(table.expiresAt, new Date()));
      if (input.bank) {
        if (url.search || url.hash) throw new ValidationError("Enter the API base URL without a query or fragment");
        const base = url.pathname.replace(/\/+$/, "");
        const id = encodeURIComponent(input.bank.id);
        if (input.bank.protocol === "rest") {
          url.pathname = base + "/v1/default/banks/" + id + "/memories/recall";
        } else {
          const explicit = base.match(/^(.*)\/mcp(?:\/([^/]+))?$/);
          if (explicit?.[2] && explicit[2] !== id && explicit[2] !== input.bank.id) throw new ValidationError("The MCP URL points to a different bank");
          url.pathname = (explicit ? explicit[1] : base) + "/mcp/" + id + "/";
        }
      }
      const draft: Draft = { url: url.href, binding: input.accessRequest, bank: input.bank };
      await deps.db.insert(table).values({ id, companyId, userId, payload: box().seal(JSON.stringify(draft), aad(companyId, userId, id)), expiresAt: new Date(Date.now() + 15 * 60_000) });
      return { draftId: id, origin: url.origin, callbackUrl };
    },
    async cancel(companyId: string, userId: string, id: string) {
      await deps.db.delete(table).where(and(eq(table.companyId, companyId), eq(table.userId, userId), eq(table.id, id)));
    },
    async probe(companyId: string, userId: string, id: string, credential?: Credential): Promise<CustomMcpProbeResult> {
      return withDraft(companyId, userId, id, async (draft, tx) => {
        if (credential) {
          headers(credential);
          draft.credential = credential;
          delete draft.tokens;
          delete draft.verifier;
          await tx.update(table).set({ stateHash: null }).where(eq(table.id, id));
        }
        delete draft.tools;
        const endpoint = new URL(draft.url);
        let challenge: Response | undefined;
        const signal = AbortSignal.timeout(20_000);
        const origins = [endpoint.origin, ...(draft.issuerOrigin && draft.tokens ? [draft.issuerOrigin] : [])];
        const fetchFn = customMcpFetch(origins, signal, response => {
          if (response.status === 401 || response.status === 403) challenge = response;
        }, !!draft.bank);
        const credentialHeaders = headers(draft.credential);
        if (draft.credential?.kind === "saved_bearer") {
          const value = await deps.secrets.readValue(companyId, draft.credential.key, tx);
          if (!value) throw new ValidationError("The selected organization secret is unavailable");
          credentialHeaders.bearerToken = value;
        }
        let session;
        try {
          session = await deps.connector({ transport: "mcp_http", config: { url: endpoint.origin, customMcp: true, bank: draft.bank }, credentials: { url: draft.url, ...credentialHeaders },
            authProvider: draft.tokens ? oauthProvider(draft, callbackUrl, "") : undefined, fetch: fetchFn, signal });
          const tools = await session.listTools();
          if (draft.bank) await session.callTool("recall", { query: "Verify read access to this bank." });
          if (tools.length > 1024 || tools.some(t => !/^[\w.-]{1,128}$/.test(t.name)) || new Set(tools.map(t => t.name)).size !== tools.length || JSON.stringify(tools).length > 4_000_000) return { status: "unsupported", tools: [] };
          if (!draft.tokens && draft.reconnect?.scope && draft.issuerOrigin && draft.publicResource) {
            draft.scope = draft.reconnect.scope;
            return { status: "oauth_offered", tools: [], issuerOrigin: draft.issuerOrigin, requiresPublicResourceConfirmation: new URL(draft.publicResource).pathname !== "/", scopes: draft.scope.split(/\s+/) };
          }
          draft.tools = tools;
          return { status: "discovered", tools: tools.map(t => ({ name: t.name, description: t.description.slice(0, 2000) })) };
        } catch {
          if (!challenge) return { status: "failed", tools: [] };
        } finally { await session?.close().catch(() => undefined); }
        const scheme = challenge.headers.get("www-authenticate");
        if (scheme && !/^Bearer\b/i.test(scheme)) return { status: "unsupported", tools: [] };
        try {
          const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(challenge);
          const discover = customMcpFetch([endpoint.origin], signal);
          let issuer: string | undefined;
          try {
            const metadata = await discoverOAuthProtectedResourceMetadata(endpoint, resourceMetadataUrl ? { resourceMetadataUrl } : {}, discover);
            const resource = new URL(metadata.resource);
            if (resource.origin !== endpoint.origin || (resource.pathname !== "/" && resource.pathname !== endpoint.pathname) || resource.search || resource.hash || resource.username || resource.password) return { status: "unsupported", tools: [] };
            draft.publicResource = resource.href;
            issuer = metadata.authorization_servers?.[0];
          } catch {
            // Servers without RFC 9728 may publish authorization server metadata at the MCP origin.
            if (resourceMetadataUrl || !scheme) return { status: "credentials_required", tools: [] };
            const metadata = await discoverAuthorizationServerMetadata(endpoint.origin, { fetchFn: discover });
            if (metadata?.issuer !== endpoint.origin && metadata?.issuer !== endpoint.origin + "/") return { status: "credentials_required", tools: [] };
            issuer = metadata.issuer;
            draft.publicResource = endpoint.origin + "/";
          }
          if (!issuer) throw new Error("No authorization server");
          const issuerOrigin = customMcpDestination(issuer).url.origin;
          if (draft.issuerOrigin && draft.issuerOrigin !== issuerOrigin) return { status: "unsupported", tools: [] };
          draft.issuerOrigin = issuerOrigin;
          if (resourceMetadataUrl) draft.metadataUrl = resourceMetadataUrl.href;
          const requestedScope = draft.reconnect?.scope ?? scope;
          if (requestedScope) draft.scope = requestedScope;
          return { status: "oauth_offered", tools: [], issuerOrigin: draft.issuerOrigin, requiresPublicResourceConfirmation: new URL(draft.publicResource).pathname !== "/", scopes: requestedScope?.split(/\s+/) ?? [] };
        } catch { return { status: "credentials_required", tools: [] }; }
      });
    },
    async oauth(companyId: string, userId: string, id: string, input: z.infer<typeof CustomMcpOAuth>) {
      return withDraft(companyId, userId, id, async (draft, tx) => {
        if (!draft.issuerOrigin) throw new ConflictError("Check the service for OAuth support first");
        if (draft.publicResource && new URL(draft.publicResource).pathname !== "/" && input.confirmPublicResource !== true) throw new ValidationError("Confirm the endpoint path may appear in the provider sign-in URL");
        if (input.clientSecret && !input.clientId) throw new ValidationError("Enter the registered client ID");
        if (input.clientId) draft.client = { client_id: input.clientId, ...(input.clientSecret ? { client_secret: input.clientSecret } : {}) };
        delete draft.tokens;
        delete draft.tools;
        delete draft.credential;
        const state = newOAuthState();
        let authorizationUrl = "";
        const provider = oauthProvider(draft, callbackUrl, state, url => {
          if (customMcpDestination(url).url.origin !== draft.issuerOrigin || url.searchParams.get("state") !== state || url.searchParams.has("client_secret") || url.searchParams.has("access_token")) throw new Error("Unexpected authorization URL");
          const indicated = url.searchParams.get("resource");
          if (indicated && indicated !== draft.publicResource) throw new Error("Unexpected authorization resource");
          authorizationUrl = url.href;
        });
        try {
          await authFn(provider, { serverUrl: draft.url, ...(draft.metadataUrl ? { resourceMetadataUrl: new URL(draft.metadataUrl) } : {}), ...(draft.scope ? { scope: draft.scope } : {}), fetchFn: customMcpFetch([new URL(draft.url).origin, draft.issuerOrigin]) });
        } catch { throw new ConflictError("The provider could not start sign-in. Check its client registration and callback URL."); }
        if (!authorizationUrl || !draft.verifier) throw new ConflictError("The provider did not start a PKCE sign-in");
        draft.redirectUri = callbackUrl;
        await tx.update(table).set({ stateHash: hash(state) }).where(eq(table.id, id));
        return { authorizationUrl };
      });
    },
    async complete(state: string, code: string | undefined, authorize: (companyId: string) => Promise<string>) {
      const stateHash = hash(state);
      const [row] = await deps.db.select({ id: table.id, companyId: table.companyId }).from(table).where(and(eq(table.stateHash, stateHash), gt(table.expiresAt, new Date())));
      if (!row) throw unavailable();
      const userId = await authorize(row.companyId);
      return withDraft(row.companyId, userId, row.id, async (draft, tx) => {
        const claimed = await tx.update(table).set({ stateHash: null }).where(and(eq(table.id, row.id), eq(table.stateHash, stateHash))).returning({ id: table.id });
        if (!claimed.length || !draft.issuerOrigin || draft.redirectUri !== callbackUrl) throw unavailable();
        try {
          if (!code) return false;
          const result = await authFn(oauthProvider(draft, callbackUrl, state), { serverUrl: draft.url, authorizationCode: code, ...(draft.metadataUrl ? { resourceMetadataUrl: new URL(draft.metadataUrl) } : {}), fetchFn: customMcpFetch([new URL(draft.url).origin, draft.issuerOrigin]) });
          if (draft.scope && draft.tokens?.scope && draft.scope.split(/\s+/).some(scope => !draft.tokens!.scope!.split(/\s+/).includes(scope))) {
            delete draft.tokens;
            return false;
          }
          return result === "AUTHORIZED" && !!draft.tokens;
        } catch { delete draft.tokens; return false; } finally { delete draft.verifier; }
      });
    },
    async save(companyId: string, userId: string, id: string, input: z.infer<typeof CustomMcpSave>, handoff: (binding: AccessConnectBinding, connectionId: string, tx: Tx) => Promise<unknown>) {
      return withDraft(companyId, userId, id, async (draft, tx) => {
        await deps.profiles.ensureDefault(companyId, tx);
        if (input.requestingTeamId || (draft.bank && draft.binding)) {
          if (!draft.bank || !draft.binding || draft.reconnect) throw new ValidationError("Select a bank from the team’s current access request");
          const [request] = await tx.select().from(accessRequests).where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.id, draft.binding.requestId)));
          if (!request || request.teamId !== (input.requestingTeamId ?? null) || request.identity !== "hindsight" ||
            request.target?.resourceId !== draft.bank.id || (request.target.serviceOrigin && request.target.serviceOrigin !== new URL(draft.url).origin)) throw new ConflictError("The team or requested bank changed");
        }
        const selected = new Set(input.operations);
        const tools = draft.tools?.filter(tool => selected.has(tool.name));
        if (!tools || !tools.length || tools.length !== selected.size) throw new ConflictError("Check and select the operations this account offers");
        if (input.researchQuestion && (!draft.binding || !tools.some(tool => classifyRisk(tool) === "read" && acceptsResearchQuestion(tool.inputSchema)))) {
          throw new ValidationError("Start from the team's access request and select a read tool that accepts the research question as query.");
        }
        const credentials = { url: draft.url, ...headers(draft.credential) };
        const savedKey = draft.credential?.kind === "saved_bearer" ? draft.credential.key : undefined;
        const bindings = Object.entries(credentials).map(([path, value], i) => ({ path, value, key: "MCP_" + id.replaceAll("-", "").toUpperCase() + "_" + i }));
        if (draft.reconnect && (!draft.tokens || !draft.client)) throw new ConflictError("Sign in again before reconnecting the account");
        const connectionId = await deps.connections.installCustomMcp(tx, companyId, { id: draft.reconnect?.id ?? id, generation: id, previousGeneration: draft.reconnect?.generation, name: input.name, origin: new URL(draft.url).origin, issuerOrigin: draft.issuerOrigin, oauthResource: draft.publicResource, userId,
          teamId: input.requestingTeamId, bank: draft.bank, authKind: draft.tokens ? "oauth" : draft.credential && draft.credential.kind !== "none" ? "api_key" : "none", credentialKeys: [...bindings.map(b => b.key), ...(savedKey ? [savedKey] : [])], tools });
        for (const binding of draft.reconnect ? [] : bindings) {
          await deps.secrets.put(companyId, binding.key, binding.value, tx);
          await deps.secrets.bind(companyId, { key: binding.key, scope: "company", targetType: "tool_connection", targetId: connectionId, configPath: binding.path, versionSelector: "latest", required: true, label: "Custom MCP account" }, { kind: "user", id: userId }, tx);
        }
        if (savedKey) {
          await deps.secrets.bind(companyId, { key: savedKey, scope: "company", targetType: "tool_connection", targetId: connectionId, configPath: "bearerToken", versionSelector: "latest", required: true, label: "Custom MCP account" }, { kind: "user", id: userId }, tx);
        }
        if (draft.tokens && draft.client) {
          const keys = connectionOAuthKeys(oauthKeyId(connectionId, id));
          await deps.secrets.put(companyId, keys.client, JSON.stringify(draft.client), tx);
          await deps.secrets.put(companyId, keys.tokens, JSON.stringify(draft.tokens), tx);
        }
        if (draft.binding && await handoff(draft.binding, connectionId, tx) === false) throw new ConflictError("The access request changed. Reopen it before adding this connection.");
        await tx.delete(table).where(eq(table.id, id));
        return { connectionId };
      });
    },
  };
}
export type CustomMcpService = ReturnType<typeof createCustomMcpService>;
