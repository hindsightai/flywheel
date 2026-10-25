import { asc } from "drizzle-orm";
import type { Database } from "./client";
import { newId } from "./ids";
import { users } from "./schema";

/** P10c R50: the product calls the human the Boss, which is what the Chief of Staff has called him since P10a. */
export const OPERATOR_DISPLAY_NAME = "Boss";
/**
 * The handle in `/u/:slug` for the user a local install starts with. Fixed, so the URL is stable across installs
 * and across the rename above: every install that already exists has `/u/operator`, and a slug that moved with
 * the display name would break those links for nothing.
 */
export const OPERATOR_SLUG = "operator";

/**
 * Local mode (spec §5): exactly one operator user, inserted at first boot and never again.
 *
 * It has no email and no password, and that is the whole of why it can exist: `pnpm dev` must reach a working
 * product without anybody typing an address. From P6b on it is also the fallback the request resolver uses
 * while the instance is unclaimed — the moment somebody claims it, sessions take over and this row stops being
 * an identity anyone acts as.
 */
export async function seed(db: Database): Promise<{ created: boolean; userId: string }> {
  const [existing] = await db.select({ id: users.id }).from(users).orderBy(asc(users.createdAt)).limit(1);
  if (existing) return { created: false, userId: existing.id };
  const id = newId();
  await db.insert(users).values({ id, slug: OPERATOR_SLUG, displayName: OPERATOR_DISPLAY_NAME, email: null, avatarSeed: id });
  return { created: true, userId: id };
}
