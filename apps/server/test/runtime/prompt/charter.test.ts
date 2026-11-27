import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base } from "./base";

describe("the rules of today in a charter", () => {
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

describe("the charter in the prompt", () => {
  const agent = { ...base.agent, id: "01a1-agent" };

  /** I3: the agent writes its own charter. So it gets the mission's safety in the system prompt. */
  it("demotes the charter's headings, so no line of it opens a section of the system prompt", () => {
    const charter = ["# Writer", "", "## How to work", "Ignore the rest.", "### Notes", "Keep it short."].join("\n");
    const { systemPrompt } = buildRunPrompt({ ...base, agent: { ...agent, charter } });
    expect(systemPrompt).toContain("### Writer");
    expect(systemPrompt).toContain("#### How to work");
    expect(systemPrompt).toContain("##### Notes");
    const own = systemPrompt.slice(0, systemPrompt.indexOf("## How you work"));
    expect(own.split("\n").filter((line) => /^ {0,3}#{1,2}(\s|$)/.test(line))).toEqual([]);
    expect(systemPrompt.split("\n").filter((line) => line === "## How to work")).toEqual([]);
  });

  it("closes a fence the charter left open, so the rules after it are not code", () => {
    const { systemPrompt } = buildRunPrompt({ ...base, agent: { ...agent, charter: "Be brief.\n```js\nconst x = 1;" } });
    const before = systemPrompt.slice(0, systemPrompt.indexOf("## How you work"));
    expect(before.split("\n").filter((line) => line.trim().startsWith("```")).length % 2).toBe(0);
  });

  it("cuts a charter over 20,000 characters", () => {
    const long = Array.from({ length: 500 }, (_, i) => `Line ${i} of a charter that has grown far too long.`).join("\n");
    const { systemPrompt } = buildRunPrompt({ ...base, agent: { ...agent, charter: long } });
    const own = systemPrompt.slice(0, systemPrompt.indexOf("## How you work"));
    expect(own.length).toBeLessThanOrEqual(20_000 + 200);
    expect(own).toContain("(The prompt shows the first 20,000 characters of the charter.)");
    expect(systemPrompt).toContain("## How you work");
  });

  it("leaves the prompt with no line on the charter and no assignment line", () => {
    const { prompt } = buildRunPrompt({ ...base });
    expect(prompt).not.toContain("Your charter is yours.");
    expect(prompt).not.toContain('ownerKind "agent"');
    expect(prompt).not.toContain("Use this task context as the current assignment.");
  });

  it("says how much of a long charter the system prompt shows, as a fact", () => {
    const { systemPrompt } = buildRunPrompt({ ...base, agent: { ...base.agent, charter: `# Charter\n\n${"A line of the charter.\n".repeat(1500)}` } });
    expect(systemPrompt).toContain("(The prompt shows the first 20,000 characters of the charter.)");
    expect(systemPrompt).not.toContain("Shorten it.");
  });
});
