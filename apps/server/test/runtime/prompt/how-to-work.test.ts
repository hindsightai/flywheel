import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";

describe("How to work, in the prompt", () => {
  /**
   * `done` was the only closing word an agent was ever taught, so work that was called off went in under it.
   * A Chief told to stop a line of work answered "I cancelled TIDEWA-67 and TIDEWA-70" and marked both done.
   * The company's record then said it had found five replacement images it had never looked for.
   */
  it("teaches cancelled as the way to close work that stopped, apart from done", () => {
    const { prompt } = buildRunPrompt(base);
    expect(prompt).toContain("`update_task` with status cancelled when the work stops and will not be finished");
    expect(prompt).toContain("Never close that with done");
    // The two words are taught together, so neither is the only one an agent knows.
    expect(prompt).toContain("`update_task` with status done when it is finished");
  });

  it("tells an agent to hand over what it finished, and that notes are not that", () => {
    const { prompt } = buildRunPrompt(base);
    expect(prompt).toContain("`hand_over` when you finish something the person asked for");
    expect(prompt).toContain("Your working notes are not this");
  });

  it("gives a run on the HTTP harness no tool list, and its routes in the API section", () => {
    const { prompt } = buildRunPrompt({ ...base, tools: "http" });
    expect(sectionNamed(prompt, "## How to work")).not.toContain("/api/v1/");
    expect(sectionNamed(prompt, "## How to work")).not.toContain("hos_");
    expect(sectionNamed(prompt, "## The API of this run")).toContain("POST /api/v1/companies/");
  });
});

describe("a person's decision", () => {
  it("tells every agent never to write that a person approved something", () => {
    for (const tools of ["mcp", "http"] as const) {
      expect(buildRunPrompt({ ...base, tools }).prompt).toContain("Never write that a person approved, accepted or decided something");
    }
  });
});

describe("what the run can do", () => {
  it("says there is no shell, and what to do instead, when the harness has none", () => {
    const prompt = buildRunPrompt({ ...base, tools: "mcp" as const, abilities: { runsCommands: false, readsWeb: true, fetchesFiles: false } }).prompt;
    expect(prompt).toContain("You have no shell on this run");
    expect(prompt).toContain("reassign_task");
    expect(prompt).toContain("Do not block a task to ask for a shell");
  });

  it("says nothing about a shell to an agent that has one, or when nobody asked", () => {
    expect(buildRunPrompt({ ...base, tools: "mcp" as const, abilities: { runsCommands: true, readsWeb: true, fetchesFiles: true } }).prompt).not.toContain("no shell");
    expect(buildRunPrompt({ ...base, tools: "mcp" as const }).prompt).not.toContain("no shell");
  });

  /**
   * A shell with no network is the other half of the same wall, and it stopped the same company twice.
   * Verified against codex-cli 0.145.0: `workspace-write` answers "Could not resolve host" on every fetch.
   */
  it("tells a shell that cannot reach the network to ask for it rather than work around it", () => {
    const prompt = buildRunPrompt({ ...base, tools: "mcp" as const, abilities: { runsCommands: true, readsWeb: true, fetchesFiles: false } }).prompt;
    expect(prompt).toContain("cannot reach the network");
    expect(prompt).toContain("ask the person to turn on network access");
    // It still has a shell, so it must not be told it has none.
    expect(prompt).not.toContain("no shell on this run");
  });
});

/** An agent on HTTP has no tool list, so the API section gives the route of suggest_connection. The skill holds the method. */
describe("suggest_connection on HTTP", () => {
  it("gives the route as a row, with no method", () => {
    const prompt = buildRunPrompt({ ...base, tools: "http" as const }).prompt;
    expect(sectionNamed(prompt, "## The API of this run")).toContain("- A suggestion to connect a tool: POST /api/v1/agents/me/connection-suggestions");
    expect(prompt).not.toContain("It never blocks your work. Do not wait for it.");
  });
});

describe("the shared directory", () => {
  const abilities = { runsCommands: true, readsWeb: true, fetchesFiles: true };

  it("tells a run with a shell where to put what somebody else needs", () => {
    const prompt = buildRunPrompt({ ...base, tools: "mcp" as const, abilities, sharedDir: "/w/_shared" }).prompt;
    expect(prompt).toContain("/w/_shared");
    expect(prompt).toContain("Your own directory is scratch");
    expect(prompt).toContain("gone to everyone else");
  });

  it("says nothing to a run with no shell to reach it with, or when there is none", () => {
    const noShell = buildRunPrompt({ ...base, tools: "mcp" as const, abilities: { ...abilities, runsCommands: false }, sharedDir: "/w/_shared" }).prompt;
    expect(noShell).not.toContain("/w/_shared");
    expect(buildRunPrompt({ ...base, tools: "mcp" as const, abilities }).prompt).not.toContain("Your own directory is scratch");
  });

});
