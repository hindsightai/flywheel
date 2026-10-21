import type { AggregatorMessageCode, AggregatorProvider } from "@hindsight-os/shared";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { McpConnector, McpSession } from "../mcp/client";

/**
 * What one check of an aggregator account came back with.
 *
 * The failure half carries a *code*, never the provider's own words. That is a security property rather than a
 * stylistic one: Composio's REST errors quote a masked fragment of the key you sent back at you, and an MCP
 * transport error carries the whole response body. Nothing a provider says about a credential reaches our logs,
 * our database or our page.
 */
export type AggregatorProbe =
  | { ok: true; toolCount: number }
  | { ok: false; code: Extract<AggregatorMessageCode, "key_rejected" | "provider_error" | "unreachable">; params: Record<string, string | number> };

export interface AggregatorProviderDescriptor {
  provider: AggregatorProvider;
  /** The provider's own name for itself. Used in logs; the page reads its own `en.json` key. */
  label: string;
  /** Where the key lives in the vault. Fixed per provider, so this page and the Secrets page name the same thing. */
  secretKey: string;
  /**
   * The MCP endpoint, when the provider has one address for everybody. Composio does — every account reaches the
   * same `connect.composio.dev` and the key is what identifies you. Arcade does not: a gateway is something the
   * operator creates, with the tools they chose on it, so its URL is theirs and has to be supplied.
   */
  defaultUrl: string | null;
  /** Shown in the URL field when there is no default to prefill. */
  urlPlaceholder: string;
  /** Where the operator gets a key, so nobody has to go hunting for it mid-form. */
  apiKeyUrl: string;
  /**
   * Whether the provider needs to be told who the tools act as. Arcade does: every authorization it holds belongs
   * to a user, and a request that names nobody resolves to nobody's accounts.
   */
  requiresUserId: boolean;
  /**
   * Whether the provider can be connected by signing in rather than by pasting a key. Where it can, that is the
   * path it offers first and the one an operator will already have used, so it is what our page leads with.
   */
  supportsOAuth: boolean;
  /**
   * How the credential is presented to the MCP server, as the `headers.<name>` paths our connector turns into
   * real headers. Composio names its own header on the page the key is copied from; Arcade uses a bearer token
   * and the acting user beside it.
   */
  headers(input: { apiKey: string; userId: string | null }): Record<string, string>;
  /**
   * The vault key the account's *tool connection* binds, and the path it binds it at.
   *
   * A binding resolves to exactly what the header carries — nothing between the vault and the socket adds a
   * scheme or a prefix — so what is stored under this key is the whole header value. Composio's header is the
   * key the operator pasted, so there is nothing to derive and `headerValue` is the identity. Arcade's is a
   * bearer token, so its key is its own and is rewritten wherever the credential behind it is: on `connect` for
   * a pasted key, and in the OAuth store's `writeTokens` for a sign-in, which is also where the SDK's silent
   * refresh lands.
   */
  connectionCredential: { secretKey: string; configPath: string; headerValue(credential: string): string };
  /**
   * Whether the credential travels in a header or *is the address*.
   *
   * Zapier is the second kind and it is not an edge case, it is how Zapier works: an operator creates a server
   * in Zapier's console and is handed one string, `https://mcp.zapier.com/api/mcp/s/<token>/mcp`, with no key to
   * paste separately and nothing to put in a header. So the whole URL is the credential, it lives in the vault,
   * and `publicUrl` below decides what may be shown instead.
   */
  credentialPlacement: "header" | "url";
  /**
   * What may be stored outside the vault and shown on a page, given what the operator supplied.
   *
   * For a header provider the address is not secret and this is the identity. For Zapier it is the origin alone:
   * everything after the host is where the token lives, and `config` is read back by every page that lists
   * connections. The connector checks the stored address against this one before dialling, so narrowing it to an
   * origin is also what makes that check meaningful.
   */
  publicUrl(supplied: string): string;
  /**
   * Headers the connection needs that are not credentials. They live in the connection's `config`, which is read
   * back by every page that lists connections and therefore may never hold a secret — an acting user is an
   * identifier the operator typed, and putting it in the vault would be claiming otherwise.
   */
  connectionHeaders(input: { userId: string | null }): Record<string, string>;
}

/** An MCP handshake that has not finished by now is not something to make an operator watch a spinner for. */
export const PROBE_TIMEOUT_MS = 20_000;

