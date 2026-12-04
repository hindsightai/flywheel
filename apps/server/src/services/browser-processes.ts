import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { environmentLeases, type Executor } from "@hindsight-os/db";

/** A probe leases its process slot until the check finishes or the environment reaper releases the lease. */
export async function probeBrowserProfiles(tx: Executor, companyId: string): Promise<Set<string>> {
  const rows = await tx.selectDistinct({ profile: environmentLeases.browserProbeProfileId }).from(environmentLeases)
    .where(and(eq(environmentLeases.companyId, companyId), isNotNull(environmentLeases.browserProbeProfileId), inArray(environmentLeases.status, ["pending", "active", "pending_cleanup"])));
  return new Set(rows.flatMap(row => row.profile ? [row.profile] : []));
}
