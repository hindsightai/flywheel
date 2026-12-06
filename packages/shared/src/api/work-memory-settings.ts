import { z } from "zod";
import { Id } from "../domain/slug";
import { WorkMemoryPolicy } from "./similar-work";
import { WorkMemoryCoverage } from "./similar-work-search";

export const WorkMemorySettings = z.object({
  policy: WorkMemoryPolicy,
  suggested: WorkMemoryPolicy.nullable(),
  terminalStages: z.array(z.object({ id: Id, key: z.string(), name: z.string() })),
  missingStageIds: z.array(Id),
  coverage: WorkMemoryCoverage,
});
export type WorkMemorySettings = z.infer<typeof WorkMemorySettings>;

export { exportWorkMemoryPreset, importWorkMemoryPreset } from "./work-memory-preset";
