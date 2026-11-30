import { formatDate, formatDateTime, formatMeasureChange, formatMeasureValue, formatMoney } from "../../src/lib/format";

/**
 * Two kinds of value that look alike and must not be treated alike.
 *
 * An **instant** is a moment that happened, or will. It is stored as `timestamptz`, travels as ISO with a `Z`, and
 * belongs on the reader's own clock. It used to be pinned to UTC, so an operator was told their run would retry at
 * "8:33 PM" when their own clock read 2:33 PM. A time nobody can act on is worse than no time at all.
 *
 * A **calendar date** is a day, not a moment: a due date of `2026-11-01` is the first of November for everyone. It
 * is stored as `date` — a project's start and target, and a task's due date — and is
 * read here as midnight UTC. Rendering *that* on a local clock is what would break it: anyone behind UTC would see
 * the day before. So it stays pinned, and that is what the second test here guards.
 *
 * **The instant's half is asserted in `e2e/foundation.spec.ts`, not here, and deliberately.** Node resolves its
 * timezone once at startup, so `process.env.TZ` cannot be changed inside a running suite — an in-process attempt
 * reads as a passing test while proving nothing. Playwright sets a real browser's `timezoneId` per test, which is
 * both a real zone and the real renderer. Both runners otherwise pin UTC so expected strings do not depend on where
 * the suite runs.
 */
describe("formatting a time", () => {
  it("keeps a calendar date on its own day, whatever the clock says", () => {
    // Midnight UTC on the first. The runner is pinned to UTC, so this guards the pin rather than the zone: remove
    // `timeZone: "UTC"` from `dateOnly` and a reader behind UTC sees "Oct 31, 2026" for a date nobody moved.
    expect(formatDate("2026-11-01")).toBe("Nov 1, 2026");
    expect(formatDate("2026-01-01")).toBe("Jan 1, 2026");
  });

  it("renders an instant as a date and a time", () => {
    expect(formatDateTime("2026-10-20T20:33:00.000Z")).toBe("Oct 20, 2026, 8:33 PM"); // under the runner's pinned UTC
  });

  it("formats cents as money, and rounds only for display", () => {
    expect(formatMoney(1000)).toBe("$10.00");
    expect(formatMoney(1.6825)).toBe("$0.02");
  });
});

/**
 * A measure's unit decides how its value reads. A percent must never render as a count.
 *
 * A percent fact carries percent points, because the page it was read from reports percent points: YouTube
 * Studio shows 74.3%, and the fact stores 74.3.
 */
describe("formatting a measure", () => {
  it("renders each unit in its own form", () => {
    expect(formatMeasureValue(22_140, "count")).toBe("22,140");
    expect(formatMeasureValue(74.32, "percent")).toBe("74.3%");
    expect(formatMeasureValue(1000, "money_cents")).toBe("$10.00");
    expect(formatMeasureValue(35, "seconds")).toBe("35s");
    expect(formatMeasureValue(95, "seconds")).toBe("1m 35s");
  });

  it("renders a yes/no fact as a word, and a value between the two as a number", () => {
    expect(formatMeasureValue(1, "yes_no")).toBe("yes");
    expect(formatMeasureValue(0, "yes_no")).toBe("no");
    expect(formatMeasureValue(0.5, "yes_no")).toBe("0.5");
  });

  it("renders the difference between a yes and a no as a number", () => {
    expect(formatMeasureChange(1, "yes_no")).toBe("1");
    expect(formatMeasureChange(2.5, "percent")).toBe("2.5%");
  });
});
