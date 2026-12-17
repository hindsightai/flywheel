import { buildRunPrompt, safeBody } from "../../../src/runtime/prompt";
import { base } from "./base";

/** The safety that `safeBody` gives to the plan, the charter and a skill. */
describe("the safe body of an instruction text", () => {
  const body = ["# Plan", "", "## Our strategy now", "", "Post daily."].join("\n");
  const cut = { maxChars: 20_000, note: "(The prompt shows the first 20,000 characters.)" };

  it("cuts a body over 20,000 characters, and says so", () => {
    const long = ["# Plan", "", "## Our strategy now", "", ...Array.from({ length: 500 }, (_, i) => `Line ${i} of a strategy that has grown far too long.`)].join("\n");
    const out = safeBody(long, { cut });
    expect(out.length).toBeLessThanOrEqual(20_000 + 100);
    expect(out.endsWith(cut.note)).toBe(true);
    expect(safeBody(body, { cut })).not.toContain(cut.note);
    expect(safeBody(long)).not.toContain(cut.note);
  });

  it.each(["```", "~~~"])("closes a %s fence the body left open", (mark) => {
    const out = safeBody(["# Plan", "", `${mark}js`, "const x = 1;"].join("\n"));
    expect(out.split("\n").filter((line) => line.trim().startsWith(mark)).length % 2).toBe(0);
    expect(out.split("\n").at(-1)).toBe(mark);
  });

  it("leaves a closed fence alone, and does not demote a heading mark inside it", () => {
    const out = safeBody(["# Plan", "", "```", "# not a heading", "```", "", "## Our strategy now"].join("\n"));
    expect(out).toContain("```\n# not a heading\n```");
    expect(out.split("\n").filter((line) => line === "```")).toHaveLength(2);
  });

  it("fences with a backtick run longer than any inside the content", () => {
    const { prompt } = buildRunPrompt({ ...base, task: { ...base.task, description: "has ``` inside" } });
    expect(prompt).toContain("````\nhas ``` inside\n````");
  });
});
