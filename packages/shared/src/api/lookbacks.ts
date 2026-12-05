import { z } from "zod";
import { Id } from "../domain/slug";

export const LookbackFinding = z.strictObject({
  report: z.string().trim().min(1).max(10000),
  sourceRefs: z.array(z.string().trim().min(1).max(2048)).min(1).max(100),
  stageIds: z.array(Id).max(100),
});

export const CompleteLookbackInput = z.discriminatedUnion("disposition", [
  z.strictObject({ disposition: z.literal("no_finding") }),
  z.strictObject({ disposition: z.literal("finding"), findings: z.array(LookbackFinding).min(1).max(50) }),
]);
export type CompleteLookbackInput = z.infer<typeof CompleteLookbackInput>;

export const CompleteLookbackResult = z.object({
  disposition: z.enum(["no_finding", "finding"]),
  revisionId: Id.nullable(),
});

export const ReflectOnLookbacksInput = z.strictObject({
  question: z.string().trim().min(1).max(4000),
  stageIds: z.array(Id).max(100),
});
export type ReflectOnLookbacksInput = z.infer<typeof ReflectOnLookbacksInput>;

export const ReflectOnLookbacksResult = z.object({
  answer: z.string(),
  references: z.array(z.object({ documentId: z.string(), text: z.string(), reportUrl: z.string().optional(), localDocumentId: Id.optional() })),
});
