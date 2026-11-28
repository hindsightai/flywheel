import type { SolutionCategory } from "@hindsight-os/shared";
import { SOLUTION_CATEGORIES } from "@hindsight-os/shared";

/** A message reader for the `catalog` namespace. Written as a parameter so one line reads in a card and in the detail view. */
export type Say = (key: string, values?: Record<string, string | number>) => string;

const MINUTES_A_WEEK = 10_080;
/** Thirty days. The catalog writes a month as this many minutes. */
const MINUTES_A_MONTH = 43_200;
const MINUTES_A_DAY = 1440;
const MINUTES_AN_HOUR = 60;

/**
 * Task 6.3, P16: a rate in the words a person counts in.
 *
 * One a week reads "1 a week", and not "1 every 168 hours". A period that is not one week or one day
 * reads in hours. The namespace passed in must hold `rateAWeek`, `rateADay` and `ratePromise`.
 */
export function rateLine(t: Say, count: number, periodMinutes: number): string {
  if (periodMinutes === MINUTES_A_WEEK) return t("rateAWeek", { count });
  if (periodMinutes === MINUTES_A_DAY) return t("rateADay", { count });
  if (periodMinutes === MINUTES_A_MONTH) return t("rateAMonth", { count });
  return t("ratePromise", { count, hours: Math.max(1, Math.round(periodMinutes / MINUTES_AN_HOUR)) });
}

/** The category in the URL, or null for every card. An unknown value is null, so a bad link shows every card. */
export function readCategory(value: string | null): SolutionCategory | null {
  // Only a pill's category filters. The card for any work has no pill, so its category shows every card.
  return (SOLUTION_CATEGORIES as readonly string[]).includes(value ?? "") ? (value as SolutionCategory) : null;
}
