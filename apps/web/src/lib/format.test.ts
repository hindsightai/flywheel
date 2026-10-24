import { formatDate, formatDateTime, formatKeyResultValue, formatMoney, hasDigit, stepFor, steppedTarget } from "./format";

/**
 * Two kinds of value that look alike and must not be treated alike.
 *
 * An **instant** is a moment that happened, or will. It is stored as `timestamptz`, travels as ISO with a `Z`, and
 * belongs on the reader's own clock. It used to be pinned to UTC, so an operator was told their run would retry at
 * "8:33 PM" when their own clock read 2:33 PM. A time nobody can act on is worse than no time at all.
 *
 * A **calendar date** is a day, not a moment: a due date of `2026-11-01` is the first of November for everyone. It
 * is stored as `date` — four columns, a project's start and target, a goal's target, a task's due date — and is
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
 * The arithmetic behind the OKR board's stepper, and the rule that keeps a number out of an objective's words.
 * It lives here rather than in the board because both the board and the goal pages read a key result's value, and
 * a step is a number's own business, not a component's.
 */
describe("a key result's numbers", () => {
  it("formats a value in its unit", () => {
    expect(formatKeyResultValue(1500, "count")).toBe("1,500");
    expect(formatKeyResultValue(55, "%")).toBe("55%");
    expect(formatKeyResultValue(3, "/wk")).toBe("3/wk");
    expect(formatKeyResultValue(12, "/mo")).toBe("12/mo");
    expect(formatKeyResultValue(1000, "usd")).toBe("$1,000.00");
  });

  it("steps by the power of ten one order below the target, never below one; five for a percentage", () => {
    expect(stepFor(500, "count")).toBe(10);
    expect(stepFor(2000, "count")).toBe(100);
    expect(stepFor(12, "/wk")).toBe(1);
    expect(stepFor(7, "count")).toBe(1);
    expect(stepFor(55, "%")).toBe(5);
  });

  it("keeps the target positive and caps a percentage at 100", () => {
    expect(steppedTarget(500, "count", -1)).toBe(490);
    expect(steppedTarget(500, "count", 1)).toBe(510);
    expect(steppedTarget(1, "count", -1)).toBe(1);
    expect(steppedTarget(98, "%", 1)).toBe(100);
    expect(steppedTarget(100, "%", 1)).toBe(100);
  });

  it("sees a digit anywhere in an objective's title", () => {
    expect(hasDigit("Become the channel runners come back to")).toBe(false);
    expect(hasDigit("Reach 1,000 subscribers")).toBe(true);
  });
});
