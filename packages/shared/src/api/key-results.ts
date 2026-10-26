import { z } from "zod";
import { CalendarDate } from "../domain/dates";
import { Id } from "../domain/slug";
import { Actor } from "./actors";

/** How a key result's numbers read: a plain count, a percentage, a weekly or monthly rate, or dollars. */
export const KeyResultUnit = z.enum(["count", "%", "/wk", "/mo", "usd"]);
export type KeyResultUnit = z.infer<typeof KeyResultUnit>;

const Metric = z.string().trim().min(1).max(60);

/**
 * P10b: what a key result is *for*. A `gate` is a yes or no the company has to pass before anything else counts; a
 * `leading` number is one a team can move this week; a `lagging` number follows from the leading ones; an `outcome`
 * is the Boss's own measure of whether it worked. The kind is what makes a review possible: a leading number on
 * track while its lagging one sits flat is the company's theory being wrong, and a board of undifferentiated
 * numbers cannot say that. Mirrors `key_result_kind` in packages/db/src/schema.ts.
 */
export const KeyResultKind = z.enum(["gate", "leading", "lagging", "outcome"]);
export type KeyResultKind = z.infer<typeof KeyResultKind>;

/**
 * Which way is good: `at_least` reaches the target, `at_most` stays at or under it, `exactly` hits it.
 *
 * `exactly` is the one that catches an overshoot. The Boss told the Chief to drop one of three jurisdictions;
 * she lowered the target from 3 to 2 and left the third panel standing, and the board read "3 of 2" with a full
 * bar and counted it among the numbers at target. A count of things that must exist is usually this one.
 *
 * Agents wrote caps as targets because a target was all the product offered. One board read
 * "Maximum interior page count 0 of 128", so the company was 0% of the way to a limit it must never reach,
 * and would read done at the moment the book ran out of room. Mirrors `key_result_direction` in
 * packages/db/src/schema.ts.
 */
export const KeyResultDirection = z.enum(["at_least", "at_most", "exactly"]);
export type KeyResultDirection = z.infer<typeof KeyResultDirection>;

/**
 * How far a number has come, 0 to 100, in the direction it is meant to go.
 *
 * A ceiling is not a target divided the other way round. Being under a ceiling is the whole job, so anything
 * at or below it is 100, and progress falls away as the number climbs toward it. `target` is positive
 * everywhere, so there is no divide by zero here.
 */
export function keyResultPercent(input: { current: number; target: number; direction: KeyResultDirection }): number {
  // An exact number falls away on both sides of its target, so an overshoot reads as the miss it is.
  const ratio =
    input.direction === "at_most"
      ? (input.target - input.current) / input.target + 1
      : input.direction === "exactly"
        ? 1 - Math.abs(input.target - input.current) / input.target
        : input.current / input.target;
  return Math.max(0, Math.min(100, Math.round(ratio * 100)));
}

/**
 * Whether anybody has taken a reading. A number nobody has read is not a number, which is the rule the
 * "never measured" mark on the board already states.
 *
 * Read from whichever provenance the caller carries: a summary's `lastMeasuredAt`, a full key result's
 * `latestProgress`. A caller that carries neither is saying nothing about provenance and is taken at its word.
 */
export function keyResultMeasured(input: { lastMeasuredAt?: string | null | undefined; latestProgress?: { at: string } | null | undefined }): boolean {
  if (input.lastMeasuredAt !== undefined) return input.lastMeasuredAt !== null;
  if (input.latestProgress !== undefined) return input.latestProgress !== null;
  return true;
}

/**
 * Whether the number is where it should be. A ceiling is met while it is at or under the target, and only
 * once somebody has read it.
 *
 * `current` starts at zero, and zero is under every ceiling, so an `at_most` key result was met the moment it
 * was written and stayed met until the work began to fail it. One company's board opened on "1 of 9 numbers at
 * target" four minutes after it was created: the one at target was "pages per battlecard, 0, under 1", drawn
 * green, with no battlecard in existence, on a row that also read "Not measured".
 */
export function keyResultMet(input: { current: number; target: number; direction: KeyResultDirection; lastMeasuredAt?: string | null | undefined; latestProgress?: { at: string } | null | undefined }): boolean {
  if (!keyResultMeasured(input)) return false;
  if (input.direction === "at_most") return input.current <= input.target;
  if (input.direction === "exactly") return input.current === input.target;
  return input.current >= input.target;
}

