import { SOLUTIONS, Solution, findSolution } from "@hindsight-os/shared";

/** The job that holds the start of an entry in a test. */
export const HOLDING_JOB = { key: "confirm-the-site", title: "Confirm the site", instruction: "Open the site and confirm that it is the right one.", confirmLabel: "I confirmed it", blocks: true };

/**
 * The entry with a job that holds its start.
 *
 * No catalog entry holds its start: the lead starts at once. A job that blocks still can, so a copy of this kind
 * tests that path. It keeps its key, because its skills are found by the key.
 */
export const holdTheStart = (entry: Solution | string) => {
  const base = typeof entry === "string" ? findSolution(entry)! : entry;
  return Solution.parse({ ...base, startingWork: { ...base.startingWork, jobs: [...base.startingWork.jobs, HOLDING_JOB] } });
};

/** Runs the test body with the entry of the same key swapped for this version of it, and puts it back. */
export async function withEntry<T>(entry: Solution, body: () => Promise<T>): Promise<T> {
  const original = SOLUTIONS[entry.key]!;
  SOLUTIONS[entry.key] = entry;
  try {
    return await body();
  } finally {
    SOLUTIONS[entry.key] = original;
  }
}
