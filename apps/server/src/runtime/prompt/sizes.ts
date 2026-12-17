import { fenceAfter } from "./safe-text";

/**
 * The characters of each section of a prompt, by its heading. A section starts at a line of `## ` and ends before the
 * next one. A line inside a code fence starts no section. Each line counts its line end.
 *
 * The lines before the first section are the title lines. They are in no entry. So the entries and the title lines
 * add up to the characters of the prompt.
 */
export function sectionSizes(prompt: string): Record<string, number> {
  const sizes: Record<string, number> = {};
  const lines = prompt.split("\n");
  let fence: string | null = null;
  let heading: string | null = null;
  for (const [index, line] of lines.entries()) {
    if (fence === null && line.startsWith("## ")) heading = line.slice(3);
    fence = fenceAfter(fence, line);
    if (heading !== null) sizes[heading] = (sizes[heading] ?? 0) + line.length + (index < lines.length - 1 ? 1 : 0);
  }
  return sizes;
}
