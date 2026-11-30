import { describe, expect, it } from "vitest";
import { SOLUTIONS } from "../../src/solutions";
import { RUN_A_YOUTUBE_CHANNEL } from "../../src/solutions/run-a-youtube-channel";
import { Solution, SolutionAsk, SolutionInstantiate } from "../../src/api/solutions";

describe("a quick question on the Start form", () => {
  it("is a yes or a no, a pick or one short line", () => {
    expect(SolutionAsk.safeParse({ key: "has-one", title: "Do you have one?", field: { kind: "yes-no" } }).success).toBe(true);
    expect(SolutionAsk.safeParse({ key: "has-one", title: "Do you have one?", field: { kind: "yes-no", yesAsks: "Its name" } }).success).toBe(true);
    expect(SolutionAsk.safeParse({ key: "site", title: "Which site?", field: { kind: "text" } }).success).toBe(true);
    expect(SolutionAsk.safeParse({ key: "pick", title: "Which?", field: { kind: "choice", options: [{ key: "one", label: "One" }] } }).success).toBe(false);
  });

  it("asks about an account only with a yes or a no", () => {
    expect(SolutionAsk.safeParse({ key: "site", title: "Which site?", field: { kind: "text" }, account: "google" }).success).toBe(false);
    expect(SolutionAsk.safeParse({ key: "has-one", title: "Do you have one?", field: { kind: "yes-no" }, account: "google" }).success).toBe(true);
  });

  it("names a slot of its entry when it asks about an account", () => {
    const asks = [{ key: "has-one", title: "Do you have one?", field: { kind: "yes-no" }, account: "no-such-slot" }];
    expect(Solution.safeParse({ ...RUN_A_YOUTUBE_CHANNEL, startingWork: { ...RUN_A_YOUTUBE_CHANNEL.startingWork, asks } }).success).toBe(false);
  });
});

describe("the quick questions of the entries", () => {
  it("are at most 3 for each entry", () => {
    for (const solution of Object.values(SOLUTIONS)) expect(solution.startingWork.asks.length, solution.key).toBeLessThanOrEqual(3);
  });

  it("ask whether the boss already has each account the work needs", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      const asked = new Set(solution.startingWork.asks.map((ask) => ask.account));
      for (const slot of solution.startingWork.connections.filter((candidate) => candidate.level === "required")) expect(asked.has(slot.key), `${solution.key} ${slot.key}`).toBe(true);
    }
  });

  it("ask the video channel entry for the channel, the channels to model and the format", () => {
    const asks = RUN_A_YOUTUBE_CHANNEL.startingWork.asks;
    expect(asks.map((ask) => ask.key)).toEqual(["has-a-channel", "channels-to-model", "which-format"]);
    expect(asks[0]).toMatchObject({ field: { kind: "yes-no", yesAsks: "Its handle" }, account: "google" });
  });
});

describe("the start input", () => {
  it("takes nothing but the defaults", () => {
    expect(SolutionInstantiate.parse({})).toMatchObject({ want: "", answers: {}, timezone: null });
  });

  it("takes the boss's sentence and an answer with its detail", () => {
    const parsed = SolutionInstantiate.parse({ want: " Grow a woodworking channel. ", answers: { "has-a-channel": { value: "yes", detail: "@woodshop" } } });
    expect(parsed).toMatchObject({ want: "Grow a woodworking channel.", answers: { "has-a-channel": { value: "yes", detail: "@woodshop" } } });
  });
});
