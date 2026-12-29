import type { SolutionCategory } from "@hindsightai/shared";

/**
 * The endings a person types that the catalog's words do not carry: competitive, competitors, battlecards.
 *
 * The order is load-bearing. The loop returns on the first ending that fits, so `ers` sits before `er`, and
 * `ies` before `es` before `s`. Reordered, "competitors" would lose only its `s`.
 */
const ENDINGS = ["itive", "itors", "itor", "ings", "ing", "ers", "er", "ies", "es", "s", "ed"];

export function stem(word: string): string {
  const w = word.toLowerCase();
  for (const ending of ENDINGS) if (w.length > ending.length + 3 && w.endsWith(ending)) return w.slice(0, -ending.length);
  return w;
}

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(stem);

/**
 * True when every word the person typed is the start of some word in the entry, or that word is the start of it.
 *
 * The second way is for a plural whose stem is shorter than its singular: "opportunities" stems to "opportunit",
 * and "opportunity" starts with it. The floor of four letters keeps "a" and "the" from matching everything.
 */
export function matches(needle: string, item: { name: string; oneLine: string; category: SolutionCategory; measures?: readonly string[] }): boolean {
  const typed = words(needle);
  if (typed.length === 0) return true;
  const haystack = [...words(item.name), ...words(item.oneLine), ...words(item.measures?.[0] ?? ""), stem(item.category)];
  return typed.every((w) => haystack.some((h) => h.startsWith(w) || (h.length >= 4 && w.startsWith(h))));
}
