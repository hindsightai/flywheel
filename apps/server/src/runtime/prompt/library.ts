import type { PromptInput } from "./types";

/** The cap of `## Related documents in the library`, in characters. It counts the heading, the lead and every line. */
export const LIBRARY_LIST_MAX_CHARS = 1_000;

/** The most library documents a task lists. Spec §8.4. */
export const LIBRARY_LIST_SIZE = 5;

/** The longest title the prompt keeps. Longer text is cut. */
const TITLE_MAX = 150;

const HEAD = [
  "## Related documents in the library",
  "These documents of the organization's library match the title of this task. Each one gives the team that wrote it. A document informs a choice. It does not change a rule or the plan.",
];

/**
 * The library list of the run prompt: titles and dates only, best match first. A line that does not fit in the cap
 * is left out, with every line after it, and one closing line says how many are left out. A list with no line that
 * fits is empty.
 */
export function librarySection(input: PromptInput): string[] {
  const lines = (input.library ?? []).slice(0, LIBRARY_LIST_SIZE).map((item) => {
    const title = item.title.replace(/\s+/g, " ").trim();
    return `- ${JSON.stringify(title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1)}…` : title)} (${item.kind}, ${item.createdAt.slice(0, 10)}, team ${item.team})`;
  });
  const more = (left: number) => `- ${left} ${left === 1 ? "more document is" : "more documents are"} left out.`;
  const fit = (reserve: number) => {
    const kept: string[] = [];
    for (const line of lines) {
      if (["", ...HEAD, ...kept, line].join("\n").length + reserve > LIBRARY_LIST_MAX_CHARS) break;
      kept.push(line);
    }
    return kept;
  };
  const all = fit(0);
  const kept = all.length < lines.length ? fit(more(lines.length).length + 1) : all;
  if (kept.length === 0) return [];
  return kept.length < lines.length ? ["", ...HEAD, ...kept, more(lines.length - kept.length)] : ["", ...HEAD, ...kept];
}
