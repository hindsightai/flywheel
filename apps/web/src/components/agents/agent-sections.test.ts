import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_SECTIONS, isAgentSection } from "@/components/agents/agent-sections";

describe("agent sections", () => {
  it("accepts every section and refuses anything else", () => {
    for (const section of AGENT_SECTIONS) expect(isAgentSection(section)).toBe(true);
    expect(isAgentSection("settings")).toBe(false);
    expect(isAgentSection("")).toBe(false);
  });

  // The server route reads this list. A constant exported from a "use client" module reaches a server component as
  // a client reference, not an array, and `/agents/<id>/<section>` threw for every section when it lived there.
  it("lives in a plain module the server route can read", () => {
    const source = readFileSync(join(__dirname, "agent-sections.ts"), "utf8");
    expect(/^\s*["']use client["']/.test(source)).toBe(false);
  });
});