/**
 * P10b: what a number rests on. Every key result names one, because a target with no source behind it is a wish: a
 * `finding` the company established, an `assumption` it has not tested yet, or `boss` — the Boss said so, which is
 * a perfectly good reason and the only one that needs no row.
 */
export const BasisKind = z.enum(["finding", "assumption", "boss"]);
export type BasisKind = z.infer<typeof BasisKind>;

/** P10b: where a reading comes from — a connected platform, an agent's own report, or the Boss telling us the figure. */
export const MeasurementKind = z.enum(["platform", "agent_report", "boss"]);
export type MeasurementKind = z.infer<typeof MeasurementKind>;

/**
 * How often the number is read. The column is `text` so a cadence can be added without a migration, but the wire
 * keeps the set closed, as `unit` does: a board whose cadences are free text cannot be reviewed on a schedule.
 */
export const MeasurementCadence = z.enum(["daily", "weekly", "monthly", "quarterly"]);
export type MeasurementCadence = z.infer<typeof MeasurementCadence>;

/** The Boss's words, or the sentence that says why the finding supports this target. */
const BasisNote = z.string().trim().max(1000);

/**
 * What the number rests on, as the three columns read together. Nested rather than flat because `kind`, `id` and
 * `note` only mean anything as a set, and inlined rather than given a component id of its own because it is never
 * read apart from the key result that carries it.
 */
const KeyResultBasis = z.object({
  kind: BasisKind,
  /** The `findings` or `assumptions` row, by kind; null when the basis is the Boss's word. No foreign key, so the server checks it belongs to the company. */
  id: Id.nullable(),
  note: BasisNote,
});

/** How the number will be read, and how often. `connectionId` is the tool connection a `platform` reading comes from. */
const KeyResultMeasurement = z.object({
  kind: MeasurementKind,
  cadence: MeasurementCadence,
  connectionId: Id.nullable(),
});

/**
 * D3 at the shape, so a key result without a source behind it never reaches the service: `boss` is a perfectly good
 * reason but it has to carry the words, and a finding or an assumption has to name its row.
 */
const basisHolds = (basis: { kind: BasisKind; id: string | null; note: string }): boolean =>
  basis.kind === "boss" ? basis.note.length > 0 : basis.id !== null;
const BASIS_MESSAGE = "A basis of 'boss' carries the Boss's words in note; a finding or assumption basis names its id";

/**
 * P10a: a goal carries at most three of these, in `position` order. The spec's rule is that a key result is not
 * saveable without a number and a date, so `target` and `dueDate` are required everywhere; `current` starts at 0.
 *
 * P10b adds what the number is for, what it rests on, how it will be read, and the two marks the board shows
 * without storing: *unmeasured* and *stale*.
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
    kind: KeyResultKind,
    /** Reach the target, or stay at or under it. */
    direction: KeyResultDirection,
    basis: KeyResultBasis,
    measurement: KeyResultMeasurement,
    owner: Actor.nullable(),
    /** D8: derived, never stored — a `platform` reading with no connection cannot be taken, so the board says so instead of showing a number nobody is reading. */
    unmeasured: z.boolean(),
    /** D9: derived, never stored — the finding this number rests on has been superseded, so the target may no longer follow from it. */
    stale: z.boolean(),
    /** The last reading from `key_result_progress`, with where it came from; null until somebody reports one. `current` is the same number without its provenance. */
    latestProgress: z.object({ value: z.number(), at: z.iso.datetime(), source: MeasurementKind }).nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "KeyResult" });
export type KeyResult = z.infer<typeof KeyResult>;

/**
 * P10b: a key result as the goal tree carries it — enough to render a leaf's numbers, its kind and its two warning
 * marks, without the basis prose and the progress reading the goal page opens for.
 */