/**
 * Whether a failed handshake was about the credential.
 *
 * This is the one genuinely awkward part of checking over MCP rather than over HTTP: there is no status code to
 * read, only a transport error whose message quotes the response. So the message is *matched* and then thrown
 * away — what survives is a code. Matching is deliberately narrow, and anything unrecognised becomes
 * `provider_error`, which tells the operator to retry rather than sending them to rotate a key that was fine.
 */
export function classifyProbeFailure(error: unknown): Extract<AggregatorMessageCode, "key_rejected" | "provider_error" | "unreachable"> {
  const message = error instanceof Error ? error.message : String(error);
  if (/\b401\b|\b403\b|unauthoriz|authorization required|invalid api key|forbidden/i.test(message)) return "key_rejected";
  if (/econnrefused|enotfound|eai_again|etimedout|abort|fetch failed|socket hang up|network/i.test(message)) return "unreachable";
  return "provider_error";
}

/**
 * Composio. An MCP server, not a REST API — which is the whole correction in this file.
 *
 * The first build checked `GET /api/v3.1/toolkits` with an `x-api-key`, because that is what Composio's REST
 * reference documents. It refuses the key an operator actually has: the one on Composio's own "Sessions & API
 * Key" page is a *consumer* key for MCP clients, sent as `x-consumer-api-key`, and the REST backend does not
 * recognise that header at all — it answers `Auth_NoAuthProvided`, as if nothing had been sent. Paperclip has
 * always treated Composio as a remote MCP connector. Reading that first would have saved the round trip.
 */
const composio: AggregatorProviderDescriptor = {
  provider: "composio",
  label: "Composio",
  secretKey: "COMPOSIO_API_KEY",
  defaultUrl: "https://connect.composio.dev/mcp",
  urlPlaceholder: "https://connect.composio.dev/mcp",
  apiKeyUrl: "https://platform.composio.dev",
  requiresUserId: false,
  // Composio's consumer key *is* the credential its MCP endpoint wants, and signing in produces nothing else.
  supportsOAuth: false,
  headers: ({ apiKey }) => ({ "headers.x-consumer-api-key": apiKey }),
  connectionCredential: { secretKey: "COMPOSIO_API_KEY", configPath: "headers.x-consumer-api-key", headerValue: (credential) => credential },
  connectionHeaders: () => ({}),
  credentialPlacement: "header",
  publicUrl: (supplied) => supplied,
};

/**
 * Arcade, as Paperclip sets it up: an API key and a user id, which is the whole of `arcadeDiscoverySetupSchema`
 * there. Three differences from Composio, all of them load-bearing:
 *
 * - a bearer token rather than a named header;
 * - no default address, because a gateway is created by the operator with the tools they chose on it;
 * - **an acting user.** Arcade resolves every app authorization it holds against a user id, so a gateway asked
 *   who it is working for by nobody answers for nobody. It goes on every request, the handshake included.
 *
 * Arcade's own setup screen offers OAuth first and API-key headers as the alternative for "an MCP client without
 * OAuth". The OAuth choices there decide how *people* sign in to a gateway; this is a server opening a session on
 * a company's behalf, which is the case the header option exists for, and the case Paperclip uses.
 */
const arcade: AggregatorProviderDescriptor = {
  provider: "arcade",
  label: "Arcade",
  secretKey: "ARCADE_API_KEY",
  defaultUrl: null,
  urlPlaceholder: "https://api.arcade.dev/mcp/your-gateway",
  apiKeyUrl: "https://app.arcade.dev",
  requiresUserId: true,
  supportsOAuth: true,
  headers: ({ apiKey, userId }) => ({ "headers.authorization": `Bearer ${apiKey}`, ...(userId ? { "headers.Arcade-User-ID": userId } : {}) }),
  // Its own key rather than `ARCADE_API_KEY`, because the two paths put different credentials behind the same
  // header: a pasted key on one, an access token on the other, and a connection should not have to know which.
  connectionCredential: { secretKey: "ARCADE_MCP_AUTHORIZATION", configPath: "headers.authorization", headerValue: (credential) => `Bearer ${credential}` },
  connectionHeaders: ({ userId }) => (userId ? { "Arcade-User-ID": userId } : {}),
  credentialPlacement: "header",
  publicUrl: (supplied) => supplied,
};

