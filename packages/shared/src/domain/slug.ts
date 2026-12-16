import { z } from "zod";

/** Lowercase words joined by single hyphens. Used by companies, agents, and (phase 3) goals. */
export const SLUG_MAX_LENGTH = 64;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const Slug = z
  .string()
  .min(2)
  .max(SLUG_MAX_LENGTH)
  .regex(SLUG_PATTERN, "Use lowercase letters, digits, and single hyphens");
export type Slug = z.infer<typeof Slug>;

/** Derives a slug from free text, clamped to the `Slug` maximum. Returns "" when nothing usable remains; a result shorter than two characters fails `Slug`, so callers validate the derived value with `Slug` and report `validation_failed`. */
export function slugify(input: string): string {
  return clampSlug(input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, ""));
}

function clampSlug(slug: string): string {
  return slug.slice(0, SLUG_MAX_LENGTH).replace(/-+$/, "");
}

/** Task identifier prefix: the `OPS` in `OPS-12`. Shared by companies (`task_key`) and, in phase 3, projects (`key`). */
export const TaskKey = z.string().regex(/^[A-Z]{2,6}$/, "Use 2 to 6 uppercase letters");
export type TaskKey = z.infer<typeof TaskKey>;

export const FALLBACK_TASK_KEY = "Flywheel";

/** Spec §5: letters of the slug (digits and hyphens dropped), uppercased, truncated to 6; `Flywheel` when fewer than 2 remain. */
export function deriveTaskKey(slug: string): string {
  const letters = slug.replace(/[^a-zA-Z]/g, "").toUpperCase().slice(0, 6);
  return letters.length >= 2 ? letters : FALLBACK_TASK_KEY;
}

/** Entity ids are UUID v7 minted by the server (packages/db `newId()`); the schema only checks the format. */
export const Id = z.uuid();
export type Id = z.infer<typeof Id>;
