import { createHash, randomBytes } from "node:crypto";

/**
 * A gateway token is the same kind of thing an agent key is, so it is made the same way (`auth/agent-keys.ts`):
 * random bytes behind a prefix that says what it opens, sha256 at rest so a presented token is a lookup rather
 * than a comparison, and the plaintext returned once and then gone.
 *
 * The prefix is its own value rather than `flywheel_ak_`'s: a token that turns up in a log or a bug report should say
 * which door it opens, because revoking one gateway token is a different act from revoking an agent's key.
 */
export const GATEWAY_TOKEN_PREFIX = "flywheel_gw_";
/** The prefix plus the first eight hex characters: enough to tell two tokens apart in a list, useless alone. */
export const GATEWAY_TOKEN_PREFIX_LENGTH = GATEWAY_TOKEN_PREFIX.length + 8;

/** The public id in the gateway's URL. Unguessable, because the URL is handed to software we do not run. */
export const GATEWAY_PUBLIC_ID_PREFIX = "gw_";

export interface GeneratedGatewayToken {
  token: string;
  keyPrefix: string;
  keyHash: string;
}

export function generateGatewayToken(): GeneratedGatewayToken {
  const token = `${GATEWAY_TOKEN_PREFIX}${randomBytes(24).toString("hex")}`;
  return { token, keyPrefix: token.slice(0, GATEWAY_TOKEN_PREFIX_LENGTH), keyHash: hashGatewayToken(token) };
}

export function hashGatewayToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function generateGatewayPublicId(): string {
  return `${GATEWAY_PUBLIC_ID_PREFIX}${randomBytes(16).toString("hex")}`;
}

/**
 * A session id, hashed at rest like the token. It authorizes nothing on its own — every request through the
 * protocol door presents the bearer token too — but it rides in a header on every one of them, and a value that
 * travels is stored the way a credential is stored.
 */
export const GATEWAY_SESSION_PREFIX = "flywheel_gs_";

export function generateGatewaySessionId(): { sessionId: string; sessionHash: string } {
  const sessionId = `${GATEWAY_SESSION_PREFIX}${randomBytes(24).toString("hex")}`;
  return { sessionId, sessionHash: hashGatewayToken(sessionId) };
}
