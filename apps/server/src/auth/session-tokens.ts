import { createHash, randomBytes } from "node:crypto";

/**
 * A browser session, made the way every other bearer value here is made (`auth/agent-keys.ts`,
 * `auth/gateway-tokens.ts`): random bytes behind a prefix that says what it opens, sha256 at rest so a
 * presented value is a lookup rather than a comparison, and the plaintext handed over once.
 *
 * 32 bytes rather than the 24 an agent key uses, because this one travels in a cookie on every request a
 * person's browser makes, to every page, for weeks.
 *
 * There is no prefix-in-a-listing here, unlike an agent key: nothing lists sessions to a person by value. What
 * a person sees is the device and the last-seen time, and what they revoke is the row.
 */
export const SESSION_TOKEN_PREFIX = "hos_se_";

/** How long a new session lasts. Long enough that an operator is not signing in daily, short enough to expire. */
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

/** The cookie the browser carries. Named for the product so two local instances on one host do not collide. */
export const SESSION_COOKIE = "hos_session";

export interface GeneratedSessionToken {
  token: string;
  tokenHash: string;
}

export function generateSessionToken(): GeneratedSessionToken {
  const token = `${SESSION_TOKEN_PREFIX}${randomBytes(32).toString("hex")}`;
  return { token, tokenHash: hashSessionToken(token) };
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * The `Set-Cookie` value for a session, and the one for clearing it.
 *
 * `HttpOnly` so script cannot read it, `SameSite=Lax` so a cross-site form post cannot act as the user while
 * an ordinary link from an email still lands signed in, `Path=/` because the API and the pages share an origin.
 *
 * `Secure` is conditional and that is the one judgement here: a local install is served over plain HTTP on
 * localhost, and a `Secure` cookie would simply never be stored, so the product would appear to sign in and
 * then not be signed in. Anything that is not a loopback host gets `Secure`.
 */
export function sessionCookie(token: string, { secure, maxAgeMs = SESSION_LIFETIME_MS }: { secure: boolean; maxAgeMs?: number }): string {
  const attributes = [`${SESSION_COOKIE}=${token}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}

export function clearedSessionCookie({ secure }: { secure: boolean }): string {
  const attributes = [`${SESSION_COOKIE}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}

/** Whether a request's own origin warrants `Secure`. Loopback is the only exemption, by name and by address. */
export function wantsSecureCookie(url: string): boolean {
  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    // An unparseable URL is not a reason to drop a security attribute.
    return true;
  }
  return !(hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]" || hostname.endsWith(".localhost"));
}

/**
 * The session token in a request, from the cookie header.
 *
 * Written rather than taken from a library because the one rule that matters is not a parsing rule: a cookie
 * header can carry the same name twice, and a parser that takes the last wins lets an attacker who can set a
 * cookie on a sibling subdomain overwrite the real session. Taking the first match is what a browser does when
 * it sorts by path specificity, and taking *only* a single match is stricter still. Two differing values is a
 * request we refuse to interpret.
 */
export function sessionTokenFromCookies(header: string | undefined): string | null {
  if (!header) return null;
  const values = header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${SESSION_COOKIE}=`))
    .map((part) => part.slice(SESSION_COOKIE.length + 1));
  if (values.length === 0) return null;
  if (new Set(values).size > 1) return null;
  return values[0] === "" ? null : (values[0] ?? null);
}
