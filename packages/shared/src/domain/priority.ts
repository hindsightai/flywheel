import { z } from "zod";

/** 0 none, 1 urgent, 2 high, 3 medium, 4 low (spec §5). */
export const TaskPriority = z.number().int().min(0).max(4);
export type TaskPriority = z.infer<typeof TaskPriority>;
