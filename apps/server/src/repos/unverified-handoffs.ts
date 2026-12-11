import { workProducts, type Executor } from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import { workOutcomeSql } from "./work-outcomes";
import type { WorkProductRow } from "./work-products";

/** A historic send-out with no qualifying receipt may be followed by a deliberate handoff of the current revision. */
export async function unverifiedLegacyHandoff(tx: Executor, work: WorkProductRow) {
  if (!work.sentOutAt || work.closedAt || work.deliveryAuthorization) return false;
  const [row] = await tx.select({ outcome: workOutcomeSql() }).from(workProducts).where(eq(workProducts.id, work.id));
  return row?.outcome.status === "unverified";
}
