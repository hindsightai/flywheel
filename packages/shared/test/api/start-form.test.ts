import { describe, expect, it } from "vitest";
import { SOLUTIONS } from "../../src/solutions";
import { RUN_A_YOUTUBE_CHANNEL } from "../../src/solutions/run-a-youtube-channel";
import { SolutionAsk, SolutionInstantiate, asksOfGoal, defaultOfAsk, goalOf, northStarOfStart } from "../../src/api/solutions";

describe("a setup question on the Start form", () => {
  it("needs a default when it is optional", () => {
    expect(SolutionAsk.safeParse({ key: "subject", title: "What about?", field: { kind: "text" } }).success).toBe(false);
    expect(SolutionAsk.safeParse({ key: "subject", title: "What about?", field: { kind: "text" }, default: "The team picks it." }).success).toBe(true);
    expect(SolutionAsk.safeParse({ key: "site", title: "Which site?", field: { kind: "text" }, required: true }).success).toBe(true);
  });

  it("takes the key of an option as the default of a choice", () => {
    const field = { kind: "choice", options: [{ key: "one", label: "One" }, { key: "two", label: "Two" }] };
    expect(SolutionAsk.safeParse({ key: "pick", title: "Which?", field, default: "three" }).success).toBe(false);
    expect(SolutionAsk.safeParse({ key: "pick", title: "Which?", field, default: "two" }).success).toBe(true);
  });
});

describe("the goals of an entry", () => {
  it("preselects the first goal, and a key picks another", () => {
    expect(goalOf(RUN_A_YOUTUBE_CHANNEL, null)?.key).toBe(RUN_A_YOUTUBE_CHANNEL.goals[0]!.key);
    const last = RUN_A_YOUTUBE_CHANNEL.goals.at(-1)!;
    expect(goalOf(RUN_A_YOUTUBE_CHANNEL, last.key)?.key).toBe(last.key);
    expect(goalOf(RUN_A_YOUTUBE_CHANNEL, "no-such-goal")).toBeNull();
  });

  it("offers two to four goals in every entry with setup questions or a north star, and each goal with a north star reads a declared measure", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      if (solution.startingWork.asks.length === 0 && !solution.northStar) continue;
      expect(solution.goals.length, solution.key).toBeGreaterThanOrEqual(2);
      expect(solution.goals.length, solution.key).toBeLessThanOrEqual(4);
      for (const goal of solution.goals) {
        if (solution.northStar) expect(solution.northStar.measures.map((measure) => measure.key), `${solution.key} ${goal.key}`).toContain(goal.northStar?.measureKey);
        else expect(goal.northStar, `${solution.key} ${goal.key}`).toBeNull();
      }
    }
  });

  it("gives a goal's own default in place of the ask's", () => {
    const goal = RUN_A_YOUTUBE_CHANNEL.goals.find((candidate) => Object.keys(candidate.defaults).length > 0)!;
    const [key, value] = Object.entries(goal.defaults)[0]!;
    const ask = RUN_A_YOUTUBE_CHANNEL.startingWork.asks.find((candidate) => candidate.key === key)!;
    expect(defaultOfAsk(ask, goal)).toBe(value);
    expect(defaultOfAsk(ask, null)).toBe(ask.default);
  });

  it("leaves out the asks a goal omits", () => {
    const goal = RUN_A_YOUTUBE_CHANNEL.goals.find((candidate) => candidate.omits.length > 0)!;
    expect(asksOfGoal(RUN_A_YOUTUBE_CHANNEL, goal).map((ask) => ask.key)).not.toContain(goal.omits[0]);
  });

  it("takes the goal's north star, and the person's change over it", () => {
    const goal = RUN_A_YOUTUBE_CHANNEL.goals[0]!;
    expect(northStarOfStart(RUN_A_YOUTUBE_CHANNEL, goal, null)).toEqual({ fields: goal.northStar, changed: false });
    const other = RUN_A_YOUTUBE_CHANNEL.northStar!.measures.find((measure) => measure.key !== goal.northStar!.measureKey)!;
    const changed = northStarOfStart(RUN_A_YOUTUBE_CHANNEL, goal, { statement: "", measureKey: other.key, doneValue: 40 });
    expect(changed).toEqual({ fields: { statement: goal.northStar!.statement, measureKey: other.key, doneValue: 40 }, changed: true });
  });
});

describe("the start input", () => {
  it("takes nothing but the defaults", () => {
    expect(SolutionInstantiate.parse({})).toMatchObject({ goal: null, answers: {}, northStar: null, timezone: null });
  });
});
