import { describe, expect, it } from "vitest";
import { effectOf, upOf } from "../../src/services/decision-effect";

describe("effectOf", () => {
  it("effect: helped, hurt or no-change against the spread before", () => {
    expect(effectOf({ before: 100, after: 130, spread: 10, up: true })).toBe("helped");
    expect(effectOf({ before: 100, after: 105, spread: 10, up: true })).toBe("no-change");
    expect(effectOf({ before: 100, after: 80, spread: 10, up: true })).toBe("hurt");
    expect(effectOf({ before: 100, after: 80, spread: 10, up: false })).toBe("helped");
    expect(effectOf({ before: 100, after: 130, spread: 10, up: false })).toBe("hurt");
  });

  it("a move equal to the spread is no-change, because the rule needs a move of more than the spread", () => {
    expect(effectOf({ before: 100, after: 110, spread: 10, up: true })).toBe("no-change");
    expect(effectOf({ before: 100, after: 90, spread: 10, up: true })).toBe("no-change");
    expect(effectOf({ before: 100, after: 110.0001, spread: 10, up: true })).toBe("helped");
  });

  it("a spread of 0 counts any move as a change", () => {
    expect(effectOf({ before: 100, after: 101, spread: 0, up: true })).toBe("helped");
    expect(effectOf({ before: 100, after: 99, spread: 0, up: true })).toBe("hurt");
    expect(effectOf({ before: 100, after: 100, spread: 0, up: true })).toBe("no-change");
  });
});

describe("effectOf with numbers that give no reliable signal", () => {
  it("is no-change when an input is not finite", () => {
    expect(effectOf({ before: Number.NaN, after: 130, spread: 10, up: true })).toBe("no-change");
    expect(effectOf({ before: 100, after: Number.NaN, spread: 10, up: true })).toBe("no-change");
    expect(effectOf({ before: 100, after: 130, spread: Number.NaN, up: true })).toBe("no-change");
    expect(effectOf({ before: 100, after: Number.POSITIVE_INFINITY, spread: 10, up: true })).toBe("no-change");
  });

  it("is no-change when the spread is below 0", () => {
    expect(effectOf({ before: 100, after: 130, spread: -1, up: true })).toBe("no-change");
    expect(effectOf({ before: 100, after: 70, spread: -1, up: true })).toBe("no-change");
  });
});

describe("upOf", () => {
  it("uses the done value when the north star has one", () => {
    expect(upOf({ doneValue: 1000, start: 100, goal: { startValue: 100, target: 50 } })).toBe(true);
    expect(upOf({ doneValue: 10, start: 100, goal: null })).toBe(false);
  });

  it("uses the goal's target against its start when there is no done value", () => {
    expect(upOf({ doneValue: null, start: 100, goal: { startValue: 100, target: 120 } })).toBe(true);
    expect(upOf({ doneValue: null, start: 100, goal: { startValue: 100, target: 80 } })).toBe(false);
  });

  it("is null when neither gives a direction", () => {
    expect(upOf({ doneValue: null, start: 100, goal: null })).toBeNull();
    expect(upOf({ doneValue: null, start: 100, goal: { startValue: 100, target: 100 } })).toBeNull();
    expect(upOf({ doneValue: 100, start: 100, goal: null })).toBeNull();
  });
});
