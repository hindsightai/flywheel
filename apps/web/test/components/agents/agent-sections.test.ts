import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_SECTIONS, isAgentSection } from "@/components/agents/agent-sections";
import { harnessLine } from "@/components/agents/agent-rows";
import { agent } from "@test/fixtures";

describe("agent sections", () => {
  it("accepts every section and refuses anything else", () => {
    for (const section of AGENT_SECTIONS) expect(isAgentSection(section)).toBe(true);
    expect(isAgentSection("settings")).toBe(false);
    expect(isAgentSection("")).toBe(false);
  });

  // The server route reads this list. A constant exported from a "use client" module reaches a server component as
  // a client reference, not an array, and `/agents/<id>/<section>` threw for every section when it lived there.
  it("lives in a plain module the server route can read", () => {
    const source = readFileSync(join(__dirname, "..", "..", "..", "src", "components", "agents", "agent-sections.ts"), "utf8");
    expect(/^\s*["']use client["']/.test(source)).toBe(false);
  });
});

/**
 * Plan 5: say the model, not the harness. With no model chosen the line read "Claude" or "Codex" alone, which
 * the Boss reads as the model: the agents page named a harness where he was looking for a model, and two agents
 * on different models looked identical.
 */
describe("harnessLine", () => {
  const labels = new Map([["claude_local", "Claude"]]);
  const on = (config: Record<string, unknown>) => agent({ harness: { kind: "claude_local", config } as never });

  it("names the model first, then what runs it", () => {
    expect(harnessLine(on({ model: "claude-opus-5" }), labels, "the default")).toBe("claude-opus-5 · Claude");
  });

  it("says the default is in use rather than naming the harness as if it were a model", () => {
    expect(harnessLine(on({}), labels, "the CLI's default model")).toBe("the CLI's default model · Claude");
    expect(harnessLine(on({ model: "" }), labels, "the CLI's default model")).toBe("the CLI's default model · Claude");
  });

  it("falls back to the harness kind when the registry has no label for it, and says nothing for an agent with no harness", () => {
    expect(harnessLine(on({ model: "gpt-5-codex" }), new Map(), "the default")).toBe("gpt-5-codex · claude_local");
    expect(harnessLine(agent({ harness: null }), labels, "the default")).toBeNull();
  });
});
