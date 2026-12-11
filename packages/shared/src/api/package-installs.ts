import { z } from "zod";
import { PackageSelection } from "./catalog-packages";
import { SolutionInstantiate } from "./solutions";

export const PackagePreviewRequest = z.strictObject({
  releaseId: z.string().min(1).max(256),
  companyId: z.uuid().optional(),
  teamId: z.uuid().optional(),
  selection: PackageSelection.optional(),
  targets: z.record(z.string(), z.union([z.literal("local"), z.uuid()])).optional(),
});
export type PackagePreviewRequest = z.infer<typeof PackagePreviewRequest>;
export const PackageApplyRequest = PackagePreviewRequest.extend({
  previewDigest: z.string().regex(/^[a-f0-9]{64}$/),
  requestKey: z.string().min(1).max(128),
  input: SolutionInstantiate.optional(),
});
export type PackageApplyRequest = z.infer<typeof PackageApplyRequest>;
