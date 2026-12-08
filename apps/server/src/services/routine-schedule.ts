/**
 * When a routine next fires.
 *
 * Two shapes, and no dependency. An interval is "every N minutes from the last firing". A cron expression is
 * the five standard fields — minute, hour, day of month, month, day of week — evaluated in a named timezone,
 * because "every weekday at 09:00" means nine in the morning where the company is, and a schedule that
 * drifts by an hour twice a year is a schedule nobody trusts.
 *
 * Timezone arithmetic is done with `Intl.DateTimeFormat`, which is in the platform and knows the IANA
 * database. There is no hand-rolled offset table here and there must never be one.
 */

export interface IntervalSchedule {
  kind: "interval";
  everyMinutes: number;
}

export interface CronSchedule {
  kind: "cron";
  expression: string;
  /** An IANA name. `UTC` is the default and is always valid. */
  timeZone: string;
}

export type RoutineSchedule = IntervalSchedule | CronSchedule;

/** The public clock fields, in a stable order for comparing persisted and submitted schedules. */
export function canonicalSchedule(schedule: RoutineSchedule): RoutineSchedule {
  if (schedule.kind === "interval") return { kind: "interval", everyMinutes: schedule.everyMinutes };
  return { kind: "cron", expression: schedule.expression.trim().replace(/\s+/g, " "), timeZone: schedule.timeZone };
}

const MINUTE_MS = 60_000;

/** The five fields, with the range each may take. Day-of-week is 0–6 with 0 and 7 both meaning Sunday. */
const FIELDS = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "dayOfMonth", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "dayOfWeek", min: 0, max: 6 },
] as const;

export interface CronFields {
  minute: ReadonlySet<number>;
  hour: ReadonlySet<number>;
  dayOfMonth: ReadonlySet<number>;
  month: ReadonlySet<number>;
  dayOfWeek: ReadonlySet<number>;
  /** `*` in a day field means "any", and the two day fields are OR-ed only when exactly one is restricted. */
  dayOfMonthRestricted: boolean;
  dayOfWeekRestricted: boolean;
}

export class ScheduleError extends Error {}

/**
 * One field: a star, a star with a step, a number, a range, a range with a step, or a comma-separated list
 * of those — `*`, `0`, `9-17`, `9-17` with `/2`, `1,15,30`.
 *
 * Deliberately not the whole of every cron dialect: no `@daily`, no `L`, no `#`. Each of those is a second
 * spelling for something this already says, and a parser that accepts a spelling the UI cannot show is a
 * parser that produces schedules nobody can read back.
 */
function parseField(raw: string, min: number, max: number, name: string): { values: Set<number>; restricted: boolean } {
  const values = new Set<number>();
  let restricted = false;
  for (const part of raw.split(",")) {
    const piece = part.trim();
    if (piece === "") throw new ScheduleError(`Empty ${name} field`);
    const [spec, stepText] = piece.split("/");
    const step = stepText === undefined ? 1 : Number.parseInt(stepText, 10);
    if (!Number.isInteger(step) || step < 1) throw new ScheduleError(`Bad step in ${name}: ${piece}`);
    let from: number;
    let to: number;
    if (spec === "*") {
      from = min;
      to = max;
      if (step !== 1) restricted = true;
    } else if (spec !== undefined && spec.includes("-")) {
      const [a, b] = spec.split("-");
      from = Number.parseInt(a ?? "", 10);
      to = Number.parseInt(b ?? "", 10);
      restricted = true;
    } else {
      from = Number.parseInt(spec ?? "", 10);
      to = from;
      restricted = true;
    }
    if (!Number.isInteger(from) || !Number.isInteger(to)) throw new ScheduleError(`Bad ${name} field: ${piece}`);
    // Sunday is 7 in half the world's crontabs and 0 in the other half; both mean Sunday.
    if (name === "dayOfWeek") {
      if (from === 7) from = 0;
      if (to === 7) to = 0;
    }
    if (from < min || to > max || from > to) throw new ScheduleError(`${name} out of range: ${piece}`);
    for (let value = from; value <= to; value += step) values.add(value);
  }
  if (values.size === 0) throw new ScheduleError(`No values in ${name}`);
  return { values, restricted };
}

