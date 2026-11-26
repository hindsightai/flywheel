import { buildRunPrompt, missionBody } from "../../../src/runtime/prompt";
import { base } from "./base";

describe("the working rules a run is given", () => {
  it("replaces a charter's frozen copy of the rules with the ones that read today", () => {
    const stale = "# Trail Cartography\n\nYou make the maps.\n\n## How you work\n\n- Something we no longer say.";
    const prompt = buildRunPrompt({ ...base, agent: { ...base.agent, charter: stale } }).systemPrompt;
    expect(prompt).toContain("You make the maps.");
    expect(prompt).toContain("do not stop the company to wait for it");
    expect(prompt).not.toContain("Something we no longer say");
  });

  it("gives the rules to a charter that never had them, and keeps the person's own words", () => {
    const own = "# Route Research\n\nRead only sources the person named.";
    const prompt = buildRunPrompt({ ...base, agent: { ...base.agent, charter: own } }).systemPrompt;
    expect(prompt).toContain("Read only sources the person named.");
    expect(prompt).toContain("## How you work");
    // One copy, not two.
    expect(prompt.split("## How you work")).toHaveLength(2);
  });
});

/** The mission's safety, as `missionBody` gives it to the plan, the organization's mission and the charter. */
describe("the safe body of an instruction text", () => {
  const body = ["# Mission", "", "## Our strategy now", "", "Post daily."].join("\n");

  it("cuts a body over 20,000 characters, and says so", () => {
    const long = ["# Mission", "", "## Our strategy now", "", ...Array.from({ length: 500 }, (_, i) => `Line ${i} of a strategy that has grown far too long.`)].join("\n");
    const out = missionBody(long);
    expect(out.length).toBeLessThanOrEqual(20_000 + 100);
    expect(out.endsWith("(The rest of the mission is cut. Shorten it.)")).toBe(true);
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
});
