import { createPublicKey, verify as verifySignature, type KeyObject } from "node:crypto";

/**
 * Microsoft Teams, as a seam.
 *
 * The same two halves as the other three, and the verification half is the odd one out twice over.
 *
 * **It is not a signature over the body.** Slack, Discord and Telegram each prove something about the request;
 * Microsoft proves something about the *sender*. An inbound Bot Framework activity carries a bearer token that
 * Microsoft signed with a key it publishes, naming the issuer, the bot it is for, and the service URL that bot
 * should answer on. The bytes are covered by TLS and by nothing else. So the invariant this file can hold is the
 * one that is actually available: nothing reads the body until the token is accepted, and no value out of the body
 * is allowed to decide where a reply goes — the reply address comes from the verified token's own claim.
 *
 * **There is no secret of ours in it.** Microsoft's signing keys are public and rotate on Microsoft's schedule, so
 * a Teams channel holds no verification material at all; `signing_secret_key` on its endpoint row is null, which is
 * the honest value and the reason that column is nullable.
 *
 * What the channel *does* hold is the app password, and it holds it to speak, not to listen: a reply is a call to
 * the Bot Connector, and that call needs a token minted from the app id and password.
 */

/** How far out of step with Microsoft's clock a token may be. Small, because a token already carries its own exp. */
export const TEAMS_CLOCK_SKEW_SECONDS = 60;

/** The issuer every channel-to-bot token names. Checked, because a correctly signed token from somewhere else is
 * still a token from somewhere else. */
export const TEAMS_TOKEN_ISSUER = "https://api.botframework.com";

/** Where Microsoft says which keys it is signing with. Fetched, never guessed, because the keys rotate. */
export const TEAMS_OPENID_CONFIGURATION_URL = "https://login.botframework.com/v1/.well-known/openidconfiguration";

/** Why a token was not believed. A code, because none of this is ever shown to anybody. */
export type TeamsTokenFailure = "missing_header" | "malformed_token" | "unsupported_algorithm" | "unknown_key" | "signature_mismatch" | "wrong_issuer" | "wrong_audience" | "expired" | "keys_unavailable";
export type TeamsTokenResult =
  | {
      ok: true;
      /**
       * Where this bot answers, as Microsoft's own signed claim about it. The activity in the body claims a service
       * URL too and that one is not used: a reply posted to an address out of an unverified body would be this
       * door handing an attacker an outbound request with our bot's credentials on it.
       */
      serviceUrl: string | null;
    }
  | { ok: false; reason: TeamsTokenFailure };

const base64url = (segment: string): Buffer => Buffer.from(segment.replace(/-/g, "+").replace(/_/g, "/"), "base64");

/**
 * Microsoft's published signing keys, kept for a while.
 *
 * A cache rather than a fetch per request, because a request per inbound message would make Microsoft's availability
 * our availability and would be a free amplifier for anyone sending us unsigned junk. A `kid` the cache does not
 * know forces one refetch — keys rotate, and a rotation must not take a channel down until a TTL expires — and the
 * refetch is rate-limited to once a minute so an attacker cycling fake key ids cannot turn this into a stampede.
 */
export interface TeamsKeyStore {
  find(kid: string): Promise<KeyObject | null>;
}

