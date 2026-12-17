/**
 * Same-origin proxy for the API. Replaces the next.config.ts rewrite, which bakes FLYWHEEL_API_URL into the build; the
 * published CLI chooses the server port at onboarding, so the target has to be read per request.
 */
const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer", "host"]);

export function proxyTarget(url: URL): string {
  const base = (process.env.FLYWHEEL_API_URL ?? "http://127.0.0.1:4800").replace(/\/+$/, "");
  return `${base}${url.pathname}${url.search}`;
}

async function proxy(req: Request): Promise<Response> {
  const headers = new Headers();
  req.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase())) headers.set(key, value);
  });
  // A browser's call, never this computer's own: the API asks it for the access token (`auth/access-gate.ts`).
  if (!headers.has("x-forwarded-for")) headers.set("x-forwarded-for", "unknown");
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const init: RequestInit & { duplex?: "half" } = { method: req.method, headers, redirect: "manual", cache: "no-store" };
  if (hasBody) {
    init.body = req.body;
    init.duplex = "half";
  }
  let upstream: Response;
  try {
    upstream = await fetch(proxyTarget(new URL(req.url)), init);
  } catch {
    return Response.json({ error: { code: "api_unreachable", message: "The API is unreachable", requestId: "proxy" } }, { status: 502 });
  }
  const out = new Headers();
  upstream.headers.forEach((value, key) => {
    const name = key.toLowerCase();
    // `set-cookie` is handled below: forEach joins repeated headers with a comma, and a comma inside an
    // Expires date would turn one cookie into two malformed ones. Since P6b the session rides in one of these.
    if (!HOP_BY_HOP.has(name) && name !== "content-encoding" && name !== "set-cookie") out.set(key, value);
  });
  for (const cookie of upstream.headers.getSetCookie?.() ?? []) out.append("set-cookie", cookie);
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const dynamic = "force-dynamic";
