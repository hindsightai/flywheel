import type { CommitmentUpsert, Solution, SolutionCategory } from "@hindsight-os/shared";
import { SOLUTION_CATEGORIES } from "@hindsight-os/shared";

/** A message reader for the `catalog` namespace. Written as a parameter so one line reads in a card and in the detail view. */
export type Say = (key: string, values?: Record<string, string | number>) => string;

const MINUTES_A_DAY = 1440;
const MINUTES_AN_HOUR = 60;

/**
 * How often the function produces, in one phrase.
 *
 * Read from the solution's own promise. A solution that promises nothing has no cadence, and the card drops
 * the phrase rather than inventing one.
 */
export function cadenceLine(t: Say, promise: CommitmentUpsert | null): string | null {
  if (!promise) return null;
  if (promise.kind === "clock_slot") return promise.times.length === 0 ? null : t("slotsADay", { count: promise.times.length });
  if (promise.kind === "rate" && promise.count !== null && promise.periodMinutes !== null) {
    return t("ratePromise", { count: promise.count, hours: Math.max(1, Math.round(promise.periodMinutes / MINUTES_AN_HOUR)) });
  }
  if (promise.kind === "response_window" && promise.withinMinutes !== null) {
    const minutes = promise.withinMinutes;
    if (minutes % MINUTES_A_DAY === 0) return t("withinDays", { count: minutes / MINUTES_A_DAY });
    if (minutes % MINUTES_AN_HOUR === 0) return t("withinHours", { count: minutes / MINUTES_AN_HOUR });
    return t("withinMinutes", { count: minutes });
  }
  return null;
}

/**
 * What leaves the company, named.
 *
 * Empty for a solution that produces nothing, such as one that chases an invoice. A screen then draws no
 * deliverable line and no gallery, because the solution was never going to fill one.
 */
export function deliverableLabels(solution: Solution): string[] {
  return solution.produces.map((type) => type.label);
}

/** The numbers the solution declares under REPORTS, by name. */
export function reportNames(solution: Solution): string[] {
  return solution.reports.map((report) => report.name);
}

/** The category in the URL, or null for every card. An unknown value is null, so a bad link shows every card. */
export function readCategory(value: string | null): SolutionCategory | null {
  return SOLUTION_CATEGORIES.includes(value as SolutionCategory) ? (value as SolutionCategory) : null;
}
