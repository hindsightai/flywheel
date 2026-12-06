import { z } from "zod";
import { CalendarDate } from "../domain/dates";

/** Shared by every reader of a classified KPI, including the agent progress endpoint. */
export const MetricResult = z.object({
  kpiId: z.uuid(),
  question: z.string(),
  subject: z.enum(["work_product", "function"]),
  calculation: z.string(),
  timezone: z.string(),
  currency: z.string().nullable(),
  availableCampaigns: z.array(z.string()).optional(),
  windowDays: z.number().int().positive().optional(),
  availableCurrencies: z.array(z.string()).optional(),
  period: z.object({ from: CalendarDate, to: CalendarDate }),
  headline: z.object({ day: CalendarDate, value: z.number() }).nullable(),
  coverage: z.object({ observed: z.number().int(), due: z.number().int(), missed: z.number().int(), unattributed: z.number().int() }),
  status: z.enum(["observed", "no_reading", "source_not_configured", "next_check_due", "source_unavailable", "missed_read"]),
  reason: z.string().nullable(),
});
export type MetricResult = z.infer<typeof MetricResult>;
