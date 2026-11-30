import { describe, expect, it } from "vitest";
import { SOLUTIONS } from "../../src/solutions";
import { RUN_A_YOUTUBE_CHANNEL } from "../../src/solutions/run-a-youtube-channel";
import { START_FROM_NOTHING } from "../../src/solutions/start-from-nothing";
import { askIsShown, Solution, SolutionAsk, SolutionInstantiate } from "../../src/api/solutions";

const LEAD_DOES = "The lead reads it first.";

describe("a question on the Start form", () => {
  it("is a link, several links, a pick or one short line", () => {
    for (const kind of ["link", "links", "text"]) expect(SolutionAsk.safeParse({ key: "site", title: "Your site", field: { kind }, leadDoes: LEAD_DOES }).success, kind).toBe(true);
    expect(SolutionAsk.safeParse({ key: "pick", title: "Which?", field: { kind: "choice", options: [{ key: "one", label: "One" }, { key: "two", label: "Two" }] }, leadDoes: LEAD_DOES }).success).toBe(true);
    expect(SolutionAsk.safeParse({ key: "pick", title: "Which?", field: { kind: "choice", options: [{ key: "one", label: "One" }] }, leadDoes: LEAD_DOES }).success).toBe(false);
    expect(SolutionAsk.safeParse({ key: "has-one", title: "Do you have one?", field: { kind: "yes-no" }, leadDoes: LEAD_DOES }).success).toBe(false);
  });

  it("says what the lead does with the answer", () => {
    expect(SolutionAsk.safeParse({ key: "site", title: "Your site", field: { kind: "link" } }).success).toBe(false);
    expect(SolutionAsk.safeParse({ key: "site", title: "Your site", field: { kind: "link" }, leadDoes: "" }).success).toBe(false);
  });

  it("is shown while the question it names is empty, or holds one option", () => {
    const whenEmpty = SolutionAsk.parse({ key: "topic", title: "The topic", field: { kind: "text" }, leadDoes: LEAD_DOES, shownWhen: { ask: "site", answer: null } });
    expect(askIsShown(whenEmpty, {})).toBe(true);
    expect(askIsShown(whenEmpty, { site: "  " })).toBe(true);
    expect(askIsShown(whenEmpty, { site: "example.com" })).toBe(false);
    const whenPicked = SolutionAsk.parse({ key: "other", title: "What is it?", field: { kind: "text" }, leadDoes: LEAD_DOES, shownWhen: { ask: "pick", answer: "something-else" } });
    expect(askIsShown(whenPicked, {})).toBe(false);
    expect(askIsShown(whenPicked, { pick: "one" })).toBe(false);
    expect(askIsShown(whenPicked, { pick: "something-else" })).toBe(true);
    expect(askIsShown(SolutionAsk.parse({ key: "site", title: "Your site", field: { kind: "link" }, leadDoes: LEAD_DOES }), {})).toBe(true);
  });

  it("is shown by an earlier question of its entry, and by an option that question has", () => {
    const withAsks = (asks: unknown[]) => Solution.safeParse({ ...RUN_A_YOUTUBE_CHANNEL, startingWork: { ...RUN_A_YOUTUBE_CHANNEL.startingWork, asks } }).success;
    const site = { key: "site", title: "Your site", field: { kind: "link" }, leadDoes: LEAD_DOES };
    const pick = { key: "pick", title: "Which?", field: { kind: "choice", options: [{ key: "one", label: "One" }, { key: "two", label: "Two" }] }, leadDoes: LEAD_DOES };
    const topic = (shownWhen: unknown) => ({ key: "topic", title: "The topic", field: { kind: "text" }, leadDoes: LEAD_DOES, shownWhen });
    expect(withAsks([site, topic({ ask: "site", answer: null })])).toBe(true);
    expect(withAsks([topic({ ask: "site", answer: null }), site])).toBe(false);
    expect(withAsks([site, topic({ ask: "no-such-ask", answer: null })])).toBe(false);
    expect(withAsks([pick, topic({ ask: "pick", answer: "two" })])).toBe(true);
    expect(withAsks([pick, topic({ ask: "pick", answer: "three" })])).toBe(false);
    expect(withAsks([site, topic({ ask: "site", answer: "one" })])).toBe(false);
  });
});

