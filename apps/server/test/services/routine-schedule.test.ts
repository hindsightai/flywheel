import { describe, expect, it } from "vitest";
import { ScheduleError, canonicalSchedule, describeSchedule, instantOf, localParts, nextCronTime, nextDueAt, nextFires, oneDayBefore, parseCron, validateSchedule } from "../../src/services/routine-schedule";

const at = (iso: string) => new Date(iso);
const next = (expression: string, from: string, timeZone = "UTC") => nextCronTime(parseCron(expression), at(from), timeZone)?.toISOString() ?? null;

it("keeps only the schedule fields in a canonical clock receipt", () => {
  const cron = { kind: "cron" as const, expression: " 0  8,12 * * * ", timeZone: "America/Denver", other: "private" };
  expect(canonicalSchedule(cron)).toEqual({ kind: "cron", expression: "0 8,12 * * *", timeZone: "America/Denver" });
  const interval = { kind: "interval" as const, everyMinutes: 45, other: true };
  expect(canonicalSchedule(interval)).toEqual({ kind: "interval", everyMinutes: 45 });
});

describe("parsing a cron expression", () => {
  it("takes a star, a number, a list, a range, and a step", () => {
    expect([...parseCron("0 * * * *").minute]).toEqual([0]);
    expect([...parseCron("0,30 * * * *").minute].sort((a, b) => a - b)).toEqual([0, 30]);
    expect([...parseCron("0 9-11 * * *").hour].sort((a, b) => a - b)).toEqual([9, 10, 11]);
    expect([...parseCron("*/15 * * * *").minute].sort((a, b) => a - b)).toEqual([0, 15, 30, 45]);
    expect([...parseCron("0 9-17/4 * * *").hour].sort((a, b) => a - b)).toEqual([9, 13, 17]);
  });

  /** Sunday is 0 in half the world's crontabs and 7 in the other half. Both have to mean Sunday. */
  it("reads 7 and 0 as the same day", () => {
    expect([...parseCron("0 0 * * 7").dayOfWeek]).toEqual([0]);
    expect([...parseCron("0 0 * * 0").dayOfWeek]).toEqual([0]);
  });

  it("refuses what it cannot mean", () => {
    for (const bad of ["", "0 0 * *", "0 0 * * * *", "60 * * * *", "0 24 * * *", "0 0 32 * *", "0 0 * 13 *", "0 0 * * 8", "x * * * *", "5-1 * * * *", "*/0 * * * *", "0,, * * * *"]) {
      expect(() => parseCron(bad), bad).toThrow(ScheduleError);
    }
  });
});

describe("when a cron expression next comes round", () => {
  it("finds the next matching minute, never the current one twice", () => {
    expect(next("0 * * * *", "2026-10-22T09:00:00.000Z")).toBe("2026-10-22T10:00:00.000Z");
    expect(next("0 * * * *", "2026-10-22T09:00:30.000Z")).toBe("2026-10-22T10:00:00.000Z");
    expect(next("*/15 * * * *", "2026-10-22T09:07:00.000Z")).toBe("2026-10-22T09:15:00.000Z");
  });

  it("rolls over a day, a month and a year", () => {
    expect(next("0 9 * * *", "2026-10-22T10:00:00.000Z")).toBe("2026-10-23T09:00:00.000Z");
    expect(next("0 9 1 * *", "2026-10-22T10:00:00.000Z")).toBe("2026-11-01T09:00:00.000Z");
    expect(next("0 9 1 1 *", "2026-10-22T10:00:00.000Z")).toBe("2027-01-01T09:00:00.000Z");
  });

  it("finds a leap day rather than giving up", () => {
    expect(next("0 0 29 2 *", "2027-03-01T00:00:00.000Z")).toBe("2028-02-29T00:00:00.000Z");
  });

  /** Classic cron: both day fields restricted means either may match; one restricted means both must. */
  it("ORs the two day fields when both are restricted and ANDs them when one is not", () => {
    // The 1st, or any Monday — 2026-10-26 is a Monday, and the 1st of November comes after it.
    expect(next("0 0 1 * 1", "2026-10-22T00:00:00.000Z")).toBe("2026-10-26T00:00:00.000Z");
    // Only Mondays: the day-of-month star must not narrow it to the 1st.
    expect(next("0 0 * * 1", "2026-10-22T00:00:00.000Z")).toBe("2026-10-26T00:00:00.000Z");
    // Only the 1st: the day-of-week star must not widen it to every day.
    expect(next("0 0 1 * *", "2026-10-22T00:00:00.000Z")).toBe("2026-11-01T00:00:00.000Z");
  });

  it("answers null for an expression that never comes round", () => {
    expect(next("0 0 30 2 *", "2026-01-01T00:00:00.000Z")).toBeNull();
  });
});

