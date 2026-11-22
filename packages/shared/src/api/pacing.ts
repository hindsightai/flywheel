import { z } from "zod";

/** Every limit, count and length of time of the outcome loop. The code holds only these defaults (PRD 4.12). */
export const PACING_DEFAULTS = {
  maxActiveGoals: 3,
  cleanApprovalsBeforeOffer: 5,
  maxOpenHypotheses: 10,
  maxTeamTests: 1,
  planAheadDays: 14,
  maxPlanTasksPerDay: 1,
  maxPlanReasons: 20,
  measureWindowDays: 7,
  minReadingsForPace: 3,
  trendDays: 28,
  farBehindShare: 0.5,
  behindDays: 7,
  reviewEveryDays: 28,
  reviewGapDays: 14,
  decisionWindowDays: 28,
  maxTeamPages: 8,
  outcomePromptChars: 6000,
  outcomePagesChars: 6000,
  learnedPromptChars: 6000,
  pageMaxTokens: 1500,
  briefTimeoutMs: 10_000,
} as const;

/** The name of each setting, as a person reads it on a request and on the function's settings. */
export const PACING_LABELS: Readonly<Record<keyof typeof PACING_DEFAULTS, string>> = {
  maxActiveGoals: "Most active goals at once",
  cleanApprovalsBeforeOffer: "Approvals before Hindsight OS offers to stop asking",
  maxOpenHypotheses: "Most open hypotheses",
  maxTeamTests: "Most team tests at once",
  planAheadDays: "Days the team plans ahead",
  maxPlanTasksPerDay: "Most planned tasks in one day",
  maxPlanReasons: "Most result checks named in one plan task",
  measureWindowDays: "Days in the window of a measure",
  minReadingsForPace: "Readings before a goal has a pace",
  trendDays: "Days of the trend",
  farBehindShare: "Share of the gap under which a goal is far behind",
  behindDays: "Days a goal is behind before a strategy review",
  reviewEveryDays: "Days between strategy reviews",
  reviewGapDays: "Fewest days between two strategy reviews",
  decisionWindowDays: "Days before and after a decision that the server compares",
  maxTeamPages: "Most team pages",
  outcomePromptChars: "Most characters of the north star and the goals in a prompt",
  outcomePagesChars: "Most characters of outcome pages in a prompt",
  learnedPromptChars: "Most characters of what the team learned in a prompt",
  pageMaxTokens: "Most tokens in one page",
  briefTimeoutMs: "Most milliseconds a run waits for its brief",
};

/** A change in words, such as "Days the team plans ahead to 21". The keys keep the order of `PACING_LABELS`. */
export function pacingWords(change: Partial<Record<string, number>>): string {
  return (Object.keys(PACING_LABELS) as Array<keyof typeof PACING_LABELS>)
    .filter((key) => change[key] !== undefined)
    .map((key) => `${PACING_LABELS[key]} to ${change[key]}`)
    .join(", ");
}

const count = z.number().int().min(1).max(1000);
/** The most days in any length of time: 10 years. */
export const DAYS_MAX = 3650;
/** The longest result wait of a kind of work, in hours: 10 years. */
export const RESULT_AFTER_HOURS_MAX = 87_600;
/** A length of time in whole days, from 1 day to 10 years. */
export const Days = z.number().int().min(1).max(DAYS_MAX);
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
    maxPlanReasons: count,
    measureWindowDays: Days,
    minReadingsForPace: z.number().int().min(2).max(1000),
    trendDays: Days,
    farBehindShare: z.number().gt(0).lt(1),
    behindDays: Days,
    reviewEveryDays: Days,
    reviewGapDays: Days,
    decisionWindowDays: Days,
    maxTeamPages: count,
    outcomePromptChars: chars,
    outcomePagesChars: chars,
    learnedPromptChars: chars,
    pageMaxTokens: z.number().int().min(200).max(8000),
    briefTimeoutMs: z.number().int().min(1000).max(60_000),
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

/** The settings of the organization. They apply to a rule with no function. A function's own value wins over it. */
export const OrganizationPacing = PacingSettings.pick({ cleanApprovalsBeforeOffer: true }).meta({ id: "OrganizationPacing" });
export type OrganizationPacing = z.infer<typeof OrganizationPacing>;

/** A change to the organization's settings. A key that applies only to a function is refused. */
export const OrganizationPacingChange = OrganizationPacing.partial().strict().meta({ id: "OrganizationPacingChange" });
export type OrganizationPacingChange = z.infer<typeof OrganizationPacingChange>;

/** The organization's settings in effect: its stored values over the defaults. */
export function organizationPacingOf(organization: unknown): OrganizationPacing {
  return { cleanApprovalsBeforeOffer: pacingOf({}, organization).cleanApprovalsBeforeOffer };
}

/**
 * The stored overrides after a change, checked by `schema` before the caller writes them. A stored value that fails
 * its schema is dropped, and so is a stored key that `schema` does not take. So a value out of range is never written.
 */
export function mergePacing<S extends z.ZodObject>(schema: S, stored: unknown, change: Partial<Record<string, number>>): z.infer<S> {
  const kept: Record<string, number> = {};
  if (stored && typeof stored === "object") {
    for (const key of Object.keys(schema.shape)) {
      const field = (PacingSettings.shape as Record<string, z.ZodType<number>>)[key];
      const parsed = field?.safeParse((stored as Record<string, unknown>)[key]);
      if (parsed?.success) kept[key] = parsed.data;
    }
  }
  return schema.parse({ ...kept, ...change });
}
