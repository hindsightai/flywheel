import { describe, expect, it } from "vitest";
import { OUTCOME_TAG_KEYS, effectOf, fnTag, goalEventTags, measureTag, hypothesisEventTags, paceEventTags, teamTestEventTags, upOf } from "../../src/services/outcome-tags";

const fn = { slug: "growth" };
const hyp = { slug: "short-titles" };
const goal = { id: "g1", measureKey: "views" };

describe("the static tags of the outcome events (PRD 4.15.1)", () => {
  it("a goal event carries the goal, its hypothesis and its measure", () => {
    expect(goalEventTags(fn, goal, hyp)).toEqual(["fn:growth", "goal:g1", "hypothesis:short-titles", "measure:views"]);
  });

  it("an ended goal adds its result", () => {
    expect(goalEventTags(fn, goal, hyp, "missed")).toContain("result:missed");
    expect(goalEventTags(fn, goal, hyp, "met")).toContain("result:met");
    expect(goalEventTags(fn, goal, hyp, "dropped")).toContain("result:dropped");
  });

  it("a hypothesis event carries its slug, and its result once decided", () => {
    expect(hypothesisEventTags(fn, hyp)).toEqual(["fn:growth", "hypothesis:short-titles"]);
    expect(hypothesisEventTags(fn, hyp, "held")).toContain("result:held");
    expect(hypothesisEventTags(fn, hyp, "failed")).toEqual(["fn:growth", "hypothesis:short-titles", "result:failed"]);
  });

  it("a team test event carries the test, its hypothesis and its measure", () => {
    expect(teamTestEventTags(fn, { id: "t1", measureKey: "views" }, hyp)).toEqual(["fn:growth", "test:t1", "hypothesis:short-titles", "measure:views"]);
  });

  it("a pace event carries the goal, its hypothesis, its measure and the pace status", () => {
    expect(paceEventTags(fn, goal, hyp, "far-behind")).toEqual(["fn:growth", "goal:g1", "hypothesis:short-titles", "measure:views", "pace:far-behind"]);
  });

  it("a measure key is written in lower case, because Hindsight compares labels in lower case", () => {
    expect(goalEventTags(fn, { id: "g1", measureKey: "Views" }, hyp)).toContain("measure:views");
    expect(teamTestEventTags(fn, { id: "t1", measureKey: "Views" }, hyp)).toContain("measure:views");
  });

  it("the tag keys are the keys the entity labels use", () => {
    expect(OUTCOME_TAG_KEYS).toEqual(["goal", "hypothesis", "measure", "test", "effect", "cause", "choice", "pace"]);
  });
});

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

describe("fnTag and measureTag", () => {
  it("build the function tag and the measure tag in lower case", () => {
    expect(fnTag("growth")).toBe("fn:growth");
    expect(measureTag("Views")).toBe("measure:views");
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
