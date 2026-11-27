import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";

describe("what this run can do", () => {
  const shell = { runsCommands: true, readsWeb: true, fetchesFiles: true };
  const section = (over: Partial<Parameters<typeof buildRunPrompt>[0]>) => {
    const { prompt } = buildRunPrompt({ ...base, ...over });
    // No heading follows the section, so it ends at its first empty line.
    return prompt.includes("## This run") ? sectionNamed(prompt, "## This run").split("\n\n")[0]!.split("\n") : [];
  };

  it("gives the shared directory of a run with a shell", () => {
    expect(section({ sharedDir: "/shared", abilities: shell })).toEqual(["## This run", "- Shared directory: /shared."]);
  });

  it("says that the run has no shell", () => {
    expect(section({ sharedDir: "/shared", abilities: { ...shell, runsCommands: false } })).toEqual(["## This run", "- No shell on this run."]);
  });

  it("says that the shell cannot reach the network", () => {
    expect(section({ sharedDir: "/shared", abilities: { ...shell, fetchesFiles: false } })).toEqual(["## This run", "- Shared directory: /shared.", "- The shell cannot reach the network on this run."]);
  });

  it("has no section when the run gives none of the 3 facts", () => {
    expect(section({})).toEqual([]);
  });

  it("has no section on a run with no tool server", () => {
    expect(section({ tools: "http", sharedDir: "/shared", abilities: shell })).toEqual([]);
  });

  it("leaves the prompt with no section How to work", () => {
    expect(buildRunPrompt({ ...base, sharedDir: "/shared", abilities: shell }).prompt).not.toContain("## How to work");
  });
});
