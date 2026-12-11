import { and, eq } from "drizzle-orm";
import { businessFunctions, newId, packageInstallations, packageInstallationRevisions, packageProvisioningIntents, packageReleases, type Executor } from "@hindsight-os/db";
import type { PackageRelease, PackageSelection, SolutionInstantiated } from "@hindsight-os/shared";
import { ConflictError } from "../errors";
import type { planPackage } from "./package-plans";

export async function activePackage(db: Executor, functionId: string) {
  const [row] = await db.select({revision:packageInstallationRevisions}).from(packageInstallations)
    .innerJoin(packageInstallationRevisions, eq(packageInstallations.activeRevisionId, packageInstallationRevisions.id))
    .where(eq(packageInstallations.businessFunctionId, functionId));
  return row?.revision;
}

export async function recordRevision(tx: Executor, installationId: string, release: PackageRelease,
  selection: PackageSelection, plan: ReturnType<typeof planPackage>, baseRevisionId: string | null) {
  if (plan.preview.blockingIssues.length) throw new ConflictError(plan.preview.blockingIssues.join(". "));
  const {id:packageId, version} = release.manifest;
  await tx.insert(packageReleases).values({id:newId(), packageId, version, digest:release.digest, release}).onConflictDoNothing();
  const [stored] = await tx.select().from(packageReleases).where(and(eq(packageReleases.packageId, packageId),eq(packageReleases.version, version)));
  if (stored?.digest !== release.digest) throw new ConflictError(`Different bytes already installed for ${packageId}@${version}`);
  const id = newId();
  await tx.insert(packageInstallationRevisions).values({ id, installationId, releaseId:stored.id, selection, targets:plan.resolvedTargets, definition:plan.definition, baseRevisionId });
  if (plan.intents.length) await tx.insert(packageProvisioningIntents).values(plan.intents.map(intent => ({
    id:newId(), revisionId:id, artifactId:intent.artifactId, targetId:intent.targetId, lockDigest:intent.lockDigest,
  })));
  return id;
}

export async function recordInstallation(tx: Executor, companyId: string, result: SolutionInstantiated,
  release: PackageRelease, selection: PackageSelection, plan: ReturnType<typeof planPackage>, variables: Record<string,string>) {
  const id = newId();
  const [fn] = await tx.select({name:businessFunctions.name}).from(businessFunctions).where(eq(businessFunctions.id,result.businessFunctionId));
  const solution = plan.definition.solution;
  const sources = {
    documents:Object.fromEntries(solution.documents.map((d,i) => [d.key,result.documentIds[i]!])),
    skills:Object.fromEntries(solution.skills.map((s,i) => [s.slug,result.skillIds[i]!])),
    routines:Object.fromEntries(solution.routines.map((r,i) => [r.key,result.routineIds[i]!])),
    variables:{function_name:fn!.name,team_name:fn!.name,...variables},
  };
  await tx.insert(packageInstallations).values({id, companyId,teamId:result.teamId,businessFunctionId:result.businessFunctionId,sources});
  const activeRevisionId = await recordRevision(tx,id,release,selection,plan,null);
  await tx.update(packageInstallations).set({activeRevisionId}).where(eq(packageInstallations.id,id));
}