export function parseCron(expression: string): CronFields {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) throw new ScheduleError("A cron expression has five fields: minute hour day-of-month month day-of-week");
  const parsed = FIELDS.map((field, index) => parseField(parts[index] ?? "", field.min, field.max, field.name));
  return {
    minute: parsed[0]!.values,
    hour: parsed[1]!.values,
    dayOfMonth: parsed[2]!.values,
    month: parsed[3]!.values,
    dayOfWeek: parsed[4]!.values,
    dayOfMonthRestricted: parsed[2]!.restricted,
    dayOfWeekRestricted: parsed[4]!.restricted,
  };
}

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone);
  if (cached) return cached;
  let made: Intl.DateTimeFormat;
  try {
    // `hourCycle: "h23"` is the explicit spelling for 0-23. `hour12: false` reaches the same reading on this
    // runtime — the test below pins midnight at hour 0 either way — but what it means for the 24th hour is
    // left to the implementation, and a clock whose midnight might read as 24 would put a daily routine on
    // the wrong day. Asking for what is wanted costs nothing.
    made = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" });
  } catch {
    throw new ScheduleError(`Unknown time zone: ${timeZone}`);
  }
  formatters.set(timeZone, made);
  return made;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The wall-clock reading in `timeZone` at a given instant. */
export function localParts(at: Date, timeZone: string): LocalParts {
  const parts = new Map(formatterFor(timeZone).formatToParts(at).map((part) => [part.type, part.value]));
  return {
    year: Number.parseInt(parts.get("year") ?? "0", 10),
    month: Number.parseInt(parts.get("month") ?? "1", 10),
    day: Number.parseInt(parts.get("day") ?? "1", 10),
    hour: Number.parseInt(parts.get("hour") ?? "0", 10),
    minute: Number.parseInt(parts.get("minute") ?? "0", 10),
    weekday: WEEKDAYS[parts.get("weekday") ?? "Sun"] ?? 0,
  };
}

/** How far `timeZone` is from UTC at a given instant, in milliseconds. Positive east of Greenwich. */
function offsetAt(instant: number, timeZone: string): number {
  const seen = localParts(new Date(instant), timeZone);
  return Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute) - Math.floor(instant / MINUTE_MS) * MINUTE_MS;
}

/**
 * The minute at which the offset changes, somewhere between two instants that disagree about it.
 *
 * Binary search to the minute, which is six steps for an hour-long gap. Used only on the two mornings a year
 * a zone moves, so its cost is irrelevant and its correctness is not.
 */
function transitionBetween(earlier: number, later: number, timeZone: string): number {
  let low = earlier;
  let high = later;
  const target = offsetAt(high, timeZone);
  while (high - low > MINUTE_MS) {
    const mid = Math.floor((low + high) / 2 / MINUTE_MS) * MINUTE_MS;
    if (mid <= low || mid >= high) break;
    if (offsetAt(mid, timeZone) === target) high = mid;
    else low = mid;
  }
  return high;
}

/**
 * The instant at which the wall clock in `timeZone` reads this local time.
 *
 * Measure the zone's offset at the naive instant, apply it, then measure again: when both measurements agree
 * the local time is unambiguous and the answer is exact. When they disagree the clock moved, and there are
 * two cases, both of which this has to answer rather than pick whichever the arithmetic happened to land on:
 *
 *   - **The hour a spring-forward skips.** 02:30 does not exist that morning. Neither candidate reads back
 *     as 02:30, and the answer is the instant the clock resumes — 03:00 — because a routine that silently
 *     missed a day would say nothing about having missed it. Firing an hour early instead (01:30, the other
 *     candidate) would be worse: the run would happen before the time anybody asked for.
 *   - **The hour a fall-back repeats.** 01:30 happens twice. The first measurement already lands on the
 *     earlier of the two — the offset in force before the clock went back — so both measurements agree and
 *     the exact branch returns it. That is the reading everyone expects, and the only one that keeps a daily
 *     schedule at the same wall-clock time either side of the change.
 */
