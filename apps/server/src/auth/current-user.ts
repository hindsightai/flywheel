import type { Database } from "@hindsight-os/db";
import type { User } from "@hindsight-os/shared";
import { findOperator } from "../repos/users";

/**
 * Resolves the acting user for a request. Local mode (spec §5) returns the seeded operator;
 * an authenticated mode later swaps this function for one that reads the session. Nothing
 * else in the server knows the difference.
 */
export type CurrentUserResolver = () => Promise<User>;

export function localOperatorResolver(db: Database): CurrentUserResolver {
  return async () => {
    const user = await findOperator(db);
    // A plain Error: this is a deployment fault (500), not a client error.
    if (!user) throw new Error("No operator user exists. Run `pnpm db:migrate` to seed it.");
    return user;
  };
}
