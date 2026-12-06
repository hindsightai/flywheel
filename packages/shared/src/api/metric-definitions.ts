import { z } from "zod";
import { Slug } from "../domain/slug";

export const MetricTimezone = z.string().min(1).max(64).refine((zone) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}, "Give a recognized reporting timezone.");

export const MeasureMeaning = z.object({
  question: z.string().trim().min(1).max(500),
  subject: z.enum(["work_product", "function"]),
  reading: z.enum(["cumulative_snapshot", "dated_balance", "period_total", "event"]),
  workProductTypeKey: Slug.optional(),
  sourceStatus: z.literal("unconfigured").optional(),
  missingReason: z.string().trim().min(1).max(500).optional(),
});
export type MeasureMeaning = z.infer<typeof MeasureMeaning>;

export const CurrencyCode = z.string().regex(/^[A-Z]{3}$/);
export const MetricCalculation = z.object({
  kind: z.enum(["latest", "period_sum", "checkpoint_median", "weighted_percentage", "median", "average"]),
  timezone: MetricTimezone,
  unit: z.enum(["count", "percent", "money_cents", "seconds", "yes_no"]),
  currency: CurrencyCode.optional(),
  checkpointHours: z.number().int().nonnegative().max(87600).optional(),
  toleranceHours: z.number().int().nonnegative().max(8760).optional(),
  attributionDimension: z.string().min(1).max(60).optional(),
  overview: z.boolean().optional(),
}).superRefine((v, ctx) => {
  if (v.kind === "checkpoint_median" && (v.checkpointHours === undefined || v.toleranceHours === undefined)) {
    ctx.addIssue({ code: "custom", message: "A checkpoint needs its age and collection tolerance in hours." });
  }
  if (v.kind !== "checkpoint_median" && (v.checkpointHours !== undefined || v.toleranceHours !== undefined)) {
    ctx.addIssue({ code: "custom", message: "Checkpoint ages apply to checkpoint comparisons." });
  }
  if (v.unit !== "money_cents" && v.currency) ctx.addIssue({ code: "custom", message: "Currency applies to money." });
});
export type MetricCalculation = z.infer<typeof MetricCalculation>;

export const ObservationFields = {
  sourceSubjectId: z.string().trim().min(1).max(300).optional(),
  observationKey: z.string().trim().min(1).max(300).optional(),
  effectiveDate: z.iso.date().optional(),
  revision: z.number().int().positive().max(2147483647).optional(),
  currency: CurrencyCode.optional(),
};
