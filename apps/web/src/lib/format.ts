import type { MeasureUnit } from "@hindsight-os/shared";

/**
 * An instant, in the reader's own clock. No `timeZone`, so `Intl` uses the runtime's — the browser's, for every
 * caller: nothing in this app fetches on the server, so a component that shows a time has no data until the client
 * has it, and these never reach the server-rendered HTML. Tests pin `TZ=UTC` (jest config, playwright config) so
 * their expected strings stay fixed.
 *
 * This used to be pinned to UTC, which meant an operator was told their run would retry at "8:33 PM" when their
 * clock would read 2:33 PM. A time nobody can act on is worse than no time.
 */
const dateTime = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });

export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso));
}

/** The day of an instant alone, in the reader's clock. "Oct 28, 2026". */
const dayOnly = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

export function formatDay(iso: string): string {
  return dayOnly.format(new Date(iso));
}

/** The month and the day of an instant, in the reader's clock. "Oct 28". */
const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

export function formatMonthDay(iso: string): string {
  return monthDay.format(new Date(iso));
}

/** The clock time alone, for a list of things that all happened today. "10:01 AM". */
const timeOnly = new Intl.DateTimeFormat("en-US", { timeStyle: "short" });

export function formatTime(iso: string): string {
  return timeOnly.format(new Date(iso));
}

/**
 * The day and the clock time in a named zone, with the zone: "Fri 08:15 CT". A routine keeps its schedule in a
 * zone, so its next run reads in that zone. With no zone it uses the reader's clock.
 */
export function formatWeekdayTime(iso: string, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "shortGeneric", ...(timeZone ? { timeZone } : {}) }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("weekday")} ${part("hour")}:${part("minute")} ${part("timeZoneName")}`;
}

// The one money formatter. The API carries cents and never a formatted amount, so every "$10.00" in the product
// comes from here and the locale is pinned in exactly one place, as the date formats above are.
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** Integer or fractional cents as "$10.00". Fractions of a cent are rounded for display only; the ledger keeps them. */
export function formatMoney(cents: number): string {
  return money.format(cents / 100);
}

/** A whole count with separators. 41274 tokens read as "41,274". */
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export function formatCount(value: number): string {
  return whole.format(value);
}

/** Up to one decimal, with separators. A count of 22140 reads as "22,140" and an average of 12.25 as "12.3". */
const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

/**
 * One measure's value, in the unit the measure declares.
 *
 * A percent fact carries percent points, because the page it was read from reports percent points: 74.3 reads
 * as "74.3%". A `money_cents` fact goes through the money formatter above. Seconds read as minutes and
 * seconds once the value passes a minute. A `yes_no` fact reads as "yes" for 1 and "no" for 0. A value between the
 * two, such as an average, reads as a number.
 */
export function formatMeasureValue(value: number, unit: MeasureUnit, currency?: string | null): string {
  if (unit === "yes_no" && (value === 0 || value === 1)) return value === 1 ? "yes" : "no";
  if (unit === "percent") return `${decimal.format(value)}%`;
  if (unit === "money_cents" && currency === null) return (value / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (unit === "money_cents" && currency && currency !== "USD") return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value / 100);
  if (unit === "money_cents") return formatMoney(value);
  if (unit === "seconds") {
    const total = Math.round(value);
    const minutes = Math.floor(total / 60);
    return minutes === 0 ? `${total}s` : `${minutes}m ${total % 60}s`;
  }
  return decimal.format(value);
}

/** The difference between two values of one measure. The difference between a yes and a no reads as a number. */
export function formatMeasureChange(value: number, unit: MeasureUnit, currency?: string | null): string {
  return formatMeasureValue(value, unit === "yes_no" ? "count" : unit, currency);
}

/**
 * **Stays UTC, and must.** A `CalendarDate` is a day on a calendar, not an instant: a due date of `2026-11-01` is
 * the first of November for everyone. It is read here as midnight UTC, so formatting it in a zone behind UTC would
 * render it as the day before — the one timestamp in the product that a local clock makes *wrong*.
 */
const dateOnly = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

/** A `CalendarDate` (`YYYY-MM-DD`, no zone) rendered as "Nov 1, 2026". */
export function formatDate(calendarDate: string): string {
  return dateOnly.format(new Date(`${calendarDate}T00:00:00Z`));
}

// Progress dates write the day first ("1 Feb 2027"), so these two are `en-GB` on purpose, as the slot formats below are.
const calendarDayFirst = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const calendarMonthDayFirst = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });

/** A `CalendarDate` as "1 Feb 2027". It has no zone, so it is read as UTC. */
export function formatCalendarDay(calendarDate: string): string {
  return calendarDayFirst.format(new Date(`${calendarDate}T00:00:00Z`));
}

/** A `CalendarDate` as "17 Oct", with no year. It has no zone, so it is read as UTC. */
export function formatCalendarMonthDay(calendarDate: string): string {
  return calendarMonthDayFirst.format(new Date(`${calendarDate}T00:00:00Z`));
}

/*
 * The four formats of a function's publish slots. The mock (`steady-state.html#bf`) writes the day first,
 * "Wednesday 28 October" and "Since 19 October", so these are `en-GB` on purpose, as are the two calendar-day formats above. The rest stay `en-US`.
 * Each one reads the instant in the promise's own zone, because a slot at 18:00 Chicago is the Chicago day's.
 */

/** A calendar day as "Wednesday 28 October". It has no zone, so it is read as UTC. */
export function formatSlotDay(day: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${day}T00:00:00Z`));
}

/** The time of day an instant falls on in a timezone, as `18:00`. */
export function formatSlotClock(timezone: string, iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

/** An instant as the day it fell on in a timezone: "19 October". */
export function formatSlotSince(timezone: string, iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, day: "numeric", month: "long" }).format(new Date(iso));
}

/** A timezone as its short name with no summer or winter in it: "CT" for America/Chicago. */
export function formatZone(timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "shortGeneric" }).formatToParts(new Date()).find((part) => part.type === "timeZoneName")?.value ?? timezone;
}
