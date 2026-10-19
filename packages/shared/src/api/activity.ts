import { z } from "zod";
import { ActivityFeedItem } from "./overview";
import { Run } from "./runtime";

/** The company Activity hub: recent runs, today's run and cost counts, and the activity feed. Costs beyond the two numbers are P3. */
export const ActivityHub = z
  .object({
    runs: z.array(Run),
    today: z.object({ runs: z.number().int(), costCents: z.number().int(), failed: z.number().int() }),
    feed: z.array(ActivityFeedItem),
  })
  .meta({ id: "ActivityHub" });
export type ActivityHub = z.infer<typeof ActivityHub>;
