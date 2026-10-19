import { z } from "zod";

/** A calendar date, `YYYY-MM-DD`, as Postgres `date` columns read and write it (no time, no zone). */
export const CalendarDate = z.iso.date();
export type CalendarDate = z.infer<typeof CalendarDate>;
