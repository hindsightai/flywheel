export const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer", "host"]);

/** Preserve the browser identity, including headers used by an installed identity provider. */
export function forwardedApiHeaders(incoming: Headers): Headers {
  const headers = new Headers();
  incoming.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase())) headers.set(key, value);
  });
  // A browser's call, never this computer's own: the API asks it for the access token (`auth/access-gate.ts`).
  if (!headers.has("x-forwarded-for")) headers.set("x-forwarded-for", "unknown");
  return headers;
}
