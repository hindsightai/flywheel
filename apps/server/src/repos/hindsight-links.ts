import { and, eq, inArray } from "drizzle-orm";
import { hindsightLinks, type Executor } from "@hindsight-os/db";

export type HindsightEntityKind = (typeof hindsightLinks.$inferSelect)["entityKind"];

/**
 * Spec §5: links have no foreign key to their entity, so deletes clean them up explicitly.
 * Empty in the foundation; this is the seam sub-project B writes into.
 */
export async function deleteLinks(tx: Executor, companyId: string, entityKind: HindsightEntityKind, entityIds: readonly string[]): Promise<void> {
  if (entityIds.length === 0) return;
  await tx
    .delete(hindsightLinks)
    .where(and(eq(hindsightLinks.companyId, companyId), eq(hindsightLinks.entityKind, entityKind), inArray(hindsightLinks.entityId, [...entityIds])));
}
