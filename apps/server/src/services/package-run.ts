import { and, eq, or, notInArray, sql } from "drizzle-orm";
import {
  connectorAgentOff,
  connectorScopes,
  connectorScopeTeams,
  connectionGrants,
  toolConnections,
  packageRevisionAccountBindings as bindings,
  agents,
  packageInstallations,
  packageInstallationRevisions as revisions,
  packageReleases,
  packageRunRevisions,
  packageProvisioningIntents as intents,
  type Executor,
} from "@hindsight-os/db";
import { componentsForStage, type EffectiveDefinition } from "@hindsight-os/shared";
import { findEnvironment, findLocalEnvironment } from "../repos/environments";
import { stageKeyOf } from "../repos/rules";

export interface PackageRunPin {
  revisionId: string;
  stageKey: string | null;
  input?: (typeof packageRunRevisions.$inferSelect)["input"];
}

export async function activePackageRun(
  db: Executor,
  companyId: string,
  functionId: string | null,
  stageId: string | null,
): Promise<PackageRunPin | null> {
  if (!functionId) return null;
  const [installation] = await db
    .select({ revisionId: packageInstallations.activeRevisionId })
    .from(packageInstallations)
    .where(and(eq(packageInstallations.companyId, companyId), eq(packageInstallations.businessFunctionId, functionId)));
  if (!installation?.revisionId) return null;
  return { revisionId: installation.revisionId, stageKey: stageId ? await stageKeyOf(db, companyId, stageId) : null };
}

export async function packageRunDefinition(db: Executor, runId: string) {
  const [row] = await db
    .select({ definition: sql<EffectiveDefinition["solution"]>`${revisions.definition} -> 'solution'` })
    .from(packageRunRevisions)
    .innerJoin(revisions, eq(revisions.id, packageRunRevisions.revisionId))
    .where(eq(packageRunRevisions.runId, runId));
  return row?.definition;
}

export async function pinnedPackageRun(db: Executor, runId: string) {
  const [pin] = await db.select().from(packageRunRevisions).where(eq(packageRunRevisions.runId, runId));
  return pin ?? null;
}

export async function authorizedBinding(
  db: Executor,
  input: {
    revisionId: string;
    installationId: string;
    companyId: string;
    teamId: string;
    agentId?: string;
    targetId: string;
    slot: string;
    scopes: readonly string[];
    paid: boolean;
  },
): Promise<boolean> {
  const [bound] = await db
    .select({ connectionId: bindings.connectionId, scopes: bindings.scopes, maxCost: bindings.maxCostCents })
    .from(bindings)
    .innerJoin(packageInstallations, eq(packageInstallations.id, bindings.installationId))
    .innerJoin(toolConnections, eq(toolConnections.id, bindings.connectionId))
    .innerJoin(connectionGrants, eq(connectionGrants.connectionId, toolConnections.id))
    .leftJoin(agents, eq(agents.id, connectionGrants.agentId))
    .where(
      and(
        eq(packageInstallations.id, input.installationId),
        eq(packageInstallations.teamId, input.teamId),
        eq(packageInstallations.companyId, input.companyId),
        eq(toolConnections.companyId, input.companyId),
        eq(bindings.revisionId, input.revisionId),
        eq(bindings.targetId, input.targetId),
        eq(bindings.slot, input.slot),
        eq(toolConnections.enabled, true),
        eq(toolConnections.status, "active"),
        notInArray(toolConnections.health, ["failed", "missing_secret"]),
        eq(connectionGrants.status, "active"),
        eq(connectionGrants.companyId, input.companyId),
        or(
          eq(connectionGrants.kind, "organization"),
          input.agentId ? eq(connectionGrants.agentId, input.agentId) : eq(agents.teamId, input.teamId),
        ),
      ),
    )
    .limit(1);
  if (!bound || (input.paid && (bound.maxCost ?? 0) <= 0) || input.scopes.some((scope) => !bound.scopes.includes(scope)))
    return false;
  const [scopes, teams, disabled] = await Promise.all([
    db.select().from(connectorScopes).where(eq(connectorScopes.connectionId, bound.connectionId)),
    db
      .select()
      .from(connectorScopeTeams)
      .where(and(eq(connectorScopeTeams.connectionId, bound.connectionId), eq(connectorScopeTeams.teamId, input.teamId))),
    input.agentId
      ? db
          .select()
          .from(connectorAgentOff)
          .where(and(eq(connectorAgentOff.connectionId, bound.connectionId), eq(connectorAgentOff.agentId, input.agentId)))
      : [],
  ]);
  const identities = new Set(input.scopes);
  const hasNamedScope = scopes.some((row) => identities.has(row.identity));
  const scopeApplies = (identity: string) => !hasNamedScope || identities.has(identity) || identity === "*";
  if (
    scopes.some(
      (row) => scopeApplies(row.identity) && row.scope === "teams" && !teams.some((team) => team.identity === row.identity),
    )
  )
    return false;
  return !disabled.some((row) => scopeApplies(row.identity));
}