export function instantOf(local: Omit<LocalParts, "weekday">, timeZone: string): Date {
  const naive = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  const first = naive - offsetAt(naive, timeZone);
  const second = naive - offsetAt(first, timeZone);
  if (first === second) return new Date(first);
  const reads = (instant: number) => {
    const seen = localParts(new Date(instant), timeZone);
    return seen.year === local.year && seen.month === local.month && seen.day === local.day && seen.hour === local.hour && seen.minute === local.minute;
  };
  // At most one candidate can read back as this local time, because the two were computed with different
  // offsets and a given instant has one reading. There is deliberately no "both" branch: it cannot happen,
  // and a branch that cannot be reached is a branch nothing keeps honest.
  if (reads(first)) return new Date(first);
  if (reads(second)) return new Date(second);
  // Skipped: the local time never happens, so the run lands where the clock picks up again.
  return new Date(transitionBetween(Math.min(first, second), Math.max(first, second), timeZone));
}

/** Cron's day fields are OR-ed when both are restricted, and AND-ed otherwise — the classic rule, stated once. */
function dayMatches(fields: CronFields, parts: LocalParts): boolean {
  const dom = fields.dayOfMonth.has(parts.day);
  const dow = fields.dayOfWeek.has(parts.weekday);
  if (fields.dayOfMonthRestricted && fields.dayOfWeekRestricted) return dom || dow;
  return dom && dow;
}

/**
 * The first minute strictly after `after` that the expression matches, or null if there is none within a year.
 *
 * Days are walked day by day and only a matching day's hours and minutes are tried, so the worst case is a
 * few hundred cheap checks rather than half a million — which matters because the sweep evaluates this for
 * every schedule whose time has come.
 */
export function nextCronTime(fields: CronFields, after: Date, timeZone: string): Date | null {
  // Start from the minute after, because a schedule must not fire twice for one minute.
  const start = new Date(Math.floor(after.getTime() / MINUTE_MS) * MINUTE_MS + MINUTE_MS);
  const hours = [...fields.hour].sort((a, b) => a - b);
  const minutes = [...fields.minute].sort((a, b) => a - b);
  let cursor = start;
  for (let day = 0; day <= 366; day += 1) {
    const parts = localParts(cursor, timeZone);
    if (fields.month.has(parts.month) && dayMatches(fields, parts)) {
      for (const hour of hours) {
        if (hour < parts.hour) continue;
        for (const minute of minutes) {
          if (hour === parts.hour && minute < parts.minute) continue;
          const candidate = instantOf({ year: parts.year, month: parts.month, day: parts.day, hour, minute }, timeZone);
          // A candidate can land before the cursor when the zone jumped backwards; such a minute has already passed.
          if (candidate.getTime() >= cursor.getTime()) return candidate;
        }
      }
    }
    // Move to 00:00 local of the next day. Adding 24 hours would skip a day when the clock went forward.
    cursor = instantOf({ year: parts.year, month: parts.month, day: parts.day + 1, hour: 0, minute: 0 }, timeZone);
  }
  return null;
}

/** Validates a schedule as the API receives it, with the sentence the operator reads on a bad one. */
export function validateSchedule(schedule: RoutineSchedule): void {
  if (schedule.kind === "interval") {
    if (!Number.isInteger(schedule.everyMinutes) || schedule.everyMinutes < 1) throw new ScheduleError("An interval is a whole number of minutes, at least one");
    return;
  }
  const fields = parseCron(schedule.expression);
  // Proves the zone exists, and that the expression can ever match — `0 0 30 2 *` never can.
  if (nextCronTime(fields, new Date(), schedule.timeZone) === null) throw new ScheduleError("That expression never comes round");
}

/**
 * When this schedule should next fire.
 *
 * `from` is the last firing where there was one, and the moment the schedule was written where there was
 * not — so a routine created at 09:05 with an hourly interval first runs at 10:05 rather than at once.
 */
export function nextDueAt(schedule: RoutineSchedule, from: Date): Date | null {
  if (schedule.kind === "interval") return new Date(from.getTime() + schedule.everyMinutes * MINUTE_MS);
  return nextCronTime(parseCron(schedule.expression), from, schedule.timeZone);
}

