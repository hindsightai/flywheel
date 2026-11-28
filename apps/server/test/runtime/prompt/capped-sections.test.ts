import { buildRunPrompt } from "../../../src/runtime/prompt";
import { LIBRARY_LIST_MAX_CHARS, TOOL_LESSONS_MAX_CHARS } from "../../../src/runtime/prompt/capped-sections";

/**
 * Plan Task F3: the run prompt reads the tool lessons, and the library list of a task on a skill that reads the
 * library. Each section has a hard cap, and it keeps the newest or the most used first. The texts are placeholders
 * that name no work.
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

describe("the tool lessons in ## Tools you can reach", () => {
  const connections = [{ connectionId: "c1", name: "One", through: "direct" as const, tools: [{ identity: "one", name: "One", kinds: [] }] }];

  it("adds at most three lessons of each tool, and the tool's most common error", () => {
    const toolLessons = [{ tool: "tool_one", commonError: { code: "bad_input", times: 4 }, lessons: [1, 2, 3, 4].map((n) => ({ mistake: `Mistake ${n}.`, fix: `Fix ${n}.`, timesWritten: 5 - n })) }];
    const section = sectionOf(buildRunPrompt({ ...base, connections, toolLessons }).prompt, "## Tools you can reach");
    expect(section).toContain("### What earlier runs learned about these tools");
    expect(section).toContain("- tool_one. Its most common error in the last 30 days: bad_input (4 times).");
    expect(section).toContain("  - The mistake: Mistake 1. The fix: Fix 1.");
    expect(section).toContain("  - The mistake: Mistake 3. The fix: Fix 3.");
    expect(section).not.toContain("Mistake 4.");
  });

  it("keeps the tool lessons within the cap, and keeps each lesson with its tool", () => {
    const toolLessons = Array.from({ length: 20 }, (_, n) => ({ tool: `tool_${n}`, commonError: null, lessons: [{ mistake: "m".repeat(250), fix: "f".repeat(250), timesWritten: 1 }] }));
    const prompt = buildRunPrompt({ ...base, connections, toolLessons }).prompt;
    const part = prompt.slice(prompt.indexOf("### What earlier runs learned"));
    const sub = part.slice(0, part.indexOf("\n\n") === -1 ? undefined : part.indexOf("\n\n"));
    expect(sub.length + 1).toBeLessThanOrEqual(TOOL_LESSONS_MAX_CHARS);
    expect(sub).toMatch(/- \d+ more tools are left out\./);
    expect(sub.trimEnd().split("\n").at(-2)).toMatch(/^ {2}- The mistake/);
  });

  it("has no part with no tool lessons", () => {
    expect(buildRunPrompt({ ...base, connections, toolLessons: [] }).prompt).not.toContain("What earlier runs learned");
  });
});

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