/**
 * Zapier. The only provider whose credential is its address.
 *
 * There is no key and no sign-in: an operator builds a server in Zapier's console, choosing which of their
 * connected apps it exposes, and Zapier hands back a URL with the token inside it. Paperclip's own definition
 * says the same thing in one line — *"Use the complete provider-generated MCP URL from Zapier"*, auth `none`,
 * risk S3 — and S3 is the right tier precisely because the address is the secret.
 *
 * Which is why `publicUrl` is the origin. Everything our own pages display about this connection is
 * `https://mcp.zapier.com`; the string that can open it never leaves the vault.
 */
const zapier: AggregatorProviderDescriptor = {
  provider: "zapier",
  label: "Zapier",
  secretKey: "ZAPIER_MCP_URL",
  defaultUrl: null,
  urlPlaceholder: "https://mcp.zapier.com/api/mcp/s/.../mcp",
  apiKeyUrl: "https://mcp.zapier.com",
  requiresUserId: false,
  // Zapier's MCP endpoint has no authorization server; the token in the URL is the whole of its authentication.
  supportsOAuth: false,
  // Nothing. A header here would be a second credential Zapier does not issue.
  headers: () => ({}),
  connectionCredential: { secretKey: "ZAPIER_MCP_URL", configPath: "url", headerValue: (credential) => credential },
  connectionHeaders: () => ({}),
  credentialPlacement: "url",
  publicUrl: (supplied) => new URL(supplied).origin,
};

/**
 * Executor. An MCP server the operator hosts or is given, reached by signing in to it.
 *
 * Unlike Zapier its address carries nothing secret, and unlike Composio there is no key to paste: Paperclip
 * offers it as a URL plus dynamic client registration, which is the OAuth path this product already has. So
 * this descriptor is the plainest of the four — an address the operator supplies and a sign-in.
 */
const executor: AggregatorProviderDescriptor = {
  provider: "executor",
  label: "Executor",
  secretKey: "EXECUTOR_MCP_AUTHORIZATION",
  defaultUrl: null,
  urlPlaceholder: "https://your-executor.example.com/mcp",
  apiKeyUrl: "https://executor.sh/docs/mcp-proxy",
  requiresUserId: false,
  supportsOAuth: true,
  headers: ({ apiKey }) => ({ "headers.authorization": `Bearer ${apiKey}` }),
  connectionCredential: { secretKey: "EXECUTOR_MCP_AUTHORIZATION", configPath: "headers.authorization", headerValue: (credential) => `Bearer ${credential}` },
  connectionHeaders: () => ({}),
  credentialPlacement: "header",
  publicUrl: (supplied) => supplied,
};

export const AGGREGATOR_DESCRIPTORS: Record<AggregatorProvider, AggregatorProviderDescriptor> = { composio, arcade, zapier, executor };

/**
 * Open a session, count what is on the other end, close it.
 *
 * The count is the answer to "what did connecting this get me", and it is the same number our tool catalogue
 * would store for this connection, because it comes from the same handshake rather than from a second API.
 */
export async function probeAggregator(input: {
  provider: AggregatorProvider;
  /** Null where the account signs in rather than carrying a key; the OAuth client supplies the credential then. */
  apiKey: string | null;
  userId: string | null;
  url: string;
  connector: McpConnector;
  authProvider?: OAuthClientProvider | undefined;
  signal: AbortSignal;
}): Promise<AggregatorProbe> {
  const descriptor = AGGREGATOR_DESCRIPTORS[input.provider];
  let session: McpSession | null = null;
  try {
    session = await input.connector({
      transport: "mcp_http",
      config: { url: descriptor.publicUrl(input.url) },
      // A url-placed credential is dialled, not sent: the connector resolves it and checks it against the
      // configured origin, which is why the config above is narrowed first.
      credentials:
        input.apiKey === null
          ? {}
          : descriptor.credentialPlacement === "url"
            ? { url: input.apiKey }
            : descriptor.headers({ apiKey: input.apiKey, userId: input.userId }),
      ...(input.authProvider ? { authProvider: input.authProvider } : {}),
      signal: input.signal,
    });
    return { ok: true, toolCount: (await session.listTools()).length };
  } catch (error) {
    return { ok: false, code: classifyProbeFailure(error), params: {} };
  } finally {
    // A session left open is a socket nobody closes, and a failure to close is not a failure of the check.
    await session?.close().catch(() => undefined);
  }
}