/**
 * The same wall-clock time one day before `at`, on the schedule's own clock.
 *
 * A day is not always 24 hours. On the morning a zone falls back, the day has 25 hours. Yesterday's 08:15 is then
 * 24 hours and 56 minutes before 08:11, so a look-back of 24 hours finds no firing for a daily routine. An interval
 * has no zone, so its day is 24 hours.
 */
export function oneDayBefore(schedule: RoutineSchedule, at: Date): Date {
  if (schedule.kind === "interval") return new Date(at.getTime() - 24 * 60 * MINUTE_MS);
  const local = localParts(at, schedule.timeZone);
  return instantOf({ year: local.year, month: local.month, day: local.day - 1, hour: local.hour, minute: local.minute }, schedule.timeZone);
}

/** Task 8.2: the next `n` times this schedule fires after `from`, in order. Fewer when it stops coming round. */
export function nextFires(schedule: RoutineSchedule, from: Date, n: number): Date[] {
  const fires: Date[] = [];
  let at = nextDueAt(schedule, from);
  while (at && fires.length < n) {
    fires.push(at);
    at = nextDueAt(schedule, at);
  }
  return fires;
}

/** Day 0 is Sunday, which is how `parseField` stores the field: it maps 7 onto 0. */
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/**
 * "Monday", "Monday and Tuesday", "Monday, Wednesday and Friday".
 *
 * Written out rather than taken from `Intl.ListFormat`, which puts a comma before the "and" in `en` and leaves it
 * out in `en-GB`. Picking a locale to get the punctuation is a trick the next reader has to decode, and the words
 * here are English the product writes itself, not text it localises.
 */
function listOf(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]!}`;
}

/** A single value, or null when the field matches more than one thing. `*` on minute or hour has no time to say. */
const only = (field: ReadonlySet<number>): number | null => (field.size === 1 ? [...field][0]! : null);
const pad = (value: number): string => String(value).padStart(2, "0");

/**
 * P11c D3: the two cron shapes this product actually writes, as a sentence.
 *
 * `m h * * d` is a weekly time and `m h * * *` is a daily one, and between them they cover every cadence a plan
 * has asked for. Anything else answers the expression back: a sentence for every cron is a second parser, and a
 * wrong sentence about when work runs is worse than an expression the reader can look up.
 */
function describeCron(schedule: CronSchedule): string | null {
  // `describeSchedule` has never thrown, and it is called while rendering a list. One stored expression this
  // parser refuses must not take the whole list down, so a refusal reads as "no sentence" and falls back.
  let fields: CronFields;
  try {
    fields = parseCron(schedule.expression);
  } catch {
    return null;
  }
  if (fields.dayOfMonthRestricted) return null;
  const minute = only(fields.minute);
  const hour = only(fields.hour);
  if (minute === null || hour === null) return null;
  if (fields.month.size !== 12) return null;
  const days = fields.dayOfWeekRestricted ? listOf([...fields.dayOfWeek].sort((a, b) => a - b).map((day) => WEEKDAY_NAMES[day]!)) : "day";
  return `Every ${days} at ${pad(hour)}:${pad(minute)}`;
}

/** A sentence for the UI: what this schedule means, in words, without asking anybody to read cron. */
export function describeSchedule(schedule: RoutineSchedule): string {
  if (schedule.kind === "interval") {
    if (schedule.everyMinutes === 1) return "Every minute";
    if (schedule.everyMinutes % 1440 === 0) {
      const days = schedule.everyMinutes / 1440;
      return days === 1 ? "Every day" : `Every ${days} days`;
    }
    if (schedule.everyMinutes % 60 === 0) {
      const hours = schedule.everyMinutes / 60;
      return hours === 1 ? "Every hour" : `Every ${hours} hours`;
    }
    return `Every ${schedule.everyMinutes} minutes`;
  }
  const words = describeCron(schedule);
  if (words === null) return `${schedule.expression} (${schedule.timeZone})`;
  // Nine in the morning is somewhere. UTC is the default and saying it on every row is noise.
  return schedule.timeZone === "UTC" ? words : `${words} (${schedule.timeZone})`;
}
