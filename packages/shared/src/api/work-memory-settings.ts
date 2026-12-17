import { z } from "zod";
import { Id } from "../domain/slug";
import { WorkMemoryPolicy } from "./similar-work";
import { WorkMemoryCoverage } from "./similar-work-search";

export const WorkMemoryAccountStatus = z.object({
    workProductId: Id, title: z.string().nullable(), quality: z.string(), review: z.string(), delivery: z.string(), reason: z.string().nullable(),
    deliveryError: z.string().nullable().optional(), sourcePath: z.string().nullable(), acknowledgedRevision: z.number().nullable(), desiredRevision: z.number().nullable()
  });

export const WorkMemorySettings = z.object({
  policy: WorkMemoryPolicy,
  suggested: WorkMemoryPolicy.nullable(),
  terminalStages: z.array(z.object({ id: Id, key: z.string(), name: z.string() })),
  missingStageIds: z.array(Id),
  coverage: WorkMemoryCoverage,
  connectionChange: z.object({ bankId: z.string(), origin: z.string().nullable(), confirmation: z.string() }).nullable().optional(),
  formerBanks: z.array(z.object({ bankId: z.string(), pendingDeletions: z.number() })).optional(),
  recentAccounts: z.array(WorkMemoryAccountStatus).optional(),
});
export type WorkMemorySettings = z.infer<typeof WorkMemorySettings>;

export { exportWorkMemoryPreset, importWorkMemoryPreset } from "./work-memory-preset";
