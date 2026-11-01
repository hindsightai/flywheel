import { asc } from "drizzle-orm";
import type { Database } from "./client";
import { newId } from "./ids";
import { users } from "./schema";

/** The display name the seed gives the one person. The person can rename the row; only the seed and its tests read this constant. */
export const OPERATOR_DISPLAY_NAME = "Boss";
/**
 * The handle in `/u/:slug` for the user a local install starts with. Fixed, so the URL is stable across installs
 * and across the rename above: every install that already exists has `/u/operator`, and a slug that moved with
 * the display name would break those links for nothing.
 */
export const OPERATOR_SLUG = "operator";

/**
 * Open source has one person: this row, the Boss. The seed inserts it at first boot and never again.
 *
 * It has no email and no password, so `pnpm dev` reaches a working product with no sign-in. The default IDENTITY
 * slot returns this row for every request. Records keep its id; screens and prompts read its display name.
 */
export async function seed(db: Database): Promise<{ created: boolean; userId: string }> {
  const [existing] = await db.select({ id: users.id }).from(users).orderBy(asc(users.createdAt)).limit(1);
  if (existing) return { created: false, userId: existing.id };
  const id = newId();
  await db.insert(users).values({ id, slug: OPERATOR_SLUG, displayName: OPERATOR_DISPLAY_NAME, email: null, avatarSeed: id });
  return { created: true, userId: id };
}