export const KeyResultSummary = z
  .object({
    id: Id,
    metric: Metric,
    unit: KeyResultUnit,
    kind: KeyResultKind,
    direction: KeyResultDirection,
    current: z.number(),
    target: z.number().positive(),
    dueDate: CalendarDate,
    unmeasured: z.boolean(),
    stale: z.boolean(),
    /**
     * Whose job it is to move this number, or null when it is nobody's.
     *
     * A number with no owner never moves, because moving it is not anybody's work. On a live company five of
     * six numbers reached target and the sixth read zero, never measured once, for one reason: it had no
     * owner. The board said "Not measured", which reads as "nobody has counted it yet" and sends the Boss to
     * ask for a count. The real answer was that nobody was ever going to.
     */
    owner: Actor.nullable(),
    /**
     * When somebody last read this number, or null when nobody ever has.
     *
     * A number at zero said nothing about whether the work was undone or merely unreported, and the two look
     * the same on a board. One company read 4 of 7 for hours when it was 6 of 7: two numbers were already
     * earned and nobody had typed them in. The Boss had to ask his Chief to find that out.
     */
    lastMeasuredAt: z.iso.datetime().nullable(),
    /**
     * The reading before the current one, or null until a number has been read twice.
     *
     * A number falling looks exactly like a regression and often is not. One company reported assets with
     * verified reuse rights at 100 percent, looked harder, and reported 29, because twelve of seventeen files
     * had only API-level licence confirmation. The board went from five of seven to four, and that was the
     * company getting more honest. Nothing on screen could tell that apart from work being undone.
     */
    previous: z.number().nullable(),
  })
  .meta({ id: "KeyResultSummary" });
export type KeyResultSummary = z.infer<typeof KeyResultSummary>;

/** The basis as a writer sends it: the kind is the decision, the id and the note are what the kind needs. */
const KeyResultBasisInput = z.object({
  kind: BasisKind,
  id: Id.nullable().default(null),
  note: BasisNote.default(""),
});

/** Measurement defaults to what the row defaults to: the Boss tells us the figure, weekly, from no connection. */
const KeyResultMeasurementInput = z.object({
  kind: MeasurementKind.default("boss"),
  cadence: MeasurementCadence.default("weekly"),
  connectionId: Id.nullable().default(null),
});

/** P10b D3: `kind` and `basis` are required, so no key result is created without saying what it is for and what it rests on. */
export const KeyResultCreate = z
  .object({
    metric: Metric,
    unit: KeyResultUnit,
    current: z.number().default(0),
    target: z.number().positive(),
    dueDate: CalendarDate,
    kind: KeyResultKind,
    /** Defaults to reaching the target, which is what every number written before this meant. */
    direction: KeyResultDirection.default("at_least"),
    basis: KeyResultBasisInput,
    measurement: KeyResultMeasurementInput.default({ kind: "boss", cadence: "weekly", connectionId: null }),
  })
  .refine((input) => basisHolds(input.basis), { path: ["basis"], message: BASIS_MESSAGE })
  .meta({ id: "KeyResultCreate" });
export type KeyResultCreate = z.infer<typeof KeyResultCreate>;
export type KeyResultCreateInput = z.input<typeof KeyResultCreate>;

/**
 * `.strict()` turns an unknown key (the goal, the position) into a 400. A basis or a measurement is replaced whole,
 * never half: sending `kind: "finding"` without its id would leave the row saying it rests on something it does not.
 */
export const KeyResultPatch = z
  .object({
    metric: Metric.optional(),
    unit: KeyResultUnit.optional(),
    current: z.number().optional(),
    target: z.number().positive().optional(),
    dueDate: CalendarDate.optional(),
    kind: KeyResultKind.optional(),
    direction: KeyResultDirection.optional(),
    basis: KeyResultBasisInput.optional(),
    measurement: KeyResultMeasurementInput.optional(),
    owner: Actor.nullable().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, "Provide at least one field")
  .refine((patch) => patch.basis === undefined || basisHolds(patch.basis), { path: ["basis"], message: BASIS_MESSAGE })
  .meta({ id: "KeyResultPatch" });
export type KeyResultPatch = z.infer<typeof KeyResultPatch>;
export type KeyResultPatchInput = z.input<typeof KeyResultPatch>;

/**
 * P10b: one reading of the number. `source` is kept per reading because an agent's own report and a platform's
 * figure are not the same evidence; `value` may fall, because a number that only ever rises is not a measurement.
 */
export const KeyResultProgressCreate = z
  .object({
    value: z.number(),
    source: MeasurementKind,
    note: z.string().trim().max(2000).default(""),
  })
  .meta({ id: "KeyResultProgressCreate" });
export type KeyResultProgressCreate = z.infer<typeof KeyResultProgressCreate>;
export type KeyResultProgressCreateInput = z.input<typeof KeyResultProgressCreate>;

export const KeyResultList = z.object({ items: z.array(KeyResult) }).meta({ id: "KeyResultList" });
export type KeyResultList = z.infer<typeof KeyResultList>;
