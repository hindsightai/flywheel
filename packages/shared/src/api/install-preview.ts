import { z } from "zod";
import { Solution } from "./solutions";

export const InstallPreview = z.object({
  digest: z.string(),
  releaseId: z.string(),
  releaseDigest: z.string(),
  solution: Solution.optional(),
  components: z.array(z.object({
    id: z.string(), label: z.string().optional(), description: z.string().optional(), artifacts: z.array(z.string()).optional(), selected: z.boolean(), implied: z.boolean(), optional: z.boolean(),
    reason: z.string().nullish(), targetId: z.string().optional(),
  })),
  choices: z.array(z.object({ id: z.string(), label: z.string().optional(), capability: z.string(), select: z.literal("one"), default: z.string(), options: z.array(z.string()) })),
  roles: z.array(z.string()), stages: z.array(z.string()),
  downloads: z.array(z.object({ target: z.string(), bytes: z.number().nonnegative() })),
  permissions: z.array(z.string()), paidResources: z.array(z.string()), setupGaps: z.array(z.string()),
  blockingIssues: z.array(z.string()).default([]),
  targets: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
});
export type InstallPreview = z.infer<typeof InstallPreview>;

const PackageBindings = z.array(z.object({
    protocol:z.literal("jobs/v1").optional(), slot: z.string(), targetId: z.string(), scopes: z.array(z.string()), paid: z.boolean(),
    connectionId: z.string().nullable(), maxCostCents: z.number().int().positive().nullable(),
  })).default([]);

export const InstalledPackage = z.object({
  releaseId: z.string(), availableReleaseId: z.string().optional(), revisionId: z.string(), teamId: z.string(),
  selection: z.object({ choices: z.record(z.string(), z.string()).optional(), components: z.record(z.string(), z.boolean()).optional() }),
  provisioning: z.array(z.object({ artifactId: z.string(), targetId: z.string(), state: z.string() })).default([]),
  bindings: PackageBindings,
  candidateBindings:PackageBindings,
  setupGaps: z.array(z.string()).default([]),
  targets: z.record(z.string(), z.string()), candidateRevisionId: z.string().nullish(), previousRevisionId: z.string().nullish(),
});
export type InstalledPackage = z.infer<typeof InstalledPackage>;
export const UpgradePreview = InstallPreview.extend({
  baseRevisionId: z.string(),
  conflicts: z.array(z.object({ path: z.array(z.string()), base: z.unknown(), local: z.unknown(), incoming: z.unknown() })),
});
export const PackageRevisionResult = z.object({ revisionId: z.string() });

const sourceIds = z.record(z.string(), z.string());
export const PackageAdoption = z.object({
  releaseId: z.string(),
  sources: z.object({ documents: sourceIds, skills: sourceIds, routines: sourceIds, variables: sourceIds }),
  applied: z.boolean(),
  candidateBindings:PackageBindings,
  candidateRevisionId: z.uuid().optional(),
  awaitingProbe: z.boolean().optional(),
});
