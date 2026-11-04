/** The text of a sentence for a comparison: no case, and one space between words. */
const normal = (text: string): string => text.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The sentences in their places. An empty one, a repeat of an earlier one, or one in `skip` becomes null.
 * A screen uses it so that no row says the same sentence twice.
 */
export function withoutRepeats(sentences: readonly (string | null | undefined)[], skip: readonly string[] = []): (string | null)[] {
  const seen = new Set(skip.map(normal));
  return sentences.map((sentence) => {
    if (!sentence || sentence.trim() === "" || seen.has(normal(sentence))) return null;
    seen.add(normal(sentence));
    return sentence.trim();
  });
}

/** The sentences in order, with each empty one, each repeat and each one in `skip` removed. */
export function distinct(sentences: readonly (string | null | undefined)[], skip: readonly string[] = []): string[] {
  return withoutRepeats(sentences, skip).filter((sentence): sentence is string => sentence !== null);
}
