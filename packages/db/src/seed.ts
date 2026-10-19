import { asc } from "drizzle-orm";
import type { Database } from "./client";
import { newId } from "./ids";
import { users } from "./schema";

export const OPERATOR_DISPLAY_NAME = "Operator";

/** Local mode (spec §5): exactly one operator user, inserted at first boot and never again. */
export async function seed(db: Database): Promise<{ created: boolean; userId: string }> {
  const [existing] = await db.select({ id: users.id }).from(users).orderBy(asc(users.createdAt)).limit(1);
  if (existing) return { created: false, userId: existing.id };
  const id = newId();
  await db.insert(users).values({ id, displayName: OPERATOR_DISPLAY_NAME, email: null, avatarSeed: id });
  return { created: true, userId: id };
}
