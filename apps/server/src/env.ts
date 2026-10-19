import type { Principal } from "./auth/current-actor";
import type { Logger } from "./log";

/**
 * The Hono environment every app and route module shares, so `c.get("requestId")`
 * and `c.get("log")` are typed everywhere instead of cast at each call site.
 */
export type AppEnv = { Variables: { requestId: string; log: Logger; principal?: Principal } };
