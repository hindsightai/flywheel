import type { SolutionCategory } from "@hindsight-os/shared";

/** The endings a person types that the catalog's words do not carry: competitive, competitors, battlecards. */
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

/** True when every word the person typed is the start of some word in the entry. */
export function matches(needle: string, item: { name: string; oneLine: string; category: SolutionCategory }): boolean {
  const typed = words(needle);
  if (typed.length === 0) return true;
  const haystack = [...words(item.name), ...words(item.oneLine), stem(item.category)];
  return typed.every((w) => haystack.some((h) => h.startsWith(w)));
}
