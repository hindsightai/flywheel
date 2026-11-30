import { and, asc, eq } from "drizzle-orm";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { aggregatorAccounts, newId, type Database } from "@hindsight-os/db";
import { AGGREGATOR_PROVIDERS, type AggregatorAccount, type AggregatorAuthKind, type AggregatorMessageCode, type AggregatorProvider, type AggregatorStatus, type CompanySecretBindingCreate } from "@hindsight-os/shared";
import type { McpConnector } from "../mcp/client";
import { NotFoundError, ValidationError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { AGGREGATOR_DESCRIPTORS, PROBE_TIMEOUT_MS, probeAggregator, type AggregatorProbe } from "./aggregator-providers";
import { createAggregatorOAuthProvider, newOAuthState, oauthRedirectUri, oauthSecretKeys, type AggregatorOAuthStore } from "./aggregator-oauth";
import type { ToolConnectionsService } from "./tool-connections";
import type { ToolProfilesService } from "./tool-profiles";

export interface AggregatorsServiceDeps {
  db: Database;
  /** Only the methods this needs, so nothing here can reach the rest of the vault. */
  secrets: {
    put(companyId: string, key: string, value: string): Promise<void>;
    readValue(companyId: string, key: string): Promise<string | null>;
    remove(companyId: string, key: string): Promise<void>;
    /** The credential a connection opens its session with, named rather than handed over. */
    bind(companyId: string, input: CompanySecretBindingCreate, actor: null): Promise<unknown>;
    /** Which paths are already bound, so connecting a second time does not try to bind the same one twice. */
    bindings(companyId: string, filter: { targetType?: string | undefined; targetId?: string | undefined }): Promise<Array<{ configPath: string }>>;
  };
  /**
   * The tool layer, which is where a connected account becomes something an agent can actually call. An
   * aggregator *is* a tool connection — see `publish` below — and these are the calls that make it one.
   */
  toolConnections: Pick<ToolConnectionsService, "listApplications" | "createApplication" | "listConnections" | "createConnection" | "patchConnection" | "deleteConnection" | "refreshCatalog">;
  /**
   * Only the seed. A company whose rulebook is empty denies every tool with `no_profile`, so the first
   * connection it makes brings one allow-all profile with it — otherwise this page's own promise, that
   * connecting an aggregator makes its tools available to the agents, is not true.
   */
  toolProfiles: Pick<ToolProfilesService, "ensureDefault">;
  log: { info(message: string, fields?: Record<string, unknown>): void; warn(message: string, fields?: Record<string, unknown>): void };
  /** The same connector the tool layer uses: an aggregator is an MCP server, and this is how we open one. */
  mcp: McpConnector;
  /** Where an authorization server sends the browser back. Derived from the instance's own public address. */
  publicUrl: string;
  /**
   * The SDK's OAuth orchestrator, injected so a test can stand in for it. Nothing here reimplements discovery,
   * registration, PKCE or the exchange — this seam exists so the few decisions that *are* ours can be asserted
   * without a live authorization server.
   */
  authFn?: typeof auth | undefined;
  /**
   * The pending connect a sign-in carries. Late-bound: the pending service needs the connect service, and
   * `app.ts` builds that after this one.
   */
  pendingConnects?: { attachState(companyId: string, id: string, state: string): Promise<void> } | undefined;
}

type Row = typeof aggregatorAccounts.$inferSelect;

/** A probe's outcome, turned into the two columns the page reads: a status and a message code. */
function outcome(probe: AggregatorProbe): { status: AggregatorStatus; messageCode: AggregatorMessageCode; messageParams: Record<string, string | number> } {
  if (probe.ok) return { status: "connected", messageCode: "connected", messageParams: { tools: probe.toolCount } };
  // A refused credential is the operator's problem; everything else is the provider's, and the two must not read alike.
  if (probe.code === "key_rejected") return { status: "rejected", messageCode: "key_rejected", messageParams: {} };
  return { status: "unreachable", messageCode: probe.code, messageParams: probe.params };
}

export function createAggregatorsService(deps: AggregatorsServiceDeps) {
  const { db } = deps;
  const authFn = deps.authFn ?? auth;

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Organization not found", { companyId });
  }

  const toAccount = (provider: AggregatorProvider, row: Row | undefined): AggregatorAccount => ({
    provider,
    status: (row?.status ?? "not_connected") as AggregatorStatus,
    secretKey: AGGREGATOR_DESCRIPTORS[provider].secretKey,
    authKind: (row?.authKind ?? (AGGREGATOR_DESCRIPTORS[provider].supportsOAuth ? "oauth" : "api_key")) as AggregatorAuthKind,
    supportsOAuth: AGGREGATOR_DESCRIPTORS[provider].supportsOAuth,
    url: row?.url ?? AGGREGATOR_DESCRIPTORS[provider].defaultUrl,
    userId: row?.userId ?? null,
    toolCount: row?.toolCount ?? null,
    messageCode: (row?.messageCode ?? "not_connected") as AggregatorMessageCode,
    messageParams: row?.messageParams ?? {},
    checkedAt: row?.checkedAt?.toISOString() ?? null,
    updatedAt: row?.updatedAt?.toISOString() ?? null,
  });

  const rows = async (companyId: string): Promise<Row[]> => db.select().from(aggregatorAccounts).where(eq(aggregatorAccounts.companyId, companyId)).orderBy(asc(aggregatorAccounts.provider));
  const findRow = async (companyId: string, provider: AggregatorProvider): Promise<Row | undefined> =>
    (await db.select().from(aggregatorAccounts).where(and(eq(aggregatorAccounts.companyId, companyId), eq(aggregatorAccounts.provider, provider))))[0];

  /**
   * Where to look. A provider with a fixed address needs nothing from the operator; a gateway is theirs, and
   * asking for it is better than guessing an address that will refuse them for a reason they cannot see.
   */
  function resolveUrl(provider: AggregatorProvider, supplied: string | undefined, existing: string | null | undefined): string {
    const url = supplied ?? existing ?? AGGREGATOR_DESCRIPTORS[provider].defaultUrl;
    if (!url) throw new ValidationError("This provider needs the address of your own gateway", { fields: [{ path: "url", message: "Enter the MCP gateway URL from your account" }] });
    return url;
  }

  /**
   * Who the tools act as. Refused rather than defaulted, because a gateway asked to act for nobody answers for
   * nobody: the handshake succeeds, no accounts resolve, and the operator is told everything is fine.
   */
  function resolveUserId(provider: AggregatorProvider, supplied: string | undefined, existing: string | null | undefined): string | null {
    if (!AGGREGATOR_DESCRIPTORS[provider].requiresUserId) return null;
    const userId = supplied ?? existing ?? null;
    if (!userId) throw new ValidationError("This provider needs to know who its tools act as", { fields: [{ path: "userId", message: "Enter the Arcade user the agents should act as" }] });
    return userId;
  }

  /**
   * One company's OAuth state for one aggregator, kept in the vault beside its API key. A registration and a
   * refresh token are credentials in every sense that matters, so they live where credentials live rather than
   * in a column somebody could read off a screen.
   */
  function oauthStore(companyId: string, provider: AggregatorProvider): AggregatorOAuthStore {
    const keys = oauthSecretKeys(provider);
    const read = async <T>(key: string): Promise<T | undefined> => {
      const raw = await deps.secrets.readValue(companyId, key);
      if (!raw) return undefined;
      try {
        return JSON.parse(raw) as T;
      } catch {
        // Unreadable state is state we do not have: better to register again than to fail every request forever.
        return undefined;
      }
    };
    return {
      readClient: () => read<OAuthClientInformationMixed>(keys.client),
      writeClient: (client) => deps.secrets.put(companyId, keys.client, JSON.stringify(client)),
      readTokens: () => read<OAuthTokens>(keys.tokens),
      writeTokens: async (tokens) => {
        await deps.secrets.put(companyId, keys.tokens, JSON.stringify(tokens));
        // The connection opens its session with a bearer header and nothing else, so the token behind that
        // header is rewritten wherever the tokens are. That includes the SDK's own silent refresh, which is the
        // only other writer: derive it anywhere else and the connection goes stale an hour after a sign-in.
        const credential = AGGREGATOR_DESCRIPTORS[provider].connectionCredential;
        await deps.secrets.put(companyId, credential.secretKey, credential.headerValue(tokens.access_token));
      },
      readVerifier: async () => (await deps.secrets.readValue(companyId, keys.verifier)) ?? undefined,
      writeVerifier: (verifier) => deps.secrets.put(companyId, keys.verifier, verifier),
    };
  }

  const oauthProvider = (companyId: string, provider: AggregatorProvider, state: string, onAuthorizationUrl?: (url: URL) => void) =>
    createAggregatorOAuthProvider({ store: oauthStore(companyId, provider), redirectUri: oauthRedirectUri(deps.publicUrl), state, ...(onAuthorizationUrl ? { onAuthorizationUrl } : {}) });

  /** A signed-in account opens its session with the OAuth client; a keyed one passes headers. Nothing else differs. */
  async function checkOAuth(companyId: string, provider: AggregatorProvider, url: string): Promise<AggregatorProbe> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      return await probeAggregator({ provider, apiKey: null, userId: null, url, connector: deps.mcp, authProvider: oauthProvider(companyId, provider, newOAuthState()), signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function check(provider: AggregatorProvider, apiKey: string, url: string, userId: string | null): Promise<AggregatorProbe> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      return await probeAggregator({ provider, apiKey, userId, url, connector: deps.mcp, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  /** The connection this company's account for a provider owns, if it has made one. One per application key. */
  const connectionFor = async (companyId: string, provider: AggregatorProvider) => (await deps.toolConnections.listConnections(companyId)).find((connection) => connection.applicationKey === provider);

  /**
   * Make the account a tool connection, and read its catalogue through it.
   *
   * This is the correction at the centre of this file. An aggregator account used to be a row *beside* the tool
   * model rather than inside it, on the reasoning that a connection is one reachable service and an aggregator
   * is the thing that offers services. The consequence was nineteen connected tools nobody could call: a tool
   * reaches an agent through `GET /agents/me/tools`, which reads catalogue entries, and a catalogue entry
   * belongs to a connection. An account that is not a connection is an account no agent will ever see.
   *
   * So a successful handshake writes one: the application the tool names are prefixed with, the connection
   * itself, a binding naming the vault key its header carries, and a refresh that turns the handshake into
   * catalogue rows. None of it is new machinery — it is the same path an operator's own connection takes.
   */
  async function publish(companyId: string, provider: AggregatorProvider, url: string, userId: string | null): Promise<void> {
    const descriptor = AGGREGATOR_DESCRIPTORS[provider];
    const credential = descriptor.connectionCredential;
    const headers = descriptor.connectionHeaders({ userId });
    // `config` is read back by every page that lists connections, so the address and the acting user go here and
    // the credential never does: `credentialKeys` names a vault key and the binding below says where it lands.
    const config = { url, ...(Object.keys(headers).length > 0 ? { headers } : {}) };

    const applications = await deps.toolConnections.listApplications(companyId);
    const application =
      applications.find((candidate) => candidate.key === provider)
      ?? (await deps.toolConnections.createApplication(companyId, { key: provider, name: descriptor.label, description: "", type: "mcp_http", status: "active" }));

    const existing = await connectionFor(companyId, provider);
    const connection =
      existing
      ?? (await deps.toolConnections.createConnection(companyId, {
        applicationId: application.id,
        name: descriptor.label,
        description: "",
        transport: "mcp_http",
        authKind: "api_key",
        credentialPolicy: "shared",
        config,
        credentialKeys: [credential.secretKey],
        stdioTemplateKey: null,
      }));
    // A create answers a draft that is turned off, which is right for a connection an operator is still filling
    // in and wrong for one whose handshake just succeeded. The same patch re-states the address, because
    // connecting again is how an operator moves an Arcade gateway or changes who its tools act as.
    await deps.toolConnections.patchConnection(companyId, connection.id, { config, credentialKeys: [credential.secretKey], enabled: true, status: "active" });

    const bound = await deps.secrets.bindings(companyId, { targetType: "tool_connection", targetId: connection.id });
    if (!bound.some((binding) => binding.configPath === credential.configPath)) {
      await deps.secrets.bind(companyId, { key: credential.secretKey, scope: "company", targetType: "tool_connection", targetId: connection.id, configPath: credential.configPath, versionSelector: "latest", required: true, label: descriptor.label }, null);
    }
    await deps.toolConnections.refreshCatalog(companyId, connection.id);
    // After the catalogue, so the profile it seeds is bound over tools that already exist.
    await deps.toolProfiles.ensureDefault(companyId);
  }

  /** Every write lands in one upsert, so a provider is never half-connected: the address, the state and the check move together. */
  async function save(companyId: string, provider: AggregatorProvider, url: string, userId: string | null, probe: AggregatorProbe, authKind: AggregatorAuthKind = "api_key"): Promise<AggregatorAccount> {
    const { status, messageCode, messageParams } = outcome(probe);
    const common = { status, messageCode, messageParams, url, userId, authKind, checkedAt: new Date(), updatedAt: new Date() };
    const [row] = await db
      .insert(aggregatorAccounts)
      .values({ id: newId(), companyId, provider, secretKey: AGGREGATOR_DESCRIPTORS[provider].secretKey, toolCount: probe.ok ? probe.toolCount : null, ...common })
      .onConflictDoUpdate({
        target: [aggregatorAccounts.companyId, aggregatorAccounts.provider],
        // A failed check leaves the last good count alone: it was true when it was written, and blanking it turns
        // "we could not reach Composio" into "you have nothing", which is a different claim.
        set: probe.ok ? { ...common, toolCount: probe.toolCount } : common,
      })
      .returning();
    // A handshake that worked is the moment this account becomes callable, and it is callable as a tool
    // connection or not at all. Every path that reaches a good probe — a pasted key, a recheck, a sign-in —
    // goes through here, so there is one place that has to remember.
    if (probe.ok) await publish(companyId, provider, url, userId);
    return toAccount(provider, row);
  }

  return {
    /** Both providers, always, connected or not: the page shows what a company *could* connect, not only what it has. */
    async list(companyId: string): Promise<AggregatorAccount[]> {
      await requireCompany(companyId);
      const existing = new Map((await rows(companyId)).map((row) => [row.provider, row]));
      return AGGREGATOR_PROVIDERS.map((provider) => toAccount(provider, existing.get(provider)));
    },

    /**
     * Store the key and check it, in that order and never only one of the two.
     *
     * Checking first and storing on success would be tidier and is wrong: a key that works but cannot be saved
     * leaves the operator looking at a success they do not have, and a provider that is briefly down would refuse
     * a key that is perfectly good. So the key is kept — it is the operator's, and they typed it deliberately —
     * and the row records what the check actually found.
     */
    async connect(companyId: string, provider: AggregatorProvider, input: { apiKey?: string | undefined; url?: string | undefined; userId?: string | undefined }): Promise<AggregatorAccount> {
      await requireCompany(companyId);
      const descriptor = AGGREGATOR_DESCRIPTORS[provider];
      const existing = await findRow(companyId, provider);
      /**
       * What the operator actually pasted, which is not always a key.
       *
       * Zapier issues one string and it is a URL: there is no key field to fill, and asking for one would be
       * asking for something that does not exist. So for a url-placed provider the address *is* the credential,
       * and the stored address is deliberately not the one any page will show.
       */
      const secret = descriptor.credentialPlacement === "url" ? input.url : input.apiKey;
      if (!secret) {
        throw descriptor.credentialPlacement === "url"
          ? new ValidationError("This provider is reached by its own generated address", { fields: [{ path: "url", message: "Paste the complete MCP URL from your account" }] })
          : new ValidationError("This provider needs a key", { fields: [{ path: "apiKey", message: "Enter the API key from your account" }] });
      }
      // Resolved before anything is written, so a missing field refuses the whole connect rather than storing a
      // credential against an account that cannot be opened. A url provider's own address is the secret, so the
      // public form is what the row and the config keep.
      const full = descriptor.credentialPlacement === "url" ? secret : resolveUrl(provider, input.url, existing?.url);
      const url = descriptor.publicUrl(full);
      const userId = resolveUserId(provider, input.userId, existing?.userId);
      await deps.secrets.put(companyId, descriptor.secretKey, secret);
      // The connection's credential is the whole value behind its binding, which for a bearer provider is not
      // the key that was pasted and for Zapier is the entire address. Where it is the same — Composio — this
      // writes the same value to the same key and nothing happens.
      const credential = descriptor.connectionCredential;
      await deps.secrets.put(companyId, credential.secretKey, credential.headerValue(secret));
      const probe = await check(provider, secret, full, userId);
      const account = await save(companyId, provider, url, userId, probe, "api_key");
      // Neither the key nor the address is a field here and never will be; `ok` is the only thing worth recording.
      deps.log.info("aggregator account connected", { companyId, provider, ok: probe.ok, status: account.status });
      return account;
    },

    /** Re-run the check against the key already in the vault. Nothing is written if there is no key to check. */
    async recheck(companyId: string, provider: AggregatorProvider): Promise<AggregatorAccount> {
      await requireCompany(companyId);
      const existing = await findRow(companyId, provider);
      const url = resolveUrl(provider, undefined, existing?.url);
      if (existing?.authKind === "oauth") {
        return save(companyId, provider, url, existing.userId, await checkOAuth(companyId, provider, url), "oauth");
      }
      const apiKey = await deps.secrets.readValue(companyId, AGGREGATOR_DESCRIPTORS[provider].secretKey);
      if (!apiKey) throw new NotFoundError("No account is connected for this provider", { provider });
      const userId = resolveUserId(provider, undefined, existing?.userId);
      return save(companyId, provider, url, userId, await check(provider, apiKey, url, userId));
    },

    /**
     * Begin a browser sign-in: discover, register if we have not before, and build the authorization URL.
     *
     * The URL comes back rather than being redirected to, because this is an API call with no browser attached.
     * The row is written first, with the state on it, so the callback — which arrives as a bare GET carrying
     * nothing but `code` and `state` — can find its way back to this company and this provider.
     */
    async startOAuth(companyId: string, provider: AggregatorProvider, suppliedUrl: string | undefined, pendingId?: string | undefined): Promise<{ authorizationUrl: string }> {
      await requireCompany(companyId);
      const descriptor = AGGREGATOR_DESCRIPTORS[provider];
      if (!descriptor.supportsOAuth) throw new ValidationError("This provider is connected with a key, not a sign-in", { fields: [{ path: "provider", message: `${descriptor.label} has no sign-in to start` }] });
      const existing = await findRow(companyId, provider);
      const url = resolveUrl(provider, suppliedUrl, existing?.url);
      const state = newOAuthState();

      let authorizationUrl: URL | null = null;
      const result = await authFn(oauthProvider(companyId, provider, state, (value) => (authorizationUrl = value)), { serverUrl: url });
      // `AUTHORIZED` means stored tokens were still good; there is nothing for the operator to do but we have no
      // URL to send them to either, so say so rather than hand back an empty string.
      if (result === "AUTHORIZED" || !authorizationUrl) throw new ValidationError("This account is already signed in", { fields: [{ path: "provider", message: "Check the connection instead of signing in again" }] });

      await db
        .insert(aggregatorAccounts)
        .values({ id: newId(), companyId, provider, secretKey: descriptor.secretKey, authKind: "oauth", url, oauthState: state, status: "not_connected", messageCode: "not_connected", messageParams: {} })
        .onConflictDoUpdate({ target: [aggregatorAccounts.companyId, aggregatorAccounts.provider], set: { authKind: "oauth", url, oauthState: state, updatedAt: new Date() } });
      // The callback finds the pending connect by the same state, and resumes it.
      if (pendingId) await deps.pendingConnects?.attachState(companyId, pendingId, state);
      return { authorizationUrl: (authorizationUrl as URL).toString() };
    },

    /**
     * Finish a browser sign-in. Called by the callback route with whatever the authorization server sent back.
     *
     * The state is the only thing that identifies the account, so an unknown one is refused rather than guessed
     * at — a callback we cannot place is a callback that is not ours.
     */
    async completeOAuth(state: string, code: string): Promise<{ companyId: string; provider: AggregatorProvider; account: AggregatorAccount }> {
      const [row] = await db.select().from(aggregatorAccounts).where(eq(aggregatorAccounts.oauthState, state));
      if (!row) throw new NotFoundError("No sign-in is in progress", {});
      const provider = row.provider as AggregatorProvider;
      const url = row.url ?? AGGREGATOR_DESCRIPTORS[provider].defaultUrl;
      if (!url) throw new NotFoundError("No sign-in is in progress", {});

      await authFn(oauthProvider(row.companyId, provider, state), { serverUrl: url, authorizationCode: code });
      // The verifier was for this one authorization and is worthless now; the state with it.
      await deps.secrets.remove(row.companyId, oauthSecretKeys(provider).verifier).catch(() => undefined);
      await db.update(aggregatorAccounts).set({ oauthState: null, updatedAt: new Date() }).where(eq(aggregatorAccounts.id, row.id));

      // "oauth" explicitly: `save` defaults to the key path, and an account saved as keyed after a sign-in offers
      // the operator a Replace key button for a key that does not exist.
      const account = await save(row.companyId, provider, url, row.userId, await checkOAuth(row.companyId, provider, url), "oauth");
      deps.log.info("aggregator account signed in", { companyId: row.companyId, provider, status: account.status });
      return { companyId: row.companyId, provider, account };
    },

    /** Disconnect: the connection and the keys leave, and the row goes back to never-connected rather than to a failure. */
    async disconnect(companyId: string, provider: AggregatorProvider): Promise<AggregatorAccount> {
      await requireCompany(companyId);
      // The connection goes first, and not only for tidiness: it holds a *required* binding on the credential,
      // and the vault refuses to drop a key something still needs. Deleting it takes the catalogue entries, the
      // grants and the bindings with it, so no agent is left holding a tool that cannot open.
      const connection = await connectionFor(companyId, provider);
      if (connection) await deps.toolConnections.deleteConnection(companyId, connection.id);
      const descriptor = AGGREGATOR_DESCRIPTORS[provider];
      const storedKeys = [descriptor.secretKey, descriptor.connectionCredential.secretKey].filter((key, index, all) => all.indexOf(key) === index);
      for (const key of storedKeys) {
        try {
          await deps.secrets.remove(companyId, key);
        } catch (error) {
          // The vault refuses to drop a key something still needs. That is a real answer, and it belongs to the caller.
          if (error instanceof NotFoundError) deps.log.warn("no stored key to remove", { companyId, provider });
          else throw error;
        }
      }
      await db.delete(aggregatorAccounts).where(and(eq(aggregatorAccounts.companyId, companyId), eq(aggregatorAccounts.provider, provider)));
      return toAccount(provider, undefined);
    },
  };
}

export type AggregatorsService = ReturnType<typeof createAggregatorsService>;