export function createTeamsKeyStore(deps: { fetch?: typeof fetch; ttlMs?: number; minRefetchMs?: number; now?: () => number } = {}): TeamsKeyStore {
  const doFetch = deps.fetch ?? fetch;
  const ttlMs = deps.ttlMs ?? 24 * 60 * 60 * 1000;
  const minRefetchMs = deps.minRefetchMs ?? 60_000;
  const now = deps.now ?? (() => Date.now());
  let keys = new Map<string, KeyObject>();
  let loadedAt = 0;
  let attemptedAt = 0;
  let inFlight: Promise<void> | null = null;

  async function load(): Promise<void> {
    const configuration = (await (await doFetch(TEAMS_OPENID_CONFIGURATION_URL)).json()) as { jwks_uri?: string };
    if (!configuration.jwks_uri) throw new Error("the openid configuration named no jwks_uri");
    const document = (await (await doFetch(configuration.jwks_uri)).json()) as { keys?: Array<Record<string, unknown>> };
    const next = new Map<string, KeyObject>();
    for (const jwk of document.keys ?? []) {
      // RSA only, and `sig` only. A key published for encryption is not a key that signs our tokens, and quietly
      // accepting one would widen what counts as a valid signature here.
      if (jwk.kty !== "RSA" || (jwk.use !== undefined && jwk.use !== "sig")) continue;
      if (typeof jwk.kid !== "string") continue;
      try {
        next.set(jwk.kid, createPublicKey({ key: jwk as never, format: "jwk" }));
      } catch {
        // One unreadable key does not spoil the set.
      }
    }
    if (next.size === 0) throw new Error("the jwks document had no usable signing key");
    keys = next;
    loadedAt = now();
  }

  async function refresh(): Promise<void> {
    if (inFlight) return inFlight;
    attemptedAt = now();
    inFlight = load().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  return {
    async find(kid) {
      if (keys.size === 0 || now() - loadedAt > ttlMs) await refresh();
      const found = keys.get(kid);
      if (found) return found;
      // An unknown id means either a rotation we have not seen or a forged header. One refetch tells them apart,
      // and the floor keeps the second case from becoming a way to make us call Microsoft on demand.
      if (now() - attemptedAt > minRefetchMs) await refresh();
      return keys.get(kid) ?? null;
    },
  };
}

/**
 * Is this request from Microsoft, on behalf of this bot?
 *
 * Takes the raw body even though it does not read it, so that every door in this product has one shape and the
 * call site cannot accidentally parse before it verifies.
 *
 * The checks, in the order they matter: the algorithm is the one we expect (never the token's choice of a weaker
 * one, and never `none`), the key is one Microsoft publishes, the signature is over the exact bytes of the first
 * two segments, the issuer is Bot Framework, the audience is *this* bot's app id — which is what stops a valid
 * token issued for somebody else's bot from opening this door — and the clock is within a minute.
 */
export async function verifyTeamsToken(input: { rawBody: string; authorization: string | undefined; appId: string; keys: TeamsKeyStore; now?: Date }): Promise<TeamsTokenResult> {
  const header = input.authorization ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match?.[1]) return { ok: false, reason: "missing_header" };
  const segments = match[1].split(".");
  if (segments.length !== 3) return { ok: false, reason: "malformed_token" };
  const [encodedHeader, encodedPayload, encodedSignature] = segments as [string, string, string];

  let jwtHeader: { alg?: string; kid?: string };
  let claims: { iss?: string; aud?: string | string[]; exp?: number; nbf?: number; serviceurl?: string };
  try {
    jwtHeader = JSON.parse(base64url(encodedHeader).toString("utf8")) as typeof jwtHeader;
    claims = JSON.parse(base64url(encodedPayload).toString("utf8")) as typeof claims;
  } catch {
    return { ok: false, reason: "malformed_token" };
  }
  if (jwtHeader.alg !== "RS256") return { ok: false, reason: "unsupported_algorithm" };
  if (typeof jwtHeader.kid !== "string") return { ok: false, reason: "malformed_token" };

  let key: KeyObject | null;
  try {
    key = await input.keys.find(jwtHeader.kid);
  } catch {
    // Microsoft being unreachable is not a forged request, and it is not an accepted one either.
    return { ok: false, reason: "keys_unavailable" };
  }
  if (!key) return { ok: false, reason: "unknown_key" };

  let signed = false;
  try {
    signed = verifySignature("RSA-SHA256", Buffer.from(`${encodedHeader}.${encodedPayload}`, "utf8"), key, base64url(encodedSignature));
  } catch {
    signed = false;
  }
  if (!signed) return { ok: false, reason: "signature_mismatch" };

  if (claims.iss !== TEAMS_TOKEN_ISSUER) return { ok: false, reason: "wrong_issuer" };
  const audiences = Array.isArray(claims.aud) ? claims.aud : claims.aud === undefined ? [] : [claims.aud];
  if (!audiences.includes(input.appId)) return { ok: false, reason: "wrong_audience" };
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (typeof claims.exp !== "number" || nowSeconds > claims.exp + TEAMS_CLOCK_SKEW_SECONDS) return { ok: false, reason: "expired" };
  if (typeof claims.nbf === "number" && nowSeconds < claims.nbf - TEAMS_CLOCK_SKEW_SECONDS) return { ok: false, reason: "expired" };

  return { ok: true, serviceUrl: typeof claims.serviceurl === "string" ? claims.serviceurl : null };
}

