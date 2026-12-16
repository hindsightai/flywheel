import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Every value the inbound MCP door mints, made the way `agent-keys.ts` and `gateway-tokens.ts` make one: random
 * bytes behind a prefix that says what the value is for, sha256 at rest so a presented value is a lookup rather
 * than a comparison, and the plaintext answered once and then gone.
 *
 * Six prefixes rather than one, because these values leak in six different places and a value found in a log, a
 * browser history or a crash report should say which door it opens and therefore which thing to revoke. An
 * authorization code in somebody's shell history is a different incident from a refresh token in one.
 */
const PREFIX = {
  /** `client_id`. Not a credential — it is public by design — but unguessable so it cannot be enumerated. */
  client: "flywheel_mcpc_",
  /** The id of an authorization in flight, which is what the consent page's URL carries. */
  request: "flywheel_mcpr_",
  /** The one-time value the rendered consent page carries, so an approval is a decision taken on that page. */
  nonce: "flywheel_mcpn_",
  /** The authorization code. Single-use, ten minutes, and useless without the PKCE verifier. */
  code: "flywheel_mcpac_",
  access: "flywheel_mcpat_",
  refresh: "flywheel_mcprt_",
} as const;

/** 32 bytes. These travel through a browser and sit in a client's config file; 24 would also do, 32 costs nothing. */
const random = (prefix: string): string => `${prefix}${randomBytes(32).toString("hex")}`;

/**
 * sha256 hex, unsalted, exactly as `hashAgentKey` does it and for the same reason: the input is 256 bits of
 * randomness, so there is no dictionary to stretch against, and an unsalted digest is what makes a presented
 * value a single indexed lookup instead of a scan.
 */
export function hashPublicMcpSecret(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export const newPublicMcpClientId = (): string => random(PREFIX.client);
export const newPublicMcpRequestId = (): string => random(PREFIX.request);

/** A value that travels and a hash to keep, together, so no caller can store one without the other. */
export interface MintedSecret {
  value: string;
  hash: string;
}

const mint = (prefix: string): MintedSecret => {
  const value = random(prefix);
  return { value, hash: hashPublicMcpSecret(value) };
};

export const mintConsentNonce = (): MintedSecret => mint(PREFIX.nonce);
export const mintAuthorizationCode = (): MintedSecret => mint(PREFIX.code);
export const mintAccessToken = (): MintedSecret => mint(PREFIX.access);
export const mintRefreshToken = (): MintedSecret => mint(PREFIX.refresh);

/**
 * The PKCE S256 transform (RFC 7636 §4.6): base64url of the sha256 of the verifier, no padding.
 *
 * This is the only verification in this file that is a *comparison* rather than a lookup, because the challenge
 * is given to us by the client and we have to recompute it. So it is constant-time: both sides are derived from
 * the same fixed-length digest, and a length mismatch is answered before `timingSafeEqual`, which throws on one.
 */
export function pkceS256(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function pkceMatches(verifier: string, challenge: string): boolean {
  const computed = Buffer.from(pkceS256(verifier));
  const given = Buffer.from(challenge);
  if (computed.length !== given.length) return false;
  return timingSafeEqual(computed, given);
}

/**
 * What RFC 7636 says a verifier may be: 43 to 128 characters of the unreserved set. Checked before the transform
 * rather than after, so a client sending something that is not a verifier at all is told that, and so that a
 * one-character verifier can never be the thing a challenge was computed from.
 */
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
export const isPkceVerifier = (value: string): boolean => VERIFIER.test(value);

/** And what a base64url-encoded sha256 is, which is the only challenge shape S256 can produce. */
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
export const isPkceS256Challenge = (value: string): boolean => CHALLENGE.test(value);
