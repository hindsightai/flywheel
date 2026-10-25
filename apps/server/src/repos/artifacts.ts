import { and, eq } from "drizzle-orm";
import { artifacts, type Executor } from "@hindsight-os/db";

/**
 * P10c R12: does this company hold this artifact?
 *
 * A project whose deliverable is a document points at the artifact that satisfies it, and the service checks the id
 * before it writes — otherwise another company's id, or one that never existed, comes back as a foreign-key error
 * from Postgres instead of a sentence saying which field is wrong. Always scoped by company (spec §5): an id from
 * another company is simply not found.
 */
export async function artifactExists(db: Executor, companyId: string, id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: artifacts.id })
    .from(artifacts)
    .where(and(eq(artifacts.companyId, companyId), eq(artifacts.id, id)))
    .limit(1);
  return row !== undefined;
}
