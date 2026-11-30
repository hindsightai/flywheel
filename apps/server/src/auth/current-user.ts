import type { Context } from "hono";
import type { Database } from "@hindsight-os/db";
import type { IdentitySlot, User } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import { UnauthorizedError } from "../errors";
import { findOperator } from "../repos/users";

/**
 * Resolves the acting user for a request. Nothing else in the server knows how it is decided.
 */
export type CurrentUserResolver = (c: Context<AppEnv>) => Promise<User>;

/** The seeded operator, the Boss, with no request. The default IDENTITY slot returns it. */
export function localOperator(db: Database): () => Promise<User> {
  return async () => {
    const user = await findOperator(db);
    // A plain Error: this is a deployment fault (500), not a client error.
    if (!user) throw new Error("No operator user exists. Start the server again: the start adds it.");
    return user;
  };
}

/**
 * Task 7.1: the IDENTITY slot as the resolver the routes use. The slot reads the request. Null from the slot is 401.
 */
export function identityResolver(identity: IdentitySlot): CurrentUserResolver {
  return async (c) => {
    const user = await identity.identify(c.req.raw);
    if (!user) throw new UnauthorizedError("Sign in to continue");
    return user;
  };
}
