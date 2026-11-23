import { z } from "zod";
import { Id } from "../domain/slug";

/**
 * Spec §3: a lesson is one line that says how to do the work of one skill, or of one agent, well. Its authority is
 * the highest authority of its sources. The lessons of a skill or an agent have versions. A person can edit or
 * remove a lesson, and go back to an earlier version.
 */

/** Spec §4: from highest to lowest. */
export const LESSON_AUTHORITY_ORDER = ["evidence", "person", "agent", "self"] as const;
export const LessonAuthority = z.enum(LESSON_AUTHORITY_ORDER);
export type LessonAuthority = z.infer<typeof LessonAuthority>;

export const LessonInputKind = z.enum(["note", "finding", "reflection", "evidence"]);
export type LessonInputKind = z.infer<typeof LessonInputKind>;

export const LessonSetStatus = z.enum(["proposed", "active", "inactive", "reverted"]);
export type LessonSetStatus = z.infer<typeof LessonSetStatus>;

/** Where a source came from: the task of a comment, or the run of an agent. Null when HOS has no page for it. */
export const LessonSourceLink = z
  .discriminatedUnion("kind", [z.object({ kind: z.literal("task"), identifier: z.string() }), z.object({ kind: z.literal("run"), agentId: Id, runId: Id })])
  .meta({ id: "LessonSourceLink" });
export type LessonSourceLink = z.infer<typeof LessonSourceLink>;

/** One input a lesson came from: the person's words, a finding, a reflection or the evidence. */
export const LessonSource = z
  .object({
    id: Id,
    kind: LessonInputKind,
    authority: LessonAuthority,
    text: z.string(),
    createdAt: z.iso.datetime(),
    link: LessonSourceLink.nullable(),
  })
  .meta({ id: "LessonSource" });
export type LessonSource = z.infer<typeof LessonSource>;

export const Lesson = z
  .object({
    id: Id,
    /** The id of the lesson's first row. It stays the same across versions and edits. */
    key: Id,
    text: z.string(),
    authority: LessonAuthority,
    position: z.number().int(),
    timesRepeated: z.number().int().nonnegative(),
    timesMissed: z.number().int().nonnegative(),
    sources: z.array(LessonSource),
    /** True when the run prompt holds the lesson. The prompt reads lessons until its cap is full. */
    read: z.boolean(),
  })
  .meta({ id: "Lesson" });
export type Lesson = z.infer<typeof Lesson>;

/**
 * One version of the lessons. `byPerson` names the person whose edit, removal or revert made it. Null: the skill
 * loop made it, and `reason` says why.
 */
export const LessonVersion = z
  .object({
    setId: Id,
    versionNumber: z.number().int().positive(),
    status: LessonSetStatus,
    reason: z.string().nullable(),
    byPerson: z.object({ id: Id, name: z.string() }).nullable(),
    lessonCount: z.number().int().nonnegative(),
    /** A revert: the version it copied. Null for a version that is no revert. */
    revertedTo: z.number().int().positive().nullable(),
    /** A version someone went back from: the version of that revert. Null otherwise. */
    replacedBy: z.number().int().positive().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "LessonVersion" });
export type LessonVersion = z.infer<typeof LessonVersion>;

/** The lessons of one skill or one agent: the active version with its lessons, and every version, newest first. */
export const LessonBoard = z
  .object({
    active: z.object({ setId: Id, versionNumber: z.number().int().positive(), items: z.array(Lesson) }).nullable(),
    versions: z.array(LessonVersion),
  })
  .meta({ id: "LessonBoard" });
export type LessonBoard = z.infer<typeof LessonBoard>;

/**
 * What a revert to one version brings back: its lessons, and the person who removed each one since, if a person
 * did. The page shows it before the person confirms.
 */
export const LessonVersionPreview = z
  .object({
    versionNumber: z.number().int().positive(),
    items: z.array(z.object({ key: Id, text: z.string(), removedBy: z.object({ id: Id, name: z.string() }).nullable() })),
  })
  .meta({ id: "LessonVersionPreview" });
export type LessonVersionPreview = z.infer<typeof LessonVersionPreview>;

/**
 * Plan Task G3: what one lesson changed. `workProducts` are the work products whose work on the skill, or by the
 * agent, started while a version with the lesson was in use, newest first. `checks` are the review answers to the
 * lesson, newest first. Each list holds at most 20. `more…` counts the rest.
 */
export const LessonWork = z
  .object({
    /** When the lesson was added. */
    since: z.iso.datetime(),
    workProducts: z.array(z.object({ id: Id, title: z.string(), startedAt: z.iso.datetime() })),
    moreWorkProducts: z.number().int().nonnegative(),
    checks: z.array(
      z.object({
        id: Id,
        passed: z.boolean(),
        note: z.string().nullable(),
        createdAt: z.iso.datetime(),
        workProduct: z.object({ id: Id, title: z.string() }),
        /** The agent that reviewed. Null when that agent was deleted. */
        reviewer: z.object({ id: Id, name: z.string() }).nullable(),
      }),
    ),
    moreChecks: z.number().int().nonnegative(),
  })
  .meta({ id: "LessonWork" });
export type LessonWork = z.infer<typeof LessonWork>;

/** One lesson is one line. 500 characters is a wide limit. */
export const LessonText = z.string().trim().min(1).max(500);

export const LessonEdit = z.object({ text: LessonText }).meta({ id: "LessonEdit" });
export type LessonEdit = z.infer<typeof LessonEdit>;

/** With no version, the version before the active one becomes active. */
export const LessonRevert = z.object({ versionNumber: z.number().int().positive().optional() }).meta({ id: "LessonRevert" });
export type LessonRevert = z.infer<typeof LessonRevert>;
