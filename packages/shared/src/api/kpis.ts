import { MetricCalculation } from "./metric-definitions";
import { MetricResult } from "./metric-result";
import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { Id, Slug } from "../domain/slug";
import { MeasureUnit, ReportSource } from "./solutions";

/**
 * A KPI: which facts to read, over what period, and how to combine them.
 *
 * A KPI is a row. Adding one writes a row, so no screen and no service branches on a KPI name. The name is
 * text and the measure is a foreign key, which is what lets a company add a number without a code change.
 */

/** How the facts in the window become one number. */
export const KPI_COMBINES = ["latest", "sum", "average", "ratio"] as const;
export const KpiCombine = z.enum(KPI_COMBINES);
export type KpiCombine = z.infer<typeof KpiCombine>;

export const Kpi = z
  .object({
    id: Id,
    companyId: Id,
    businessFunctionId: Id,
    /** Stable, unique inside the function. */
    key: Slug,
    name: z.string(),
    /** The measure it reads. */
    measureId: Id,
    calculation: MetricCalculation.nullable().optional(),
    /** How far back it looks, in days. */
    windowDays: z.number().int().positive(),
    combine: KpiCombine,
    /** The measure the numerator is divided by. Set only when `combine` is `ratio`. */
    ratioDenominatorMeasureId: Id.nullable(),
    /**
     * The measure keys this number rests on.
     *
     * A count over our own rows can be worthless even when the rows are there: percent of invoices paid with
     * no human touch is counted from our rows, and it means nothing until the bank confirmed the money. So a
     * KPI names the measures it depends on, and the reading is unverified while any of them is an agent's word.
     */
    dependsOn: z.array(Slug),
    /** What the company is aiming at. Null for a number with no target. */
    target: z.number().nullable(),
    /** The value the team started from. Null until the lead sets a target. */
    baseline: z.number().nullable(),
    /** The day the baseline was read. */
    baselineAt: CalendarDate.nullable(),
    /** The day the team means to reach the target. */
    targetBy: CalendarDate.nullable(),
    /** Where it sits in the row of tiles. */
    position: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Kpi" });
export type Kpi = z.infer<typeof Kpi>;

export const KpiDefine = z
  .object({
    key: Slug,
    name: z.string().trim().min(1).max(120),
    measureId: Id,
    calculation: MetricCalculation.nullable().optional(),
    windowDays: z.number().int().positive().max(3650).default(7),
    combine: KpiCombine.default("latest"),
    ratioDenominatorMeasureId: Id.nullable().default(null),
    dependsOn: z.array(Slug).max(20).default([]),
    target: z.number().nullable().default(null),
    baseline: z.number().nullable().default(null),
    baselineAt: CalendarDate.nullable().default(null),
    targetBy: CalendarDate.nullable().default(null),
    position: z.number().int().nonnegative().max(1000).default(0),
  })
  .refine((kpi) => kpi.target === null || kpi.targetBy !== null, {
    message: "A target needs the day you mean to reach it.",
    path: ["targetBy"],
  })
  .meta({ id: "KpiDefine" });
export type KpiDefine = z.infer<typeof KpiDefine>;
export type KpiDefineInput = z.input<typeof KpiDefine>;

/**
 * What the lead sends to set the target of one number.
 *
 * The number is named by its measure key, because a KPI's key is its measure's key. The start value is the
 * newest reading of the whole function, and the server takes it.
 */
export const KpiTargetSet = z
  .object({
    businessFunctionId: Id,
    measureKey: Slug,
    target: z.number(),
    targetBy: CalendarDate,
    reason: z.string().trim().min(1).max(600),
  })
  .meta({ id: "KpiTargetSet" });
export type KpiTargetSet = z.infer<typeof KpiTargetSet>;

/** The KPI after its target is set. */
export const KpiTargetSetResult = z.object({ kpi: Kpi }).meta({ id: "KpiTargetSetResult" });
export type KpiTargetSetResult = z.infer<typeof KpiTargetSetResult>;

/**
 * What a KPI reads right now.
 *
 * `value` is null when no fact is in the window, and the screen says the number has never been read. Never
 * zero: zero is a number somebody could act on.
 */
export const KpiEvaluation = z
  .object({
    value: z.number().nullable(),
    /** The newest fact's `readAt`. Null when there is no fact. */
    readAt: z.iso.datetime().nullable(),
    /** The newest fact's source. Null when there is no fact. */
    source: ReportSource.nullable(),
    /** False while any fact behind the number, or behind a measure it depends on, is an agent's word. */
    verified: z.boolean(),
    /** How many facts the number is made of. */
    factCount: z.number().int().nonnegative(),
    metric: MetricResult.optional(),
  })
  .meta({ id: "KpiEvaluation" });
export type KpiEvaluation = z.infer<typeof KpiEvaluation>;

/** One tile: the KPI, the measure behind it, and what it reads. One request fills a dashboard card. */
export const KpiReading = z
  .object({
    kpi: Kpi,
    /** The measure's name, unit and what supplies it, so a tile needs no second request. */
    measureKey: Slug,
    measureName: z.string(),
    unit: MeasureUnit,
    /** What supplies the number, named: `YouTube Studio`. */
    from: z.string(),
    /**
     * What the measure declares reads it: a connector, a count, an agent's word, or a page in the browser.
     *
     * A tile nothing has read says what would fill it from this alone, so a screen needs no second request to
     * the measures route. Optional in the shape and always present in a response.
     */
    measureSource: ReportSource.optional(),
    reading: KpiEvaluation,
  })
  .meta({ id: "KpiReading" });
export type KpiReading = z.infer<typeof KpiReading>;

export const KpiReadingList = z.object({ items: z.array(KpiReading) }).meta({ id: "KpiReadingList" });
export type KpiReadingList = z.infer<typeof KpiReadingList>;

/**
 * Task 6.3: the measure keys that count one function's published deliverables.
 *
 * A solution names this number in its own words, and the key is the slug of that name. The server counts
 * every key here from the same rows. A screen that holds the published work items shows the same number on a
 * tile nothing has counted yet, so the tile and the card beside it agree.
 */
export const PUBLISHED_COUNT_KEYS: readonly string[] = [
  "work-items-resolved",
  "articles-published",
  "tests-decided",
  "posts-published",
  "issues-sent",
  "tickets-resolved",
  "pages-published",
  "applicants-screened",
  "new-hires-ready-on-day-one",
  "battlecards-published",
  "opportunities-screened",
  "source-pages-published",
  "long-form-pieces-published",
  "social-posts-published",
];
