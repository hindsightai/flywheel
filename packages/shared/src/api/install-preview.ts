import { z } from "zod";

export const InstallPreview = z.object({
  digest: z.string(),
  releaseId: z.string(),
  releaseDigest: z.string(),
  components: z.array(z.object({
    id: z.string(), selected: z.boolean(), implied: z.boolean(), optional: z.boolean(),
    reason: z.string().nullish(), targetId: z.string().optional(),
  })),
  choices: z.array(z.object({ id: z.string(), capability: z.string(), select: z.literal("one"), default: z.string(), options: z.array(z.string()) })),
  roles: z.array(z.string()), stages: z.array(z.string()),
  downloads: z.array(z.object({ target: z.string(), bytes: z.number().nonnegative() })),
  permissions: z.array(z.string()), paidResources: z.array(z.string()), setupGaps: z.array(z.string()),
  blockingIssues: z.array(z.string()).default([]),
  targets: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
});
export type InstallPreview = z.infer<typeof InstallPreview>;
