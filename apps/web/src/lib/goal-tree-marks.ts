import type { GoalTreeNode, KeyResultSummary } from "@hindsight-os/shared";

/** Every number on the tree. They hang off the leaves, so the walk is the only way to count them. */
export function allKeyResults(roots: readonly GoalTreeNode[]): KeyResultSummary[] {
  return roots.flatMap((node) => [...node.keyResults, ...allKeyResults(node.children)]);
}

/**
 * Whether the board is still waiting for its team.
 *
 * A two-minute-old company showed nine "Not measured" chips and nine "No owner" chips, eighteen warnings on a
 * board where both states were the expected ones: nobody owns a number until the Boss approves a team, and
 * nothing is measured until somebody owns it. A warning that is true of every row says nothing about any row.
 *
 * No clock is involved. The question is not how old the board is, it is whether a team exists yet, and the
 * owners answer that. Once one number has an owner, "No owner" on the others is a real warning again.
 */
export function nobodyOwnsAnything(roots: readonly GoalTreeNode[]): boolean {
  const rows = allKeyResults(roots);
  return rows.length > 0 && rows.every((kr) => kr.owner === null);
}

/**
 * Which marks a row has earned.
 *
 * "Not measured" on a row nobody owns repeats what "No owner" already says, and the Boss reads it as "somebody
 * should go and count this". Nobody was ever going to. It is shown once the row has an owner, where it does mean
 * that: the person whose job this is has not taken a reading.
 */
export function keyResultMarks(kr: KeyResultSummary, teamHired: boolean): { noOwner: boolean; neverMeasured: boolean } {
  return { noOwner: teamHired && kr.owner === null, neverMeasured: kr.owner !== null && kr.lastMeasuredAt === null };
}
