import type { Context } from "hono";
import type { Database } from "@hindsight-os/db";
import type { IdentitySlot, User } from "@hindsight-os/shared";
import type { AppEnv } from "../env";
import { UnauthorizedError } from "../errors";
import { findUserBySessionToken, instanceIsClaimed, touchSession } from "../repos/auth-sessions";
import { findOperator } from "../repos/users";
import { hashSessionToken, sessionTokenFromCookies } from "./session-tokens";

/**
 * Resolves the acting user for a request. Nothing else in the server knows how it is decided.
 */
export type CurrentUserResolver = (c: Context<AppEnv>) => Promise<User>;

/**
 * Local mode (spec §5): the seeded operator, with no credential of any kind.
 *
 * Kept, and kept first, because the one-command install depends on it: `pnpm dev` has to reach a working
 * product before anybody has an account, and a login screen in front of an empty instance is a step added.
 */
export function localOperatorResolver(db: Database): CurrentUserResolver {
  const operator = localOperator(db);
  return () => operator();
}

/** The seeded operator, the Boss, with no request. The default IDENTITY slot returns it. */
export function localOperator(db: Database): () => Promise<User> {
  return async () => {
    const user = await findOperator(db);
    // A plain Error: this is a deployment fault (500), not a client error.
    if (!user) throw new Error("No operator user exists. Run `pnpm db:migrate` to seed it.");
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

/**
 * The resolver the product actually runs: local operator until somebody claims the instance, the session after.
 *
 * The switch is a fact about the data rather than a setting — `instanceIsClaimed` is true as soon as one person
 * has a password — so there is no configuration anyone can forget and no window where an instance is claimed
 * and still answering as the operator.
 *
 * Two deliberate choices in here:
 *
 * - The claimed check runs on every request rather than being read once at boot. An instance is claimed *while
 *   the server is running*, by somebody using it, and a cached `false` would leave the door open until a
 *   restart. It is one indexed row.
 *
 * - A bad or expired cookie on a claimed instance is 401, never a silent fall back to the operator. Falling
 *   back would mean an expired session quietly became full local-mode authority, which is the worst possible
 *   reading of "the session ended".
 */
export function sessionResolver(db: Database, now: () => Date = () => new Date()): CurrentUserResolver {
  const local = localOperatorResolver(db);
  return async (c) => {
    if (!(await instanceIsClaimed(db))) return local(c);
    const token = sessionTokenFromCookies(c.req.header("cookie"));
    if (!token) throw new UnauthorizedError("Sign in to continue");
    const found = await findUserBySessionToken(db, hashSessionToken(token), now());
    if (!found) throw new UnauthorizedError("Sign in to continue");
    // Best-effort: a write failure here must not fail the request the session rode in on.
    try {
      await touchSession(db, found.sessionId, now());
    } catch {
      // Deliberately swallowed. The only consequence is a stale "last seen" on a device listing.
    }
    c.set("sessionId", found.sessionId);
    return found.user;
  };
}
