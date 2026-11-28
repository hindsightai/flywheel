"use client";

import type { MeasureBetter } from "@hindsight-os/shared";

/** True when the latest reading is better than the one before, false when it is worse, null when the two are equal. */
export function isBetter(better: MeasureBetter, latest: number, previous: number): boolean | null {
  if (latest === previous) return null;
  return better === "higher" ? latest > previous : latest < previous;
}
