import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { Id } from "../domain/slug";

/**
 * One test a team runs. The work products carry the values in their choice field and the readings carry them as
 * dimensions. This record holds when the test started, when it is read, and what the team decided.
 */

export const EXPERIMENT_STATUSES = ["running", "kept", "dropped"] as const;
export const ExperimentStatus = z.enum(EXPERIMENT_STATUSES);
export type ExperimentStatus = z.infer<typeof ExperimentStatus>;

const TwoValues = z
  .tuple([z.string().min(1), z.string().min(1)])
  .refine(([a, b]) => a !== b, { message: "The two values must differ." });

export const Experiment = z
  .object({
    id: Id,
    companyId: Id,
    businessFunctionId: Id,
    question: z.string(),
    /** The key of the deliverable field that holds the choice. */
    choiceField: z.string(),
    values: TwoValues,
    measureId: Id,
    /** What the team expects to see, written before the test starts. */
    expected: z.string(),
    startedAt: CalendarDate,
    reviewOn: CalendarDate,
    status: ExperimentStatus,
    result: z.string().nullable(),
    /** The value that won. Set only when the status is `kept`. */
    keptValue: z.string().nullable(),
    reviewTaskId: Id.nullable(),
    createdByAgentId: Id.nullable(),
    /** The hypothesis the test tests. Null for a test that names none. */
    hypothesisId: Id.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "Experiment" });
export type Experiment = z.infer<typeof Experiment>;

export const ExperimentStart = z
  .object({
    question: z.string().min(1),
    choiceField: z.string().min(1),
    values: TwoValues,
    /** The key of the measure that decides. */
    measureKey: z.string().min(1),
    expected: z.string().min(1),
    reviewOn: CalendarDate,
    /** The hypothesis of the function that the test tests. */
    hypothesisId: Id.optional(),
  })
  .meta({ id: "ExperimentStart" });
export type ExperimentStart = z.infer<typeof ExperimentStart>;

export const ExperimentDecide = z
  .object({
    decision: z.enum(["kept", "dropped", "extended"]),
    result: z.string().min(1),
    /** The value that won. Required for `kept`, and one of the test's two values. */
    value: z.string().min(1).optional(),
    /** The new review day. Required for `extended`. */
    reviewOn: CalendarDate.optional(),
  })
  .refine((v) => v.decision !== "extended" || v.reviewOn !== undefined, {
    message: "An extension needs a new review day.",
    path: ["reviewOn"],
  })
  .refine((v) => v.decision !== "kept" || v.value !== undefined, {
    message: "Give the winning value with kept.",
    path: ["value"],
  })
  .meta({ id: "ExperimentDecide" });
export type ExperimentDecide = z.infer<typeof ExperimentDecide>;

/** The median of one value of the choice, from the start day to the review day. A value with no reading has no median. */
export const ExperimentReadout = z
  .object({
    value: z.string(),
    median: z.number().nullable(),
    sampleSize: z.number().int().nonnegative(),
  })
  .meta({ id: "ExperimentReadout" });
export type ExperimentReadout = z.infer<typeof ExperimentReadout>;

/** A test with the medians of its two values. */
export const ExperimentRead = Experiment.extend({
  /** The key of the measure that decides. */
  measureKey: z.string(),
  readout: z.tuple([ExperimentReadout, ExperimentReadout]),
}).meta({ id: "ExperimentRead" });
export type ExperimentRead = z.infer<typeof ExperimentRead>;

export const ExperimentList = z.object({ items: z.array(ExperimentRead) }).meta({ id: "ExperimentList" });
export type ExperimentList = z.infer<typeof ExperimentList>;

/** What an agent sends to start a test: the function it is for, and the test. */
export const ExperimentStartRequest = ExperimentStart.extend({ businessFunctionId: Id }).meta({ id: "ExperimentStartRequest" });
export type ExperimentStartRequest = z.infer<typeof ExperimentStartRequest>;