describe("the start questions of the entries", () => {
  it("each say what the lead does with the answer", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      for (const ask of solution.startingWork.asks) expect(ask.leadDoes.trim(), `${solution.key} ${ask.key}`).not.toBe("");
    }
  });

  it("are a link, several links, a pick or one short line shown by another question", () => {
    for (const solution of Object.values(SOLUTIONS)) {
      for (const ask of solution.startingWork.asks) {
        if (ask.field.kind === "text") expect(ask.shownWhen, `${solution.key} ${ask.key}`).not.toBeNull();
      }
    }
  });

  it("ask what the team should do only on Build your own", () => {
    expect(Object.values(SOLUTIONS).filter((solution) => solution.startingWork.asksWhatToDo).map((solution) => solution.key)).toEqual([START_FROM_NOTHING.key]);
    expect(START_FROM_NOTHING.startingWork.asks).toEqual([]);
  });

  it("ask the video channel entry for the channel or a topic, one pick and the channels the boss likes", () => {
    const asks = RUN_A_YOUTUBE_CHANNEL.startingWork.asks;
    expect(asks.map((ask) => [ask.key, ask.field.kind, ask.shownWhen])).toEqual([
      ["your-channel", "link", null],
      ["the-topic", "text", { ask: "your-channel", answer: null }],
      ["what-you-want-from-it", "choice", null],
      ["something-else", "text", { ask: "what-you-want-from-it", answer: "something-else" }],
      ["channels-you-like", "links", null],
    ]);
  });

  it("ask each entry exactly the questions the owner listed", () => {
    expect(Object.fromEntries(Object.values(SOLUTIONS).map((solution) => [solution.identity.name, solution.startingWork.asks.map((ask) => ask.title)]))).toEqual({
      "Run a YouTube channel": ["Your channel, if you have one", "What will the channel be about?", "What do you want from it?", "What is it?", "Channels you'd like yours to be like"],
      "Grow organic web traffic": ["Your site"],
      "Get cited by AI assistants": ["Your site"],
      "Automate content marketing": ["Your site"],
      "Turn visitors into customers": ["Your site"],
      "Book sales meetings": ["Your site"],
      "Automate competitive intelligence": ["Your site", "Competitors' sites"],
      "Share what you publish on social": ["Where you post today"],
      "Publish a newsletter": ["Where we can read it, if it's published", "What will it be about?"],
      "Answer support tickets": ["Your help docs"],
      "Keep documentation current": ["Your docs"],
      "Screen investment opportunities": ["Your fund's site"],
      "Run your social accounts": ["Your accounts, if you have any", "What will you post about?", "What do you want from them?", "What is it?"],
      "Turn orders into cash": [],
      "Pay vendor bills": [],
      "Hire better employees": [],
      "Onboard new employees": [],
      "Build your own": [],
    });
  });
});

describe("the start input", () => {
  it("takes nothing but the defaults", () => {
    expect(SolutionInstantiate.parse({})).toMatchObject({ want: "", answers: {}, timezone: null });
  });

  it("takes the boss's words and each answer as a string", () => {
    const parsed = SolutionInstantiate.parse({ want: " Sort the mail each morning. ", answers: { "your-channel": " @woodshop " } });
    expect(parsed).toMatchObject({ want: "Sort the mail each morning.", answers: { "your-channel": "@woodshop" } });
    expect(SolutionInstantiate.safeParse({ answers: { "your-channel": "" } }).success).toBe(false);
    expect(SolutionInstantiate.safeParse({ answers: { "your-channel": { value: "yes" } } }).success).toBe(false);
  });
});
