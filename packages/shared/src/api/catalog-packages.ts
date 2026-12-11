import { z } from "zod";
import { Solution, SolutionConnection, SolutionDocument, SolutionRole, SolutionRoutine, SolutionSkill, SolutionStep } from "./solutions";

const local = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).refine(id => !["constructor", "prototype"].includes(id));
const publisher = "[a-z0-9]+(?:[.-][a-z0-9]+)*";
const name = "[a-z0-9]+(?:-[a-z0-9]+)*";
const version = "(?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]*)";
export const PackageId = z.string().regex(new RegExp("^" + publisher + "/" + name + "$"));
export const QualifiedResourceId = z.string().regex(new RegExp("^" + publisher + "/" + name + "@" + version + "#(?:skills|documents)/" + name + "$"));
const capabilityId = z.string().regex(new RegExp("^" + publisher + "/" + name + "@[1-9][0-9]*$"));
export const PackageResourcePath = z.string().min(1).refine(path =>
  !/[\\:]/.test(path) && !path.includes("\0") && path.split("/").every(part => part !== "" && part !== "." && part !== ".."), "Expected a package-relative path");
export const PackageCapability = z.strictObject({ id: capabilityId, input: z.string().min(1).optional(), output: z.string().min(1).optional() });
export type PackageCapability = z.infer<typeof PackageCapability>;
const stageRequirements = z.record(local, z.array(PackageCapability)).default({});
export const PackageChoice = z.strictObject({
  id: local, label: z.string().min(1).max(120).optional(), capability: capabilityId, select: z.literal("one"), default: local, options: z.array(local).min(1),
}).refine(choice => choice.options.includes(choice.default) && new Set(choice.options).size === choice.options.length, "Expected distinct options including the default");
const resource = z.union([PackageResourcePath, z.strictObject({ source: QualifiedResourceId, releaseDigest: z.string().regex(/^[a-f0-9]{64}$/) })]);
export const PackageManifest = z.strictObject({
  apiVersion: z.literal("catalog.hindsight/v1"), id: PackageId, version: z.string().regex(new RegExp("^" + version + "$")),
  definition: PackageResourcePath, hostApi: z.strictObject({ min: z.int().positive(), max: z.int().positive().optional() }).optional(),
  choices: z.array(PackageChoice).default([]), components: z.record(local, z.strictObject({
    file: PackageResourcePath, optional: z.boolean().default(false), default: z.boolean().optional(),
  })).default({}),
  skills: z.record(local, resource).default({}), documents: z.record(local, resource).default({}),
  stageRequirements,
});
export type PackageManifest = z.infer<typeof PackageManifest>;
export const PackageLibraryManifest = PackageManifest.pick({ apiVersion: true, id: true, version: true, hostApi: true, skills: true, documents: true });
export type PackageLibraryManifest = z.infer<typeof PackageLibraryManifest>;
export const PackageTargetConstraint = z.strictObject({
  kind: z.enum(["local", "remote", "hosted"]).optional(), gpu: z.boolean().optional(),
  platform: z.string().min(1).optional(), arch: z.string().min(1).optional(),
});
const binding = z.strictObject({ slot: local, scopes: z.array(z.string().min(1)).default([]), paid: z.boolean().default(false) });
export const PackageComponent = z.strictObject({
  jobInputs: z.strictObject({
    fields: z.array(z.string().min(1).max(120)).max(40).default([]),
    attachments: z.array(z.string().min(1).max(200).refine(name => !/[/\\]/.test(name) && !name.includes("\0"))).max(20).default([]),
  }).optional(),
  label: z.string().min(1).max(120).optional(), description: z.string().max(500).optional(),
  provides: z.array(PackageCapability).default([]), requires: z.array(PackageCapability).default([]),
  dependsOn: z.array(local).default([]), artifacts: z.array(local).default([]),
  target: PackageTargetConstraint.optional(), bindings: z.array(binding).default([]), stageRequirements,
  contributes: z.strictObject({
    roles: z.array(SolutionRole).optional(), steps: z.array(SolutionStep).optional(), skills: z.array(SolutionSkill).optional(),
    documents: z.array(SolutionDocument).optional(), routines: z.array(SolutionRoutine).optional(),
    connections: z.array(SolutionConnection).optional(), stageSkills: z.record(local, local).optional(),
  }).optional(),
});
export type PackageComponent = z.infer<typeof PackageComponent>;
export const LockedVariant = z.strictObject({
  platform: z.string().min(1), arch: z.string().min(1), sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.int().nonnegative(),
  file: PackageResourcePath.optional(), url: z.string().min(1).optional(),
}).refine(v => Boolean(v.file) !== Boolean(v.url), "Provide one immutable artifact source");
export type LockedVariant = z.infer<typeof LockedVariant>;
const lockedArtifact = z.strictObject({
  operation: z.enum(["download", "image", "environment", "prerequisite"]).default("download"), variants: z.array(LockedVariant).min(1),
}).refine(a => new Set(a.variants.map(v => JSON.stringify([v.platform, v.arch]))).size === a.variants.length, "Duplicate platform variant");
export const PackageLock = z.strictObject({ artifacts: z.record(local, lockedArtifact).default({}) });
export type PackageLock = z.infer<typeof PackageLock>;
export const PackageSelection = z.strictObject({ choices: z.record(local, local).optional(), components: z.record(local, z.boolean()).optional() });
export type PackageSelection = z.infer<typeof PackageSelection>;

/** References between sections are checked after selected contributions are applied. */
export const PackageDefinition = z.object(Solution.shape);
export interface PackageSkillSource { sourceId: string; slug: string; files: { path: string; body: string }[] }
export interface PackageDocumentSource { sourceId: string; body: string }
export interface PackageRelease {
  manifest: PackageManifest;
  definition: Solution;
  components: Record<string, PackageComponent>;
  lock: PackageLock;
  skills: Record<string, PackageSkillSource>;
  documents: Record<string, PackageDocumentSource>;
  digest: string;
}
