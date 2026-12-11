import { eq, sql } from "drizzle-orm";
import { packageInstallationRevisions, packageInstallations, type Executor } from "@hindsight-os/db";
import { findSolution, type Solution } from "@hindsight-os/shared";

/** Read the definition the team installed, including its selected components. */
export async function functionDefinition(db: Executor, functionId: string, legacyKey: string | null) {
  const [installed] = await db
    .select({ solution: sql<Solution>`${packageInstallationRevisions.definition} -> 'solution'` })
    .from(packageInstallations)
    .innerJoin(packageInstallationRevisions, eq(packageInstallationRevisions.id, packageInstallations.activeRevisionId))
    .where(eq(packageInstallations.businessFunctionId, functionId));
  return installed?.solution ?? (legacyKey ? findSolution(legacyKey) : null);
}
