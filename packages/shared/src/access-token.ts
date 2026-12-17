/**
 * The access token. When an instance has one (FLYWHEEL_ACCESS_TOKEN), a browser gets into the web app and the API only with
 * it. A person opens the link `<address>/?token=<token>` once. The web app then keeps a cookie and removes the token
 * from the address.
 *
 * The cookie holds a hash of the token, never the token. A new token makes every old cookie fail.
 */
export const ACCESS_COOKIE = "flywheel_access";
/** The query parameter the link carries. */
export const ACCESS_PARAM = "token";
/** A script that has no cookie sends the token in this header. */
export const ACCESS_HEADER = "x-flywheel-access-token";
/** One year. A person opens the link once per browser. */
export const ACCESS_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/**
 * The Web Crypto, TextEncoder and btoa that Node and every browser have. This package compiles with no DOM or Node
 * types, so it names the three parts it uses.
 */
const web = globalThis as unknown as {
  crypto: { subtle: { digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer> } };
  TextEncoder: new () => { encode(text: string): Uint8Array };
  btoa(binary: string): string;
};

/** The value the cookie holds for this token: SHA-256 of a fixed prefix and the token, in base64url. */
export async function accessCookieValue(token: string): Promise<string> {
  const digest = await web.crypto.subtle.digest("SHA-256", new web.TextEncoder().encode(`flywheel access:${token}`));
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return web.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Reads one cookie from a Cookie header. */
export function readCookie(header: string | null | undefined, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

/** Compares two strings in a time that does not depend on where they first differ. */
export function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Whether a request carries the access token: the cookie, or the header for a script. */
export async function carriesAccess(token: string, request: { cookie: string | null | undefined; header: string | null | undefined }): Promise<boolean> {
  if (request.header && sameString(request.header, token)) return true;
  const cookie = readCookie(request.cookie, ACCESS_COOKIE);
  return cookie !== null && sameString(cookie, await accessCookieValue(token));
}
