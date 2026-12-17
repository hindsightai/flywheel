import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * The secret on a public routine trigger.
 *
 * The same shape as every other credential this product mints: random bytes behind a prefix that says what
 * it opens, sha256 at rest, and compared in constant time. The prefix matters for a secret that will be
 * pasted into somebody else's system — when it turns up in a log six months later, it says what it is.
 */
export const ROUTINE_SECRET_PREFIX = "flywheel_rt_";

/** The public address. Not a uuid: it is pasted into other systems and read aloud, so it is short and typeable. */
export function mintPublicId(): string {
  return randomBytes(9).toString("base64url");
}

export function mintSecret(): string {
  return `${ROUTINE_SECRET_PREFIX}${randomBytes(32).toString("hex")}`;
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

/**
 * Whether a presented secret matches the stored hash, in constant time.
 *
 * Both sides are hex digests of a fixed length, so they are always the same number of bytes and the compare
 * cannot leak through a length check. A plain `===` here would leak the hash a byte at a time to anybody who
 * can measure the response, which on an unauthenticated endpoint is anybody at all.
 */
export function secretMatches(presented: string | null | undefined, storedHash: string | null): boolean {
  if (!presented || !storedHash) return false;
  const left = Buffer.from(hashSecret(presented), "hex");
  const right = Buffer.from(storedHash, "hex");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * The secret out of a request to the public endpoint.
 *
 * Two spellings, both headers: a bearer token, and `x-flywheel-routine-secret` for the systems that reserve
 * `Authorization` for something of their own.
 *
 * **Not a query parameter, on purpose.** A secret in a URL is written to every access log it passes through,
 * kept in browser history, and sent onward in a `Referer`; the leak outlives the request by years and
 * nobody involved can see it happen. Accepting one would be convenient for the handful of callers that can
 * only send a URL, and those callers can send a header or use a relay — which is a one-off inconvenience
 * against a permanent disclosure.
 */
export function secretFromRequest(headers: { authorization?: string | undefined; routineSecret?: string | undefined }): string | null {
  const bearer = headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (bearer) return bearer;
  return headers.routineSecret ?? null;
}
