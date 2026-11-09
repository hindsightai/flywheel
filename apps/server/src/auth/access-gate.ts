import type { IncomingMessage } from "node:http";
import { ACCESS_HEADER, carriesAccess } from "@hindsight-os/shared";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../env";
import { publicMcpPaths } from "../services/public-mcp";
import { parseBearer } from "./agent-keys";
import { isSelfAuthenticatingPath } from "./agent-surface";

/**
 * Paths that a caller with no browser reaches, and that prove the caller themselves. The health check, the setup page
 * for an assistant, the OAuth discovery documents, a chat provider's door, and the public MCP calls a client makes.
 * The public MCP authorize and consent pages are not here: a person approves a client there.
 */
const MCP_CLIENT_PATHS = new Set<string>([publicMcpPaths.resource, publicMcpPaths.token, publicMcpPaths.register, publicMcpPaths.revoke, publicMcpPaths.device, publicMcpPaths.upload, publicMcpPaths.download]);

export function isOpenPath(path: string): boolean {
  return (
    path === "/healthz" ||
    path === "/setup" ||
    path === "/setup.md" ||
    path.startsWith("/.well-known/") ||
    path.startsWith("/mcp/gateways/") ||
    MCP_CLIENT_PATHS.has(path) ||
    isSelfAuthenticatingPath(path)
  );
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * A call from this computer that no proxy carried: the CLI, an agent, the web app's own server. A proxy such as Caddy
 * adds X-Forwarded-For, so a browser's request through it is never this. A request that `app.fetch` sends inside this
 * process has no socket, and it is this too.
 */
export function isDirectLocalCall(incoming: IncomingMessage | undefined, forwardedFor: string | undefined): boolean {
  if (forwardedFor) return false;
  if (!incoming) return true;
  return LOOPBACK.has(incoming.socket?.remoteAddress ?? "");
}

/**
 * With HOS_ACCESS_TOKEN set, a request gets in only with the token: the cookie the web app set, or the header. A
 * bearer on `/api/v1` goes on to the agent key check, which refuses a key it does not know with 401.
 */
export function accessGate(token: string | undefined): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!token) return next();
    const path = new URL(c.req.url).pathname;
    if (isOpenPath(path)) return next();
    if (isDirectLocalCall((c.env as { incoming?: IncomingMessage } | undefined)?.incoming, c.req.header("x-forwarded-for"))) return next();
    if (path.startsWith("/api/v1/") && parseBearer(c.req.header("authorization")) !== null) return next();
    if (await carriesAccess(token, { cookie: c.req.header("cookie"), header: c.req.header(ACCESS_HEADER) })) return next();
    return c.json({ error: { code: "access_token_required", message: "Open the link with the access token. Ask the person who runs this Hindsight OS for it.", requestId: c.get("requestId") } }, 401);
  };
}
