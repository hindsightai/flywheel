import { buildRunPrompt } from "../../../src/runtime/prompt";
import { LIBRARY_LIST_MAX_CHARS } from "../../../src/runtime/prompt/capped-sections";

/**
 * The run prompt reads the library list of a task on a skill that reads the library. The section has a hard cap, and
 * it keeps the best matches first. The texts are placeholders.
 */
const base = {
  agent: { name: "Wren", slug: "wren", title: "Writer", charter: "Be brief." },
  company: { name: "Acme" },
  task: { identifier: "ACME-7", title: "A task", description: "Do it.", status: "in_progress" as const, priority: 2, parent: null, children: [] },
  wakeReason: "assigned" as const,
  wakeComments: [],
  thread: [],
  answers: [],
  documents: [],
  skills: [{ slug: "doing-a", description: "The skill.", body: "# Body" }],
  publicUrl: null,
  tools: "mcp" as const,
};

/** The text from a heading to the next heading of the same level. */
function sectionOf(prompt: string, heading: string): string {
  const start = prompt.indexOf(heading);
  if (start < 0) return "";
  const next = prompt.indexOf("\n## ", start + heading.length);
  return prompt.slice(start, next === -1 ? undefined : next);
}

describe("## Related documents in the library", () => {
  it("lists the titles, the dates and the teams, with no text", () => {
    const library = [{ title: "Report one", kind: "research", createdAt: "2026-11-01T10:00:00.000Z", team: "team-one" }];
    const section = sectionOf(buildRunPrompt({ ...base, library }).prompt, "## Related documents in the library");
    expect(section).toContain('- "Report one" (research, 2026-11-01, team team-one)');
    expect(section).not.toContain("search_library");
  });

  it("lists at most five, within the cap", () => {
    const library = Array.from({ length: 9 }, (_, n) => ({ title: `Report ${n} ${"z".repeat(300)}`, kind: "lookback", createdAt: "2026-11-01T10:00:00.000Z", team: "team-one" }));
    // The tools section follows the library, so the section under test ends at a heading.
    const section = sectionOf(buildRunPrompt({ ...base, library, connections: [] }).prompt, "## Related documents in the library");
    expect(section.length).toBeLessThanOrEqual(LIBRARY_LIST_MAX_CHARS);
    expect(section).not.toContain("Report 5 ");
  });
});
