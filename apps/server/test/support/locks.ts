import { eq } from "drizzle-orm";
import { taskInteractions, type Database } from "@hindsight-os/db";

/**
 * True when another transaction holds the lock on this request row now. It asks for the lock with NOWAIT on a
 * connection of its own, so it never waits.
 */
export async function rowLocked(db: Database, interactionId: string): Promise<boolean> {
  try {
    await db.transaction(async (tx) => {
      await tx.select({ id: taskInteractions.id }).from(taskInteractions).where(eq(taskInteractions.id, interactionId)).for("update", { noWait: true });
    });
    return false;
  } catch {
    return true;
  }
}
