import { buildRunPrompt, missionBody } from "../../../src/runtime/prompt";
import { base } from "./base";

/** The mission's safety, as `missionBody` gives it to the plan, the organization's mission and the charter. */
describe("the safe body of an instruction text", () => {
  const body = ["# Mission", "", "## Our strategy now", "", "Post daily."].join("\n");

  it("cuts a body over 20,000 characters, and says so", () => {
    const long = ["# Mission", "", "## Our strategy now", "", ...Array.from({ length: 500 }, (_, i) => `Line ${i} of a strategy that has grown far too long.`)].join("\n");
    const out = missionBody(long);
    expect(out.length).toBeLessThanOrEqual(20_000 + 100);
    expect(out.endsWith("(The prompt shows the first 20,000 characters of the mission.)")).toBe(true);
    expect(missionBody(body)).not.toContain("is cut");
  });

  it.each(["```", "~~~"])("closes a %s fence the body left open", (mark) => {
    const out = missionBody(["# Mission", "", `${mark}js`, "const x = 1;"].join("\n"));
    expect(out.split("\n").filter((line) => line.trim().startsWith(mark)).length % 2).toBe(0);
    expect(out.split("\n").at(-1)).toBe(mark);
  });

  it("leaves a closed fence alone, and does not demote a heading mark inside it", () => {
    const out = missionBody(["# Mission", "", "```", "# not a heading", "```", "", "## Our strategy now"].join("\n"));
    expect(out).toContain("```\n# not a heading\n```");
    expect(out.split("\n").filter((line) => line === "```")).toHaveLength(2);
  });

  it("fences with a backtick run longer than any inside the content", () => {
    const { prompt } = buildRunPrompt({ ...base, task: { ...base.task, description: "has ``` inside" } });
    expect(prompt).toContain("````\nhas ``` inside\n````");
  });
});
