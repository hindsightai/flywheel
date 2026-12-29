import { MetricSourceDeclaration, MeasureMeaning, MetricCalculation, ObservationFields, MetricTimezone } from "./metric-definitions";
import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { Actor } from "./actors";
import { ClockTime } from "./business-functions";
import { DAYS_MAX } from "./pacing";
import { MeasureBetter, MeasureUnit, ReportSource } from "./solutions";

/**
 * A measure and a fact: one number the function reports, and one reading of it.
 *
 * A measure is what a REPORTS line becomes. It names the number, what reads it, and when. A fact is one
 * reading: the value, the time it was true, and who wrote it down.
 *
 * A fact is never edited. A correction is a later fact with a later `readAt`. The old model let four writers
 * move one number, so the current value and the newest reading could disagree, and a redraft destroyed the
 * history. Nothing here updates a fact after it is written.
 */

export const Measure = z
  .object({
    id: Id,
    companyId: Id,
    businessFunctionId: Id,
    /** Stable, unique inside the function. A KPI and a routine both name a measure by this. */
    key: Slug,
    name: z.string(),
    better: MeasureBetter,
    unit: MeasureUnit,
    /** What reads it: a connector, a count over our own rows, an agent's word, or a page in the browser. */
    source: ReportSource,
    meaning: MeasureMeaning.nullable().optional(),
    sourceBinding: MetricSourceDeclaration.nullable().optional(),
    predecessorMeasureId: Id.nullable().optional(),
    definitionVersion: z.number().int().positive().optional(),
    /** What supplies it, named: `YouTube Studio`, or `deal rows`. */
    from: z.string(),
    /** The page it is read on. Null for every source but `browser`. */
    origin: z.string().nullable(),
    /** The time of day it is read. Null for a number counted from our own rows. */
    readAtClock: ClockTime.nullable(),
    /** The zone that time of day is read in. */
    timezone: z.string(),
    /** PRD 4.5: the days before a reading on no work product is final. 0 counts a reading at once. */
    settleDays: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Measure" });
export type Measure = z.infer<typeof Measure>;

export const MeasureList = z.object({ items: z.array(Measure) }).meta({ id: "MeasureList" });
export type MeasureList = z.infer<typeof MeasureList>;

export const MeasureDefine = z
  .object({
    key: Slug,
    name: z.string().trim().min(1).max(120),
    better: MeasureBetter.optional(),
    unit: MeasureUnit.default("count"),
    source: ReportSource,
    meaning: MeasureMeaning.nullable().optional(),
    sourceBinding: MetricSourceDeclaration.optional(),
    predecessorMeasureId: Id.optional(),
    from: z.string().trim().min(1).max(120),
    /**
     * The page the number is read on. Required by `browser` and null for the other three sources.
     *
     * The server compares it to the origin the agent's browser is on now. A `browser` measure with no page is
     * a source nothing could check, so the shape refuses one.
     */
    origin: z.url().max(2048).nullable().default(null),
    readAtClock: ClockTime.nullable().default(null),
    timezone: MetricTimezone.default("UTC"),
    /** PRD 4.5: the days before a reading on no work product is final. A reading on a work product waits for its type's result instead. */
    settleDays: z.number().int().min(0).max(DAYS_MAX).default(0),
    /** Part 6, Task 6.2: why the team needs the number. An agent must give one. The progress route lists it. */
    calculation: MetricCalculation.optional(),
    windowDays: z.number().int().min(1).max(3650).optional(),
    reason: z.string().trim().min(1).max(1000).optional(),
  })
  .refine((measure) => measure.source !== "browser" || measure.origin !== null, {
    message: "A number read in the browser names the page it is read on",
    path: ["origin"],
  })
  .meta({ id: "MeasureDefine" });
export type MeasureDefine = z.infer<typeof MeasureDefine>;
export type MeasureDefineInput = z.input<typeof MeasureDefine>;

/** One label on a fact, such as `{"variant":"B"}`. An A/B test needs it and nothing else does yet. */
export const FactDimensions = z.record(z.string().min(1).max(60), z.string().max(120));
export type FactDimensions = z.infer<typeof FactDimensions>;

export const Fact = z
  .object({
    id: Id,
    companyId: Id,
    ...ObservationFields,
    measureId: Id,
    businessFunctionId: Id,
    /** The task this number is about. Null for a number about the whole function. */
    taskId: Id.nullable(),
    workProductId: Id.nullable().optional(),
    value: z.number(),
    dimensions: FactDimensions,
    /** How many the number is over. Null for a number that is not a sample. */
    sampleSize: z.number().int().nonnegative().nullable(),
    /** What read it. The server writes this from who wrote the fact, never from the request. */
    source: ReportSource,
    /** When the number was true. */
    readAt: z.iso.datetime(),
    /** Who wrote it down. Null for a fact nobody is behind. */
    recordedBy: Actor.nullable(),
    /** When we wrote it. A backfill makes this differ from `readAt`. */
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Fact" });
export type Fact = z.infer<typeof Fact>;

export const FactList = z.object({ items: z.array(Fact) }).meta({ id: "FactList" });
export type FactList = z.infer<typeof FactList>;

/**
 * One reading, as the writer sends it.
 *
 * There is no source here. The server decides the source from who wrote the fact, so a writer cannot claim a
 * connector read a number it typed. A body that names one is accepted and the value is dropped, because
 * refusing the whole reading over a field nobody reads would lose the number.
 */
export const FactRecord = z
  .object({
    ...ObservationFields,
    measureId: Id,
    taskId: Id.nullable().default(null),
    /** The work product this number is about. Omitted: none. */
    workProductId: Id.nullable().optional(),
    value: z.number(),
    dimensions: FactDimensions.default({}),
    sampleSize: z.number().int().nonnegative().max(1_000_000_000).nullable().default(null),
    readAt: z.iso.datetime(),
    /** Ignored. The server writes the source from who wrote the fact. */
    source: ReportSource.optional(),
  })
  .meta({ id: "FactRecord" });
export type FactRecord = z.infer<typeof FactRecord>;
export type FactRecordInput = z.input<typeof FactRecord>;

/** How far ahead of the server's clock a reading's `readAt` may be. A clock a little fast is not refused. */
export const READING_MAX_AHEAD_MS = 5 * 60 * 1000;
/** How old a reading's `readAt` may be, in days. */
export const READING_MAX_AGE_DAYS = 400;

/**
 * Part 4: one reading an agent records for a deliverable, or for the whole function.
 *
 * The agent names the measure by its key and the deliverable by its task. The server finds the measure in the
 * task's function, copies the task's choices into the fact's dimensions, and decides the source.
 */
export const ReadingRecord = z
  .object({
    ...ObservationFields,
    measureKey: Slug,
    dimensions: FactDimensions.optional(),
    value: z.number(),
    /** The task the number is about. Leave it out for a number about the whole function. */
    taskId: Id.nullable().default(null),
    /** The work product the number is about. Omitted: the work product of the task, when it has one. */
    workProductId: Id.nullable().default(null),
    readAt: z.iso.datetime(),
    sampleSize: z.number().int().nonnegative().max(1_000_000_000).nullable().default(null),
  })
  .meta({ id: "ReadingRecord" });
export type ReadingRecord = z.infer<typeof ReadingRecord>;
export type ReadingRecordInput = z.input<typeof ReadingRecord>;

export const ResultCheckReport = z.object({
  taskId: Id,
  measureKey: Slug,
  status: z.enum(["recorded", "source_unavailable", "missed"]),
  factId: Id.optional(),
  reason: z.string().trim().min(1).max(600).optional(),
}).refine((report) => report.status === "recorded" ? !!report.factId : !!report.reason && !report.factId, {
  message: "A recorded result names its fact. An unavailable or missed result gives the reason.",
});
export type ResultCheckReport = z.infer<typeof ResultCheckReport>;