/** Where a posted activity landed, so the pair can be recorded. */
export interface TeamsPostedActivity {
  id: string;
}

/**
 * The calls this slice makes against Microsoft, and no others.
 *
 * Two. There is no install exchange — the operator pastes an app id and password from their own Azure
 * registration, and `signIn` is how we find out at install time rather than at first message whether those two
 * actually work — and there is nobody to describe: a Teams activity carries the speaker's name and id inside it.
 */
export interface TeamsClient {
  /** Mint a Bot Connector token, to prove the app id and password are a working pair. Nothing is stored. */
  signIn(input: { appId: string; appPassword: string; tenantId: string }): Promise<void>;
  /** Say something in a conversation, as a reply to the activity that started the thread where there is one. */
  postActivity(input: { appId: string; appPassword: string; tenantId: string; serviceUrl: string; conversationId: string; text: string; replyToId?: string | undefined }): Promise<TeamsPostedActivity>;
}

/** Microsoft answers a refused call with a status. The status is carried; its wording is not ours to repeat. */
export class TeamsApiError extends Error {
  constructor(readonly status: number) {
    super("microsoft refused the call");
    this.name = "TeamsApiError";
  }
}

/**
 * The hosts a reply may be sent to.
 *
 * The service URL is provider-supplied, and the one in the verified token is Microsoft's signed claim rather than
 * a body's — but a signed claim is still a string that becomes the host of an outbound request carrying our bot's
 * token, so it is checked against the shape Microsoft actually uses. A service URL that is not an https Bot
 * Framework host is refused rather than called.
 */
export const isTeamsServiceUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "botframework.com" || url.hostname.endsWith(".botframework.com"));
  } catch {
    return false;
  }
};

/** The real client. */
export function createTeamsClient(deps: { fetch?: typeof fetch } = {}): TeamsClient {
  const doFetch = deps.fetch ?? fetch;

  /**
   * A Bot Connector token, minted per call and never stored.
   *
   * Not cached, deliberately: the thing worth keeping is the app password, which is already in the vault, and a
   * cached bearer token is a second credential living in process memory with no vault, no rotation and no audit —
   * for a call this product makes once per answer.
   */
  async function accessToken(appId: string, appPassword: string, tenantId: string): Promise<string> {
    const body = new URLSearchParams({ grant_type: "client_credentials", client_id: appId, client_secret: appPassword, scope: "https://api.botframework.com/.default" });
    const response = await doFetch(`https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    const payload = (await response.json().catch(() => ({}))) as { access_token?: string };
    if (!response.ok || !payload.access_token) throw new TeamsApiError(response.status);
    return payload.access_token;
  }

  return {
    async signIn({ appId, appPassword, tenantId }) {
      await accessToken(appId, appPassword, tenantId);
    },

    async postActivity({ appId, appPassword, tenantId, serviceUrl, conversationId, text, replyToId }) {
      if (!isTeamsServiceUrl(serviceUrl)) throw new TeamsApiError(400);
      const token = await accessToken(appId, appPassword, tenantId);
      const base = serviceUrl.endsWith("/") ? serviceUrl : `${serviceUrl}/`;
      const url = new URL(`v3/conversations/${encodeURIComponent(conversationId)}/activities`, base);
      const response = await doFetch(url.toString(), {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ type: "message", text, ...(replyToId ? { replyToId } : {}) }),
      });
      const payload = (await response.json().catch(() => ({}))) as { id?: string };
      if (!response.ok || !payload.id) throw new TeamsApiError(response.status);
      return { id: payload.id };
    },
  };
}
