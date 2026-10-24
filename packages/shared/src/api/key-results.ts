import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { Id } from "../domain/slug";
import { Actor } from "./actors";

/** How a key result's numbers read: a plain count, a percentage, a weekly or monthly rate, or dollars. */
export const KeyResultUnit = z.enum(["count", "%", "/wk", "/mo", "usd"]);
export type KeyResultUnit = z.infer<typeof KeyResultUnit>;

const Metric = z.string().trim().min(1).max(60);

/**
 * P10a: a goal carries at most three of these, in `position` order. The spec's rule is that a key result is not
 * saveable without a number and a date, so `target` and `dueDate` are required everywhere; `current` starts at 0.
 */
export const KeyResult = z
  .object({
    id: Id,
    goalId: Id,
    position: z.number().int().min(0),
    metric: Metric,
    unit: KeyResultUnit,
    current: z.number(),
    target: z.number().positive(),
    dueDate: CalendarDate,
    owner: Actor.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "KeyResult" });
export type KeyResult = z.infer<typeof KeyResult>;

export const KeyResultCreate = z
  .object({
    metric: Metric,
    unit: KeyResultUnit,
    current: z.number().default(0),
    target: z.number().positive(),
    dueDate: CalendarDate,
  })
  .meta({ id: "KeyResultCreate" });
export type KeyResultCreate = z.infer<typeof KeyResultCreate>;
export type KeyResultCreateInput = z.input<typeof KeyResultCreate>;

/** `.strict()` turns an unknown key (the goal, the position) into a 400. */
export const KeyResultPatch = z
  .object({
    metric: Metric.optional(),
    unit: KeyResultUnit.optional(),
    current: z.number().optional(),
    target: z.number().positive().optional(),
    dueDate: CalendarDate.optional(),
    owner: Actor.nullable().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .meta({ id: "KeyResultPatch" });
export type KeyResultPatch = z.infer<typeof KeyResultPatch>;

export const KeyResultList = z.object({ items: z.array(KeyResult) }).meta({ id: "KeyResultList" });
export type KeyResultList = z.infer<typeof KeyResultList>;
