import { asc } from "drizzle-orm";
import { slugify } from "@hindsight-os/shared";
import type { Database } from "./client";
import { newId } from "./ids";
import { users } from "./schema";

export const OPERATOR_DISPLAY_NAME = "Operator";
/** The handle in `/u/:slug` for the user a local install starts with. Fixed, so the URL is stable across installs. */
export const OPERATOR_SLUG = slugify(OPERATOR_DISPLAY_NAME);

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
