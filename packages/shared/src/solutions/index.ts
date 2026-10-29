import type { Solution, SolutionSummary } from "../api/solutions";
import { ORDER_TO_CASH } from "./order-to-cash";
import { RUN_A_YOUTUBE_CHANNEL } from "./run-a-youtube-channel";

export { ORDER_TO_CASH, RUN_A_YOUTUBE_CHANNEL };

/**
 * The catalog: every solution a person can pick, by key.
 *
 * A typed constant and not a table. Authoring and storage are later work, and instantiation reads this.
 *
 * Two entries, and they behave differently. One makes a video somebody watches before it goes out. The other
 * chases one invoice until the money arrives. One company can run both, side by side in one rail.
 */
export const SOLUTIONS: Record<string, Solution> = { [RUN_A_YOUTUBE_CHANNEL.key]: RUN_A_YOUTUBE_CHANNEL, [ORDER_TO_CASH.key]: ORDER_TO_CASH };

/** The solution with that key, or null. The route answers 404 rather than guessing. */
export function findSolution(key: string): Solution | null {
  return SOLUTIONS[key] ?? null;
}

/** What the catalog screen reads: enough per entry to choose one. */
export function solutionSummary(solution: Solution): SolutionSummary {
  return {
    key: solution.key,
    name: solution.identity.name,
    oneLine: solution.identity.oneLine,
    behavesLike: solution.behavesLike,
    roleCount: solution.roles.reduce((total, role) => total + role.count, 0),
    routineCount: solution.routines.length,
  };
}

export function solutionSummaries(): SolutionSummary[] {
  return Object.values(SOLUTIONS).map(solutionSummary);
}
