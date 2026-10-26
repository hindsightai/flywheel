import type { KeyResultDirection, KeyResultUnit } from "@hindsight-os/shared";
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

// The one money formatter. The API carries cents and never a formatted amount, so every "$10.00" in the product
// comes from here and the locale is pinned in exactly one place, as the date formats above are.
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** Integer or fractional cents as "$10.00". Fractions of a cent are rounded for display only; the ledger keeps them. */
export function formatMoney(cents: number): string {
  return money.format(cents / 100);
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

const count = new Intl.NumberFormat("en-US");

/** A key result's number in its unit: `500`, `55%`, `3/wk`, `12/mo`, `$1,000.00`. The OKR board and the goal page read it the same. */
export function formatKeyResultValue(value: number, unit: KeyResultUnit): string {
  switch (unit) {
    case "%":
      return `${count.format(value)}%`;
    case "/wk":
    case "/mo":
      return `${count.format(value)}${unit}`;
    case "usd":
      return formatMoney(value * 100);
    case "count":
      return count.format(value);
  }
}

/** The spec's rule for an objective: a sentence with no digits. A digit means a key result has climbed into the headline. */
export const hasDigit = (title: string): boolean => /\d/.test(title);

const PERCENT_STEP = 5;
/** A percentage cannot pass a hundred, so the stepper stops there. */
export const PERCENT_CAP = 100;

/**
 * One notch of the stepper: a power of ten one order below the target (500 steps by 10, 2,000 by 100), never below
 * one; percentages step by five. The Boss nudges a number, they do not type one — a different number is said in words.
 */
export function stepFor(target: number, unit: KeyResultUnit): number {
  if (unit === "%") return PERCENT_STEP;
  return Math.max(1, 10 ** (Math.floor(Math.log10(target)) - 1));
}

/** The target after a notch down or up, kept positive and, for a percentage, under the cap. */
export function steppedTarget(target: number, unit: KeyResultUnit, direction: -1 | 1): number {
  const step = stepFor(target, unit);
  const next = Math.round((target + direction * step) * 1e6) / 1e6;
  if (next < 1) return 1;
  if (unit === "%" && next > PERCENT_CAP) return PERCENT_CAP;
  return next;
}

/**
 * The message-key suffix for a key result's direction, so three renderers cannot drift apart.
 *
 * `at_least` is the plain one and keeps the bare key, which is also what every number written before the
 * direction existed reads as.
 */
export const DIRECTION_SUFFIX = { at_least: "", at_most: "AtMost", exactly: "Exactly" } as const satisfies Record<KeyResultDirection, string>;
