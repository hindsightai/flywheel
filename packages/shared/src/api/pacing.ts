import { z } from "zod";

/** Every limit, count and length of time of the outcome loop. The code holds only these defaults (PRD 4.12). */
export const PACING_DEFAULTS = {
  maxActiveGoals: 3,
  cleanApprovalsBeforeOffer: 5,
  maxOpenHypotheses: 10,
  maxTeamTests: 1,
  planAheadDays: 14,
  maxPlanTasksPerDay: 1,
  measureWindowDays: 7,
  minReadingsForPace: 3,
  trendDays: 28,
  farBehindShare: 0.5,
  behindDays: 7,
  reviewEveryDays: 28,
  reviewGapDays: 14,
  decisionWindowDays: 28,
  maxTeamPages: 8,
  outcomePagesChars: 6000,
  learnedPromptChars: 6000,
  pageMaxTokens: 1500,
} as const;

const count = z.number().int().min(1).max(1000);
/** A length of time in whole days, from 1 day to 10 years. */
export const Days = z.number().int().min(1).max(3650);
const chars = z.number().int().min(500).max(50_000);

/** The settings of one function, after the merge. Each field has a value. */
export const PacingSettings = z
  .object({
    maxActiveGoals: count,
    cleanApprovalsBeforeOffer: count,
    maxOpenHypotheses: count,
    maxTeamTests: count,
    planAheadDays: Days,
    maxPlanTasksPerDay: count,
    measureWindowDays: Days,
    minReadingsForPace: z.number().int().min(2).max(1000),
    trendDays: Days,
    farBehindShare: z.number().gt(0).lt(1),
    behindDays: Days,
    reviewEveryDays: Days,
    reviewGapDays: Days,
    decisionWindowDays: Days,
    maxTeamPages: count,
    outcomePagesChars: chars,
    learnedPromptChars: chars,
    pageMaxTokens: z.number().int().min(100).max(20_000),
  })
  .meta({ id: "PacingSettings" });
export type PacingSettings = z.infer<typeof PacingSettings>;

/** A change to some of the settings. A key that is not a setting is refused. */
export const PacingChange = PacingSettings.partial().strict().meta({ id: "PacingChange" });
export type PacingChange = z.infer<typeof PacingChange>;

/** The function's stored values over the organization's over the defaults. A value that fails its schema is ignored. */
export function pacingOf(fn: unknown, organization: unknown = {}): PacingSettings {
  const out: Record<string, number> = { ...PACING_DEFAULTS };
  for (const layer of [organization, fn]) {
    if (!layer || typeof layer !== "object") continue;
    for (const [key, schema] of Object.entries(PacingSettings.shape)) {
      const parsed = schema.safeParse((layer as Record<string, unknown>)[key]);
      if (parsed.success) out[key] = parsed.data;
    }
  }
  return out as PacingSettings;
}
