/** Words that give permission: "may", "can", "allowed to", "free to", "without asking". */
const GRANTS = /\b(may|can|(is|are) allowed to|(is|are) free to)\b|\bwithout asking\b/i;
/** Words that make the sentence a limit: "never", "not", "do not", "ask me", "hold", "wait", "only after", "unless". */
const LIMITS = /\b(never|not|don't|do not|ask me|hold|wait for|only after|only when|unless)\b|n't\b/i;

/**
 * Whether a rule's sentence gives the team permission to act.
 *
 * Only the first clause counts, up to a ";" or ":". A first clause with a limit word is a limit, even when it also
 * says "without asking". The answer is a guess from the words. The server uses it only to refuse an agent's
 * proposal, and the web only to show a warning.
 */
export function readsAsPermission(text: string): boolean {
  const first = text.split(/[;:]/)[0] ?? text;
  return GRANTS.test(first) && !LIMITS.test(first);
}
