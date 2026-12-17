import { z } from "zod";

export const OwnerDecisionScope = z.enum(["investigation", "direction", "exact_material", "execution"]);
export type OwnerDecisionScope = z.infer<typeof OwnerDecisionScope>;

const replacement = z.object({ name: z.string().trim().min(1).max(200), value: z.string().min(1).max(20000) });
/** Exact content carried by a declared decision. The receipt also identifies its immutable attempt. */
export const ApprovedMaterial = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("document"), bodyDigest: z.string().length(64), revisionId: z.uuid().optional() }),
  z.object({ kind: z.literal("asset"), artifactId: z.uuid(), assetId: z.uuid(), revisionId: z.uuid().optional() }),
]);
export type ApprovedMaterial = z.infer<typeof ApprovedMaterial>;

export const OwnerAmendment = z.object({
  baselineId: z.uuid(),
  proposed: z.string().trim().min(1).max(2000),
  evidence: z.string().trim().min(1).max(2000),
  ifDeclined: z.string().trim().min(1).max(1000),
  fields: z.array(replacement).max(30).optional(),
  sections: z.array(replacement).max(30).optional(),
});
export type OwnerAmendment = z.infer<typeof OwnerAmendment>;

/** The ID of the owner's approval receipt is also the immutable baseline ID. */
export const OwnerDecisionBaseline = z.object({
  workProductId: z.uuid().nullable(),
  scope: OwnerDecisionScope,
  approved: z.string(),
  fields: z.array(replacement.extend({ value: z.string(), valueType: z.enum(["string", "number", "boolean", "object"]).optional() })),
  sections: z.array(replacement.extend({ value: z.string() })),
  supersedes: z.uuid().optional(),
  material: ApprovedMaterial.optional(),
});
export type OwnerDecisionBaseline = z.infer<typeof OwnerDecisionBaseline>;
