import { randomUUID } from "node:crypto";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { AggregatorProvider } from "@hindsight-os/shared";

/**
 * The OAuth half of connecting an aggregator — the half that means an operator never makes an API key.
 *
 * Arcade's own setup screen offers OAuth first and API-key headers as the fallback "for an MCP client without
 * OAuth". Paperclip takes the first path, and so does anyone connecting Arcade by hand: you click connect, a
 * browser opens, you sign in, and no key is ever created. We were the client without OAuth, which is why our
 * dialog asked for something Arcade had not asked Chris for.
 *
 * None of the protocol is written here. `@modelcontextprotocol/sdk`'s `client/auth.js` already does
 * protected-resource and authorization-server discovery, dynamic client registration, PKCE, the code exchange
 * and the refresh; `StreamableHTTPClientTransport` takes an `authProvider` and uses it on every request.
 * Paperclip hand-rolled all of that because it owns its MCP transport. We own this file instead: where the
 * client registration, the tokens and the in-flight verifier live, and nothing else.
 */

/** What one company's OAuth state for one aggregator looks like at rest. Credentials live in the vault. */
export interface AggregatorOAuthStore {
  /** The dynamic registration, which identifies us to that authorization server and is reusable. */
  readClient(): Promise<OAuthClientInformationMixed | undefined>;
  writeClient(client: OAuthClientInformationMixed): Promise<void>;
  readTokens(): Promise<OAuthTokens | undefined>;
  writeTokens(tokens: OAuthTokens): Promise<void>;
  /** The PKCE verifier, which is in flight for exactly one authorization and is useless afterwards. */
  readVerifier(): Promise<string | undefined>;
  writeVerifier(verifier: string): Promise<void>;
}

/** Where an authorization server sends the browser back. One address for every provider; `state` says which. */
export const oauthCallbackPath = "/api/v1/oauth/callback";
export const oauthRedirectUri = (publicUrl: string): string => `${publicUrl.replace(/\/+$/, "")}${oauthCallbackPath}`;

/**
 * What we tell an authorization server about ourselves at registration.
 *
 * `token_endpoint_auth_method: "none"` because this is a public client: there is no client secret to keep, and
 * PKCE is what makes the exchange safe. The same choice Paperclip's registration makes.
 */
function clientMetadata(redirectUri: string): OAuthClientMetadata {
  return {
    client_name: "Hindsight OS",
    redirect_uris: [redirectUri],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

/**
 * An `OAuthClientProvider` over our own storage.
 *
 * Two deliberate shapes. `redirectToAuthorization` does not redirect: this runs in an API handler, which has no
 * browser to send anywhere, so the URL is captured and handed back for the operator's browser to open. And
 * `state` is ours rather than the SDK's default, because the callback arrives on a bare GET with nothing but
 * `code` and `state` — the state *is* how we know which company and which provider came back.
 */
export function createAggregatorOAuthProvider(input: { store: AggregatorOAuthStore; redirectUri: string; state: string; onAuthorizationUrl?: (url: URL) => void }): OAuthClientProvider {
  return {
    get redirectUrl() {
      return input.redirectUri;
    },
    get clientMetadata() {
      return clientMetadata(input.redirectUri);
    },
    state: () => input.state,
    clientInformation: () => input.store.readClient(),
    saveClientInformation: (client) => input.store.writeClient(client),
    tokens: () => input.store.readTokens(),
    saveTokens: (tokens) => input.store.writeTokens(tokens),
    redirectToAuthorization: (url) => {
      input.onAuthorizationUrl?.(url);
    },
    saveCodeVerifier: (verifier) => input.store.writeVerifier(verifier),
    codeVerifier: async () => {
      const verifier = await input.store.readVerifier();
      // Reaching the exchange with no verifier means the flow was started somewhere this server cannot see.
      if (!verifier) throw new Error("No sign-in is in progress for this connection");
      return verifier;
    },
  };
}

/** The vault keys one provider's OAuth state occupies, beside the `*_API_KEY` the header path uses. */
export const oauthSecretKeys = (provider: AggregatorProvider): { client: string; tokens: string; verifier: string } => ({
  client: `${provider.toUpperCase()}_OAUTH_CLIENT`,
  tokens: `${provider.toUpperCase()}_OAUTH_TOKENS`,
  verifier: `${provider.toUpperCase()}_OAUTH_VERIFIER`,
});

/** An opaque handle for one authorization in flight. It is the only thing that travels through the browser. */
export const newOAuthState = (): string => randomUUID().replace(/-/g, "");
