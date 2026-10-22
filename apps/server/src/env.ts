import type { Principal } from "./auth/current-actor";
import type { Logger } from "./log";

/**
 * The Hono environment every app and route module shares, so `c.get("requestId")`
 * and `c.get("log")` are typed everywhere instead of cast at each call site.
 *
 * `Bindings.actingPrincipal` is the one way a request can arrive already knowing who it is from, and it exists
 * for exactly one caller: the inbound public MCP door, which dispatches a tool call into this very app as the
 * person who consented (`services/public-mcp.ts`). It is a *binding* rather than a header or a context variable
 * on purpose — `Bindings` is the object the server adapter constructs for each request from the socket it
 * accepted, never from the bytes the client sent, so there is no way for an HTTP request to carry one. Over the
 * wire the field is simply absent, and `createPrincipalResolver` goes on resolving the caller as it always has.
 */
export type AppEnv = {
  Bindings: { actingPrincipal?: Principal };
  Variables: { requestId: string; log: Logger; principal?: Principal; sessionId?: string };
};
