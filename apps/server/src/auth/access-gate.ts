import type { IncomingMessage } from "node:http";
import { ACCESS_HEADER, carriesAccess } from "@hindsightai/shared";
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
 * A request that `app.fetch` sends inside this process. It has no socket, so nothing outside the process can send it.
 * A call over a loopback socket is not this: an agent's shell, the agent's browser and any web page that rebinds
 * its name to 127.0.0.1 all reach the API over a loopback socket.
 */
export function isInProcessCall(incoming: IncomingMessage | undefined): boolean {
  return !incoming;
}

/**
 * The health check of a process on this computer: the CLI, the container's health check and the Kubernetes probe.
 * It reads nothing about any organization.
 */
export function isLocalHealthCheck(incoming: IncomingMessage | undefined, method: string, path: string, forwardedFor: string | undefined): boolean {
  return method === "GET" && path === "/api/v1/health" && !forwardedFor && LOOPBACK.has(incoming?.socket?.remoteAddress ?? "");
}

/**
 * With FLYWHEEL_ACCESS_TOKEN set, a request gets in only with the token: the cookie the web app set, or the header. A
 * bearer on `/api/v1` goes on to the agent key check, which refuses a key it does not know with 401. A call from this
 * computer needs the token too. The CLI reads it from the instance's .env file and sends the header.
 */
export function accessGate(token: string | undefined): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!token) return next();
    const path = new URL(c.req.url).pathname;
    if (isOpenPath(path)) return next();
    const incoming = (c.env as { incoming?: IncomingMessage } | undefined)?.incoming;
    if (isInProcessCall(incoming)) return next();
    if (isLocalHealthCheck(incoming, c.req.method, path, c.req.header("x-forwarded-for"))) return next();
    if (path.startsWith("/api/v1/") && parseBearer(c.req.header("authorization")) !== null) return next();
    if (await carriesAccess(token, { cookie: c.req.header("cookie"), header: c.req.header(ACCESS_HEADER) })) return next();
    return c.json({ error: { code: "access_token_required", message: "Open the link with the access token. Ask the person who runs this Flywheel for it.", requestId: c.get("requestId") } }, 401);
  };
}

/**
 * A browser marks a request that a page on another site sent with `Sec-Fetch-Site: cross-site`. Such a page may not
 * change anything here. Without this, an instance with no access token takes a form post from any web page. A
 * client that is not a browser, such as a chat provider or an MCP client, sends no such header.
 */
export function crossSiteWriteGuard(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();
    if (c.req.header("sec-fetch-site") !== "cross-site") return next();
    return c.json({ error: { code: "cross_site_request", message: "A page on another site cannot change anything in Flywheel.", requestId: c.get("requestId") } }, 403);
  };
}