export async function packageOperation(db: Executor, pin: PackageRunPin, agentId: string) {
  const [row] = await db
    .select({ revision: revisions, installation: packageInstallations, release: packageReleases.release })
    .from(revisions)
    .innerJoin(packageInstallations, eq(packageInstallations.id, revisions.installationId))
    .innerJoin(packageReleases, eq(packageReleases.id, revisions.releaseId))
    .where(eq(revisions.id, pin.revisionId));
  if (!row) throw new Error("Pinned package revision is unavailable");
  const { revision, release } = row;
  const selected = componentsForStage(release, revision.definition, pin.stageKey);
  const software = selected.length ? await db.select().from(intents).where(eq(intents.revisionId, revision.id)) : [];
  let targetId: string | null = null;
  let localMedia: string | null = null;
  let gap: string | null = null;
  const remoteJobs = selected.filter((id) => {
    const c = release.components[id]!;
    return c.target?.kind === "hosted" || (c.target?.kind === "remote" && c.bindings.length > 0);
  });
  if (remoteJobs.length > 1) gap = "Select one job provider for this stage";
  for (const id of selected) {
    const component = release.components[id]!;
    const target = revision.targets[id] ?? "local";
    if (targetId && target !== targetId) gap ??= "Stage dependencies span multiple execution targets";
    targetId = target;
    if (component.target) {
      const environment =
        target === "local"
          ? await findLocalEnvironment(db, row.installation.companyId)
          : await findEnvironment(db, row.installation.companyId, target);
      const observed =
        target === "local"
          ? { kind: "local", arch: process.arch, platform: process.platform, gpu: environment?.config.gpu === true }
          : {
              kind: environment?.config.kind === "hosted" ? "hosted" : "remote",
              arch: environment?.config.arch,
              platform: environment?.config.platform,
              gpu: environment?.config.gpu === true,
            };
      if (
        (!environment && target !== "local") ||
        environment?.status === "disabled" ||
        Object.entries(component.target).some(([key, value]) => observed[key as keyof typeof observed] !== value)
      )
        gap ??= "Target no longer supports " + id;
    }
    const needsMedia = component.provides.some((c) => c.id === "hindsight/local-media-toolkit@1");
    for (const artifact of component.artifacts) {
      const intent = software.find((entry) => entry.targetId === target && entry.artifactId === artifact);
      if (needsMedia && intent && release.lock.artifacts[artifact]?.operation === "environment") localMedia = intent.lockDigest;
      if ((!remoteJobs.length || !intent) && intent?.state !== "ready") gap ??= `Provision ${artifact} on ${target}`;
    }
    for (const binding of component.bindings) {
      if (
        !(await authorizedBinding(db, {
          ...binding,
          revisionId: revision.id,
          installationId: row.installation.id,
          teamId: row.installation.teamId,
          companyId: row.installation.companyId,
          agentId,
          targetId: target,
        }))
      )
        gap ??= `Authorize ${binding.slot} on ${target}`;
    }
  }
  const jobComponent = remoteJobs[0] ? release.components[remoteJobs[0]] : null;
  const account = jobComponent?.bindings.find((b) => b.paid) ?? jobComponent?.bindings[0];
  if (jobComponent && !account) gap ??= "A scoped job account is required";
  const job =
    account && targetId
      ? {
          revisionId: revision.id,
          installation: row.installation,
          release,
          account,
          targetId,
          componentId: remoteJobs[0]!,
          intents: software.filter(
            (entry) =>
              entry.targetId === targetId && selected.some((id) => release.components[id]!.artifacts.includes(entry.artifactId)),
          ),
        }
      : null;
  const localIntents = software.filter(
    (entry) => entry.targetId === "local" && selected.some((id) => release.components[id]!.artifacts.includes(entry.artifactId)),
  );
  return { targetId, localMedia, gap, job, localIntents, release };
}
