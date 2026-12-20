import { and, eq } from "drizzle-orm";
import {
  businessFunctions,
  teams,
  deliverableTypes,
  measures,
  kpis,
  pipelineStages,
  newId,
  packageInstallations,
  packageInstallationRevisions,
  packageProvisioningIntents,
  packageReleases,
  type Executor,
} from "@hindsightai/db";
import type { PackageRelease, PackageSelection, SolutionInstantiated } from "@hindsightai/shared";
import { shippedPackage } from "@hindsightai/skills-catalog";
import { ConflictError, NotFoundError } from "../errors";
import { archiveVendoredArtifacts } from "./package-vendored-artifacts";
import type { planPackage } from "./package-plans";

/** An exact release remains addressable after its directory is retired from the distribution. */
export async function resolvePackageRelease(db: Executor, id: string) {
  const shipped = shippedPackage(id);
  const [packageId, version] = id.split("@");
  if (!version) {
    if (shipped) return shipped;
    throw new NotFoundError("Package release not found", { releaseId: id });
  }
  const [stored] = await db
    .select()
    .from(packageReleases)
    .where(and(eq(packageReleases.packageId, packageId!), eq(packageReleases.version, version)));
  if (stored && shipped && shipped.digest !== stored.digest) throw new ConflictError("Package release bytes changed");
  if (stored) return stored.release;
  if (shipped) return shipped;
  throw new NotFoundError("Package release not found", { releaseId: id });
}

export async function activePackage(db: Executor, functionId: string) {
  const [row] = await db
    .select({ revision: packageInstallationRevisions })
    .from(packageInstallations)
    .innerJoin(packageInstallationRevisions, eq(packageInstallations.activeRevisionId, packageInstallationRevisions.id))
    .where(eq(packageInstallations.businessFunctionId, functionId));
  return row?.revision;
}

export async function recordRevision(
  tx: Executor,
  installationId: string,
  release: PackageRelease,
  selection: PackageSelection,
  plan: ReturnType<typeof planPackage>,
  baseRevisionId: string | null,
) {
  if (plan.preview.blockingIssues.length) throw new ConflictError(plan.preview.blockingIssues.join(". "));
  const { id: packageId, version } = release.manifest;
  await tx.insert(packageReleases).values({ id: newId(), packageId, version, digest: release.digest, release }).onConflictDoNothing();
  const [stored] = await tx
    .select()
    .from(packageReleases)
    .where(and(eq(packageReleases.packageId, packageId), eq(packageReleases.version, version)));
  if (stored?.digest !== release.digest) throw new ConflictError(`Different bytes already installed for ${packageId}@${version}`);
  await archiveVendoredArtifacts(tx, release);
  const id = newId();
  await tx
    .insert(packageInstallationRevisions)
    .values({ id, installationId, releaseId: stored.id, selection, targets: plan.resolvedTargets, definition: plan.definition, baseRevisionId });
  if (plan.intents.length)
    await tx.insert(packageProvisioningIntents).values(
      plan.intents.map((intent) => ({
        id: newId(),
        revisionId: id,
        artifactId: intent.artifactId,
        targetId: intent.targetId,
        lockDigest: intent.lockDigest,
      })),
    );
  return id;
}

export async function recordInstallation(
  tx: Executor,
  companyId: string,
  result: SolutionInstantiated,
  release: PackageRelease,
  selection: PackageSelection,
  plan: ReturnType<typeof planPackage>,
  variables: Record<string, string>,
) {
  const id = newId();
  const [fn] = await tx
    .select({ name: businessFunctions.name, teamName: teams.name, dashboard: businessFunctions.dashboardDefinition })
    .from(businessFunctions)
    .innerJoin(teams, eq(teams.id, businessFunctions.teamId))
    .where(eq(businessFunctions.id, result.businessFunctionId));
  const [stage] = await tx
    .select({ overview: pipelineStages.catalogOverview })
    .from(pipelineStages)
    .where(eq(pipelineStages.pipelineId, result.pipelineId))
    .limit(1);
  const solution = plan.definition.solution;
  const keyedIds = (rows: { key: string; id: string }[]) => Object.fromEntries(rows.map((r) => [r.key, r.id]));
  const sources = {
    types: keyedIds(
      await tx
        .select({ key: deliverableTypes.key, id: deliverableTypes.id })
        .from(deliverableTypes)
        .where(eq(deliverableTypes.businessFunctionId, result.businessFunctionId)),
    ),
    measures: keyedIds(
      await tx.select({ key: measures.key, id: measures.id }).from(measures).where(eq(measures.businessFunctionId, result.businessFunctionId)),
    ),
    kpis: keyedIds(await tx.select({ key: kpis.key, id: kpis.id }).from(kpis).where(eq(kpis.businessFunctionId, result.businessFunctionId))),
    dashboardBase: fn!.dashboard,
    documents: Object.fromEntries(solution.documents.map((d, i) => [d.key, result.documentIds[i]!])),
    skills: Object.fromEntries(solution.skills.map((s, i) => [s.slug, result.skillIds[i]!])),
    routines: Object.fromEntries(solution.routines.map((r, i) => [r.key, result.routineIds[i]!])),
    variables: stage?.overview?.variables ?? { function_name: fn!.name, ...variables, team_name: fn!.teamName },
  };
  await tx.insert(packageInstallations).values({ id, companyId, teamId: result.teamId, businessFunctionId: result.businessFunctionId, sources });
  const activeRevisionId = await recordRevision(tx, id, release, selection, plan, null);
  await tx.update(packageInstallations).set({ activeRevisionId }).where(eq(packageInstallations.id, id));
}
