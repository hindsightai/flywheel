import { z } from "zod";
import { Slug } from "./slug";

/** The most characters in the body of a north star. */
export const NORTH_STAR_BODY_MAX = 4000;
/** The most measures a north star reads. */
export const NORTH_STAR_MEASURES_MAX = 5;

/** The north star in one line. */
export const NorthStarStatement = z.string().trim().min(1).max(500);
/** The fuller text of a north star, in markdown. */
export const NorthStarBody = z.string().trim().max(NORTH_STAR_BODY_MAX);
/** The measures of a north star, in order, each one once. The pace, the triggers and the daily values read the first. */
export const NorthStarMeasureKeys = z
  .array(Slug)
  .min(1)
  .max(NORTH_STAR_MEASURES_MAX)
  .refine((keys) => new Set(keys).size === keys.length, "Give each measure once");
