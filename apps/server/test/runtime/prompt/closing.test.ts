import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base } from "./base";

describe("the writing rule", () => {
  it("is in the system prompt of every run, after the charter", () => {
    const { systemPrompt } = buildRunPrompt(base);
    expect(systemPrompt).toContain("Simplified Technical English");
    expect(systemPrompt).toContain("eighty percent");
    expect(systemPrompt.indexOf("Be brief.")).toBeLessThan(systemPrompt.indexOf("Simplified Technical English"));
  });

  it("is there for an agent with no charter at all", () => {
    const { systemPrompt } = buildRunPrompt({ ...base, agent: { ...base.agent, charter: "" } });
    expect(systemPrompt).toContain("Simplified Technical English");
  });

  it("puts the writing rule in the task prompt as well, because a resumed session gets no system prompt", () => {
    const { prompt } = buildRunPrompt(base);
    expect(prompt).toContain("Simplified Technical English");
    expect(prompt.trimEnd().endsWith("Do not apologise unless you caused the problem.")).toBe(true);
  });
});
