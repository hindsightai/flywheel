"use client";

import { betterOf, type BusinessFunction, type MeasureBetter } from "@hindsight-os/shared";
import { useSolution } from "@/lib/api/solutions";

/**
 * Which way a measure of a function gets better. The REPORTS line of the function's solution says it.
 *
 * A measure that no line declares, or a function with no solution, gets better as it goes up. The solution query is
 * the one the function card reads, so this adds no request.
 */
export function useBetter(fn: Pick<BusinessFunction, "solutionKey"> | null | undefined, measureKey: string | null): MeasureBetter {
  const solution = useSolution(fn?.solutionKey ?? null);
  return measureKey === null ? "higher" : betterOf(solution.data, measureKey);
}

/** True when the latest reading is better than the one before, false when it is worse, null when the two are equal. */
export function isBetter(better: MeasureBetter, latest: number, previous: number): boolean | null {
  if (latest === previous) return null;
  return better === "higher" ? latest > previous : latest < previous;
}