/**
 * The half of this that matters.
 *
 * "Every weekday at 09:00" means nine in the morning where the company is. A schedule that drifts by an hour
 * twice a year is a schedule nobody trusts, and the arithmetic is done against the IANA database in the
 * platform rather than against an offset anybody wrote down.
 */
describe("a schedule in somebody's own timezone", () => {
  it("fires at nine in the morning there, not here", () => {
    // New York is UTC-4 in October: 09:00 local is 13:00Z.
    expect(next("0 9 * * *", "2026-10-22T00:00:00.000Z", "America/New_York")).toBe("2026-10-22T13:00:00.000Z");
    // Kolkata is UTC+5:30, which is also the test that half-hour zones work.
    expect(next("0 9 * * *", "2026-10-22T00:00:00.000Z", "Asia/Kolkata")).toBe("2026-10-22T03:30:00.000Z");
  });

  /** The clock went back: 09:00 local is now 14:00Z, and the routine still runs at nine. */
  it("keeps the local hour across a fall-back change", () => {
    expect(next("0 9 * * *", "2026-11-01T20:00:00.000Z", "America/New_York")).toBe("2026-11-02T14:00:00.000Z");
  });

  /** And across a spring-forward change, where the offset moves the other way. */
  it("keeps the local hour across a spring-forward change", () => {
    expect(next("0 9 * * *", "2026-03-08T20:00:00.000Z", "America/New_York")).toBe("2026-03-09T13:00:00.000Z");
  });

  /**
   * 02:30 does not exist on the morning the clock springs forward.
   *
   * Every scheduler has to choose, and the choice here is the one people expect: the run happens at the
   * instant just after the jump rather than not at all. Silently dropping a day's run would be the worst of
   * the options, because nothing would say it had happened.
   */
  it("still fires on the morning a local time is skipped", () => {
    const fired = next("30 2 * * *", "2026-03-08T00:00:00.000Z", "America/New_York");
    expect(fired).not.toBeNull();
    // 2026-03-08 02:30 EST does not exist; 03:00 EDT is 07:00Z.
    expect(fired).toBe("2026-03-08T07:00:00.000Z");
  });

  /**
   * 01:30 happens twice on the morning the clock goes back, and the answer is the first.
   *
   * Picking the second would move the run an hour later than every other day of the year, and would do it
   * silently. The first keeps a daily schedule at the same wall-clock time either side of the change.
   */
  it("takes the first of a repeated local hour", () => {
    // 2026-11-01: 02:00 EDT becomes 01:00 EST in New York, so 01:30 occurs at 05:30Z and again at 06:30Z.
    expect(instantOf({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, "America/New_York").toISOString()).toBe("2026-11-01T05:30:00.000Z");
    expect(next("30 1 * * *", "2026-10-31T23:00:00.000Z", "America/New_York")).toBe("2026-11-01T05:30:00.000Z");
  });

  /** And it fires once that morning, not twice: the second 01:30 is behind the cursor by then. */
  it("fires once on the morning an hour repeats", () => {
    const first = next("30 1 * * *", "2026-10-31T23:00:00.000Z", "America/New_York");
    expect(first).toBe("2026-11-01T05:30:00.000Z");
    expect(next("30 1 * * *", first as string, "America/New_York")).toBe("2026-11-02T06:30:00.000Z");
  });

  /**
   * Midnight reads as hour 0 of the new day, which is the one reading a daily routine depends on: an hour 24
   * of the day before would put every midnight run on the wrong date.
   */
  it("reads back the wall clock it was given, with midnight as hour 0", () => {
    expect(localParts(at("2026-10-22T13:00:00.000Z"), "America/New_York")).toMatchObject({ year: 2026, month: 10, day: 22, hour: 9, minute: 0, weekday: 4 });
    expect(localParts(at("2026-10-22T04:00:00.000Z"), "America/New_York")).toMatchObject({ day: 22, hour: 0 });
    // And the schedule built on it agrees: midnight local on the 22nd, not the small hours of the 23rd.
    expect(next("0 0 * * *", "2026-10-21T12:00:00.000Z", "America/New_York")).toBe("2026-10-22T04:00:00.000Z");
  });

  it("turns a wall clock back into the instant it names", () => {
    expect(instantOf({ year: 2026, month: 10, day: 22, hour: 9, minute: 0 }, "America/New_York").toISOString()).toBe("2026-10-22T13:00:00.000Z");
    expect(instantOf({ year: 2026, month: 1, day: 22, hour: 9, minute: 0 }, "America/New_York").toISOString()).toBe("2026-01-22T14:00:00.000Z");
  });

  it("refuses a zone that does not exist", () => {
    expect(() => validateSchedule({ kind: "cron", expression: "0 9 * * *", timeZone: "Mars/Olympus" })).toThrow(ScheduleError);
  });
});

describe("what the sweep asks for", () => {
  /**
   * `nextDueAt` is what the stored `next_due_at` comes from, so the zone has to survive the trip through it.
   * Asserting it only against `nextCronTime` would leave the one line the sweep actually calls uncovered.
   */
  it("carries the schedule's own timezone into the stored due time", () => {
    const due = nextDueAt({ kind: "cron", expression: "0 9 * * *", timeZone: "America/New_York" }, at("2026-10-22T00:00:00.000Z"));
    expect(due?.toISOString()).toBe("2026-10-22T13:00:00.000Z");
    const utc = nextDueAt({ kind: "cron", expression: "0 9 * * *", timeZone: "UTC" }, at("2026-10-22T00:00:00.000Z"));
    expect(utc?.toISOString()).toBe("2026-10-22T09:00:00.000Z");
  });

  /** A routine that fires only on a leap day still gets a due time; the search has to reach past a year. */
  it("looks far enough ahead to find a leap day", () => {
    expect(nextDueAt({ kind: "cron", expression: "0 0 29 2 *", timeZone: "UTC" }, at("2027-03-01T00:00:00.000Z"))?.toISOString()).toBe("2028-02-29T00:00:00.000Z");
  });
});

describe("one day before", () => {
  const chicago = { kind: "cron" as const, expression: "15 8 * * *", timeZone: "America/Chicago" };
  /** 08:11 CST on 2026-11-01 is 14:11Z. The day had 25 hours, so 08:11 CDT the day before is 25 hours earlier. */
  it("is the same wall-clock time yesterday, 25 hours back on the day the clocks go back", () => {
    expect(oneDayBefore(chicago, at("2026-11-01T14:11:00.000Z")).toISOString()).toBe("2026-10-31T13:11:00.000Z");
    // So yesterday's 08:15 CDT is in the day, and a daily routine has one firing in it.
    expect(nextDueAt(chicago, oneDayBefore(chicago, at("2026-11-01T14:11:00.000Z")))?.toISOString()).toBe("2026-10-31T13:15:00.000Z");
  });

  it("is 23 hours back on the day the clocks go forward", () => {
    expect(oneDayBefore(chicago, at("2026-03-08T18:00:00.000Z")).toISOString()).toBe("2026-03-07T19:00:00.000Z");
  });

  it("is 24 hours back for an interval, which has no zone", () => {
    expect(oneDayBefore({ kind: "interval", everyMinutes: 60 }, at("2026-11-01T14:11:00.000Z")).toISOString()).toBe("2026-10-31T14:11:00.000Z");
  });
});

describe("an interval", () => {
  /** Counted from the last firing, so a routine written at 09:05 runs at 10:05 rather than at once. */
  it("counts from the last firing", () => {
    expect(nextDueAt({ kind: "interval", everyMinutes: 60 }, at("2026-10-22T09:05:00.000Z"))?.toISOString()).toBe("2026-10-22T10:05:00.000Z");
  });

  it("refuses zero and a fraction", () => {
    expect(() => validateSchedule({ kind: "interval", everyMinutes: 0 })).toThrow(ScheduleError);
    expect(() => validateSchedule({ kind: "interval", everyMinutes: 1.5 })).toThrow(ScheduleError);
  });
});

describe("saying what a schedule means", () => {
  /** Nobody should have to read cron to know when their routine runs. */
  it("says it in words where it can", () => {
    expect(describeSchedule({ kind: "interval", everyMinutes: 1 })).toBe("Every minute");
    expect(describeSchedule({ kind: "interval", everyMinutes: 30 })).toBe("Every 30 minutes");
    expect(describeSchedule({ kind: "interval", everyMinutes: 60 })).toBe("Every hour");
    expect(describeSchedule({ kind: "interval", everyMinutes: 180 })).toBe("Every 3 hours");
    expect(describeSchedule({ kind: "interval", everyMinutes: 1440 })).toBe("Every day");
    expect(describeSchedule({ kind: "cron", expression: "0 9 * * 1-5", timeZone: "America/New_York" })).toBe("Every Monday, Tuesday, Wednesday, Thursday and Friday at 09:00 (America/New_York)");
  });
});

/**
 * P11c D3: the cadence goes on the plan the Boss approves, so it has to read as a sentence. It used to answer the
 * expression back with the zone in brackets, which is the cron the function says nobody should have to read.
 */
describe("describeSchedule: a cron cadence in words", () => {
  it("says a weekly time", () => {
    expect(describeSchedule({ kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" })).toBe("Every Monday at 09:00");
    expect(describeSchedule({ kind: "cron", expression: "30 17 * * 5", timeZone: "UTC" })).toBe("Every Friday at 17:30");
  });

  it("says a daily time", () => {
    expect(describeSchedule({ kind: "cron", expression: "0 9 * * *", timeZone: "UTC" })).toBe("Every day at 09:00");
    expect(describeSchedule({ kind: "cron", expression: "5 0 * * *", timeZone: "UTC" })).toBe("Every day at 00:05");
  });

  it("names a zone that is not UTC, because nine in the morning is somewhere", () => {
    expect(describeSchedule({ kind: "cron", expression: "0 9 * * 1", timeZone: "America/New_York" })).toBe("Every Monday at 09:00 (America/New_York)");
  });

  it("names several weekdays", () => {
    expect(describeSchedule({ kind: "cron", expression: "0 9 * * 1,3,5", timeZone: "UTC" })).toBe("Every Monday, Wednesday and Friday at 09:00");
    expect(describeSchedule({ kind: "cron", expression: "0 9 * * 1-5", timeZone: "UTC" })).toBe("Every Monday, Tuesday, Wednesday, Thursday and Friday at 09:00");
  });

  it("answers the expression back for a shape it has no sentence for", () => {
    // A day of the month, a step, or several hours. Writing a sentence for every cron is a second parser.
    expect(describeSchedule({ kind: "cron", expression: "0 9 1 * *", timeZone: "UTC" })).toBe("0 9 1 * * (UTC)");
    expect(describeSchedule({ kind: "cron", expression: "0 */4 * * *", timeZone: "UTC" })).toBe("0 */4 * * * (UTC)");
  });

  it("leaves every interval cadence exactly as it was", () => {
    expect(describeSchedule({ kind: "interval", everyMinutes: 1 })).toBe("Every minute");
    expect(describeSchedule({ kind: "interval", everyMinutes: 60 })).toBe("Every hour");
    expect(describeSchedule({ kind: "interval", everyMinutes: 1440 })).toBe("Every day");
    expect(describeSchedule({ kind: "interval", everyMinutes: 10080 })).toBe("Every 7 days");
  });
});

describe("the next fires of a schedule", () => {
  /** Chicago leaves daylight saving on 2026-11-01. 08:15 is 13:15 UTC before it and 14:15 UTC after it. */
  it("answers the next five 08:15s in Chicago across a daylight-saving change", () => {
    const fires = nextFires({ kind: "cron", expression: "15 8 * * *", timeZone: "America/Chicago" }, at("2026-10-30T00:00:00.000Z"), 5);
    expect(fires.map((fire) => fire.toISOString())).toEqual([
      "2026-10-30T13:15:00.000Z",
      "2026-10-31T13:15:00.000Z",
      "2026-11-01T14:15:00.000Z",
      "2026-11-02T14:15:00.000Z",
      "2026-11-03T14:15:00.000Z",
    ]);
  });

  it("steps an interval from the time it is given", () => {
    const fires = nextFires({ kind: "interval", everyMinutes: 90 }, at("2026-10-30T00:00:00.000Z"), 3);
    expect(fires.map((fire) => fire.toISOString())).toEqual(["2026-10-30T01:30:00.000Z", "2026-10-30T03:00:00.000Z", "2026-10-30T04:30:00.000Z"]);
  });

  it("answers no fires for zero", () => {
    expect(nextFires({ kind: "interval", everyMinutes: 60 }, at("2026-10-30T00:00:00.000Z"), 0)).toEqual([]);
  });
});
