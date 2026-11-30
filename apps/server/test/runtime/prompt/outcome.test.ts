import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";

/** PRD 4.7 and AC 18: the north star and the goals. The lead sees every value. Another agent sees the north star and the goal of its task. */
describe("the north star and the goals in the prompt", () => {
  const plan = { body: "# Plan\n\n## The team\n\nTwo agents.", businessFunctionId: "01a1-fn", functionName: "Site", byLead: true, acceptedAt: "2026-11-20" };
  const goal = {
    id: "goal-1",
    measureKey: "readers",
    startValue: 100,
    target: 200,
    endOn: "2026-12-31",
    approach: "Two long pages each week.",
    hypothesis: "Long pages keep readers",
    pace: { goalId: "goal-1", day: "2026-11-17", current: 120, expectedNow: 130, neededRate: { kind: "linear" as const, rate: 1.82 }, actualRate: { kind: "linear" as const, rate: 0.5 }, projected: 142, status: "behind" as const },
    warnings: ["ends-before-results" as const],
  };
  const outcome = {
    byLead: true,
    northStar: {
      statement: "More people read the site each day.",
      body: "## Who it is for\nPeople who compare tools before they buy.\n\nNo page that reads like an advert.",
      measures: [
        { key: "readers", name: "Readers", definition: "count, read from An agent of the team", current: 120, trend: 0.5 },
        { key: "replies", name: null, definition: null, current: null, trend: null },
      ],
      doneValue: 1000,
      projectedDoneOn: "2031-09-01",
    },
    goals: [goal],
    planAheadDays: 14,
    schedule: [
      { day: "2026-11-19", title: "Write a long page", assignee: "Writer", goalId: "goal-1" },
      { day: "2026-11-26", title: "Write a second long page", assignee: "Writer", goalId: null },
    ],
    resultChecks: [{ day: "2026-11-20", title: "Read the result of Page one", assignee: "Editor" }],
    hypotheses: [{ title: "Long pages keep readers", status: "testing" as const }],
    maxChars: 6000,
  };
  const heading = "## The north star and the goals";

  it("a run of the lead has the section after the Plan, with every value of PRD 4.7", () => {
    const { prompt } = buildRunPrompt({ ...base, plan, outcome });
    expect(prompt.indexOf("## Plan\n")).toBeLessThan(prompt.indexOf(heading));
    expect(prompt.indexOf(heading)).toBeLessThan(prompt.indexOf("## Thread"));
    const section = sectionNamed(prompt, heading);
    for (const needle of [
      '"More people read the site each day."',
      "#### Who it is for\nPeople who compare tools before they buy.\n\nNo page that reads like an advert.",
      "- Measure: readers (Readers: count, read from An agent of the team). Current: 120. Trend: 0.5 a day.",
      "- Measure: replies. Current: no settled reading yet. Trend: not known.",
      "Done value: 1000",
      "projected done on 2031-09-01",
      "Goal goal-1",
      "readers from 100 to 200 by 2026-12-31",
      "Current: 120",
      "Needed rate: 1.82 a day",
      "Actual rate: 0.5 a day",
      "Projected: 142",
      "Status: behind",
      '"Two long pages each week."',
      'Hypothesis: "Long pages keep readers"',
      "Warning: This goal ends before the results of its work can be read.",
      "the next 14 days",
      '2026-11-19: "Write a long page" (Writer), for goal goal-1',
      '2026-11-26: "Write a second long page" (Writer)',
      '2026-11-20: "Read the result of Page one" (Editor)',
      '"Long pages keep readers" (testing)',
    ]) expect(section, needle).toContain(needle);
  });

  it("says so when there is no done value, no goal, no schedule and no hypothesis", () => {
    const bare = { ...outcome, northStar: { ...outcome.northStar, body: null, measures: [{ ...outcome.northStar.measures[0]!, current: null, trend: null }], doneValue: null, projectedDoneOn: null }, goals: [], schedule: [], resultChecks: [], hypotheses: [] };
    const section = sectionNamed(buildRunPrompt({ ...base, plan, outcome: bare }).prompt, heading);
    expect(section).toContain("No done value is set.");
    expect(section).toContain('North star: "More people read the site each day."\n- Measure: readers');
    expect(section).toContain("Current: no settled reading yet");
    expect(section).toContain("No active goal.");
    expect(section).toContain("No work is on the schedule");
    expect(section).toContain("No open hypothesis.");
  });

  it("a run of another agent has the north star with the value of each measure, the body, and the goal its task serves", () => {
    const { prompt } = buildRunPrompt({ ...base, outcome: { ...outcome, byLead: false } });
    const section = sectionNamed(prompt, heading);
    expect(section).toContain("North star: More people read the site each day. (readers: 120; replies: no settled reading yet, done at 1000).\n\n#### Who it is for\nPeople who compare tools before they buy.");
    expect(section).toContain("Your task serves goal goal-1: readers from 100 to 200 by 2026-12-31.");
    expect(section).not.toContain("Trend:");
    expect(section).not.toContain("Write a long page");
    const none = sectionNamed(buildRunPrompt({ ...base, outcome: { ...outcome, byLead: false, goals: [] } }).prompt, heading);
    expect(none).not.toContain("Your task serves");
  });

  it("a function with no north star has no section", () => {
    expect(buildRunPrompt({ ...base, plan, outcome: null }).prompt).not.toContain(heading);
  });

  it("shows on a run with no task", () => {
    const { prompt } = buildRunPrompt({ ...base, task: null, wakeReason: "timer", plan, outcome });
    expect(sectionNamed(prompt, heading)).toContain("Goal goal-1");
  });

  it("stays within maxChars, and says how many items of a list it cut", () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ day: "2026-11-19", title: `Write long page number ${i}`, assignee: "Writer", goalId: "goal-1" }));
    const checks = Array.from({ length: 50 }, (_, i) => ({ day: null, title: `Read the result of page ${i}`, assignee: "Editor" }));
    const big = { ...outcome, schedule: many, resultChecks: checks, maxChars: 2000 };
    const section = sectionNamed(buildRunPrompt({ ...base, plan, outcome: big }).prompt, heading);
    expect(section.length).toBeLessThanOrEqual(2000 + 200);
    expect(section).toMatch(/- \d+ more items are not shown\./);
    const cut = Number(/- (\d+) more items are not shown\./.exec(section)![1]);
    expect(cut).toBe(200 - (section.match(/"Write long page number/g) ?? []).length);
    expect(section).toContain("- 50 more items are not shown.");
    const small = sectionNamed(buildRunPrompt({ ...base, plan, outcome: { ...outcome, maxChars: 6000 } }).prompt, heading);
    expect(small).not.toContain("more items are not shown");
  });
});
