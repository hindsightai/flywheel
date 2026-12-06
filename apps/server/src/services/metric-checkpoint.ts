import type { MetricCalculation } from "@hindsight-os/shared";
import type { FactRow } from "../repos/facts";
import { dayIn } from "./business-functions";

/** Eligibility uses the publication time, even after a publication timestamp is corrected. */
export function checkpointSample(row: Pick<FactRow, "readAt" | "effectiveDate" | "dimensions" | "source">, sentAt: Date, calc: MetricCalculation): "exact" | "within_window" | null {
  if (calc.kind !== "checkpoint_median" || calc.checkpointHours === undefined || calc.toleranceHours === undefined) return null;
  const hour = 3_600_000;
  const due = sentAt.getTime() + calc.checkpointHours * hour;
  const observed = row.readAt.getTime();
  if (observed < due) return null;
  if (row.dimensions.checkpointHours !== undefined) {
    return row.source !== "agent" && row.dimensions.checkpointHours === String(calc.checkpointHours)
      && row.effectiveDate === dayIn(calc.timezone, new Date(due)) ? "exact" : null;
  }
  return observed <= due + calc.toleranceHours * hour ? "within_window" : null;
}
