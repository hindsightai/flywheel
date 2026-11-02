/** One line of a body, marked as added, removed or the same as in the earlier body. */
export interface DiffLine {
  text: string;
  change: "added" | "removed" | "same";
}

/**
 * The lines a revision adds or removes, marked in place. The removed lines come first, then the new body.
 *
 * A whole-document diff library would be a dependency for one view. The plan request and the plan history read this.
 */
export function diffLines(body: string, previous: string): DiffLine[] {
  const before = previous.split("\n");
  const after = body.split("\n");
  const kept = new Set(before.filter((line) => after.includes(line)));
  return [
    ...before.filter((line) => !kept.has(line)).map((text) => ({ text, change: "removed" as const })),
    ...after.map((text) => ({ text, change: kept.has(text) ? ("same" as const) : ("added" as const) })),
  ];
}
