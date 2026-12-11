import { createHash } from "node:crypto";
import { compilePackage, stableStringify, type EffectiveDefinition, type InstallPreview, type PackagePreviewRequest, type PackageRelease } from "@hindsight-os/shared";
import { type Executor } from "@hindsight-os/db";
import { ValidationError, NotFoundError } from "../errors";
import { findTeam } from "../repos/teams";
import { listEnvironments } from "../repos/environments";

type Constraint = NonNullable<PackageRelease["components"][string]["target"]>;
export interface InstallTarget {
  id: string;
  name?: string;
  kind: "remote" | "local" | "hosted";
  platform: string;
  arch: string;
  gpu: boolean;
}
interface Context {
  companyId?: string | undefined;
  teamId?: string | undefined;
  teamRevision?: string | undefined;
  targets: InstallTarget[];
}
const hostTarget: InstallTarget = { id: "local", name: "Local machine", kind: "local", gpu: false, platform: process.platform, arch: process.arch };
export const packageDigest = (input: unknown) => createHash("sha256").update(stableStringify(input)).digest("hex");

export async function readPlanContext(db: Executor, input: PackagePreviewRequest): Promise<Context> {
  let teamRevision;
  if (input.teamId) {
    if (!input.companyId) throw new ValidationError("Select the team's organization");
    const team = await findTeam(db, input.companyId, input.teamId);
    if (!team) throw new NotFoundError("Team not found");
    teamRevision = team.updatedAt.toISOString();
  }
  const targets: InstallTarget[] = [hostTarget];
  for (const env of input.companyId ? await listEnvironments(db, input.companyId) : []) {
    if (env.status !== "active") continue;
    if (env.driver === "local") {
      targets[0] = { ...hostTarget, gpu: env.config.gpu === true };
      continue;
    }
    targets.push({ id: env.id, name: env.name, kind: env.config.kind === "hosted" ? "hosted" : "remote",
      gpu: env.config.gpu === true, platform: String(env.config.platform ?? ""), arch: String(env.config.arch ?? "") });
  }
  return { companyId: input.companyId, teamId: input.teamId, teamRevision, targets };
}

export function resolveTarget(component: string, constraint: Constraint, target: InstallTarget) {
  for (const key of ["kind", "platform", "arch", "gpu"] as const) {
    if (constraint[key] !== undefined && constraint[key] !== target[key]) {
      throw new ValidationError(`${component} requires ${key}=${constraint[key]} on ${target.name ?? target.id}`);
    }
  }
  return target;
}

export function planPackage(context: Context, release: PackageRelease, selection: PackagePreviewRequest["selection"] = {}, targets: Record<string,string> = {}) {
  let definition: EffectiveDefinition;
  try { definition = compilePackage(release, selection); }
  catch (error) { throw new ValidationError(error instanceof Error ? error.message : "Invalid package selection"); }
  const blockingIssues: string[] = [];
  const intents: {artifactId:string; targetId:string; lockDigest:string; bytes:number}[] = [];
  const resolvedTargets: Record<string,string> = {};
  for (const componentId of Object.keys(targets)) {
    if (!Object.hasOwn(release.components, componentId)) throw new ValidationError(`Unknown target component ${componentId}`);
  }
  for (const component of definition.selectedComponents) {
    const targetId = targets[component] ?? "local";
    const target = context.targets.find(candidate => candidate.id === targetId);
    resolvedTargets[component] = targetId;
    if (!target) { blockingIssues.push(`Target ${targetId} is unavailable for ${component}`); continue; }
    try { resolveTarget(component, definition.targetConstraints[component] ?? {}, target); }
    catch (error) { blockingIssues.push((error as Error).message); continue; }
    for (const artifactId of release.components[component]!.artifacts) {
      if (intents.some(intent => intent.artifactId === artifactId && intent.targetId === targetId)) continue;
      const candidates = (definition.artifacts[artifactId]?.variants ?? []).filter(v =>
        (v.platform === target.platform || v.platform === "any") && (v.arch === target.arch || v.arch === "any"));
      const rank = (v: {platform:string;arch:string}) => Number(v.platform === target.platform) + Number(v.arch === target.arch);
      candidates.sort((a,b) => rank(b) - rank(a));
      const variant = candidates[0];
      if (variant && candidates[1] && rank(variant) === rank(candidates[1])) {
        blockingIssues.push(`Ambiguous variants of ${artifactId} for ${targetId}`);
        continue;
      }
      if (!variant) { blockingIssues.push(`No ${target.platform}/${target.arch} release of ${artifactId} for ${targetId}`); continue; }
      intents.push({artifactId, targetId, lockDigest: variant.sha256, bytes: variant.bytes});
    }
  }
  const sizes = new Map<string,number>();
  for (const intent of intents) sizes.set(intent.targetId,(sizes.get(intent.targetId) ?? 0) + intent.bytes);
  const preview: InstallPreview = {
    digest: packageDigest([release.digest, selection, targets, context.companyId ?? null, context.teamId ?? null, context.teamRevision ?? null, context.targets]),
    releaseId: release.manifest.id, releaseDigest: release.digest, solution: definition.solution,
    components: Object.entries(release.manifest.components).map(([id, component]) => ({
      id, label: release.components[id]!.label, description: release.components[id]!.description, artifacts: release.components[id]!.artifacts,
      selected: definition.selectedComponents.includes(id), implied: Object.hasOwn(definition.impliedComponents,id),
      optional: component.optional, reason: definition.impliedComponents[id] ?? null, ...(resolvedTargets[id] && (release.components[id]!.target || release.components[id]!.artifacts.length) ? {targetId:resolvedTargets[id]} : {}),
    })),
    choices: release.manifest.choices, roles: definition.solution.roles.map(r => r.key), stages: definition.solution.steps.map(s => s.key),
    downloads: [...sizes].map(([target,bytes]) => ({target,bytes})), targets: context.targets.map(t => ({id:t.id,name:t.name ?? t.id})),
    permissions: [...new Set(definition.bindings.flatMap(b => b.scopes))],
    paidResources: [...new Set(definition.bindings.filter(b => b.paid).map(b => b.slot))],
    setupGaps: [...new Set([...definition.bindings.map(b => b.slot), ...definition.solution.startingWork.connections.map(c => c.key)])].map(slot => `Connect ${slot}`),
    blockingIssues,
  };
  return { preview, definition, intents, resolvedTargets };
}

export function previewPackage(...args: Parameters<typeof planPackage>): InstallPreview { return planPackage(...args).preview; }
