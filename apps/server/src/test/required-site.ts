import { SOLUTIONS, Solution, findSolution } from "@hindsight-os/shared";

/**
 * The entry with its site field required.
 *
 * No catalog entry requires the site: the lead finds it. A start from the API can still leave a required field
 * empty, so a copy of this kind tests that path. It keeps its key, because its skills are found by the key.
 */
export const requireSite = (entry: Solution | string) => {
  const base = typeof entry === "string" ? findSolution(entry)! : entry;
  return Solution.parse({ ...base, startingWork: { ...base.startingWork, asks: base.startingWork.asks.map((ask) => (ask.key === "which-site" ? { ...ask, required: true, default: "", leadDecides: false } : ask)) } });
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
