export type Effect = "helped" | "hurt" | "no-change";

/**
 * The effect of a settled decision. `before` and `after` are the medians of the north star's measure over
 * `decisionWindowDays` before and after the decision. `spread` is the spread of the readings before.
 *
 * The effect is `helped` when `after` moved toward the outcome by more than `spread`, and `hurt` when it moved away
 * by more than `spread`. A move equal to `spread` is `no-change`, because the rule needs more than `spread`. With a
 * spread of 0, any move is a change.
 *
 * An input that is not a finite number, or a spread below 0, gives `no-change`. Such numbers give no reliable
 * signal, so the server does not claim that a decision helped or hurt.
 */
export function effectOf(input: { before: number; after: number; spread: number; up: boolean }): Effect {
  if (![input.before, input.after, input.spread].every(Number.isFinite) || input.spread < 0) return "no-change";
  const toward = input.up ? input.after - input.before : input.before - input.after;
  if (toward > input.spread) return "helped";
  if (toward < -input.spread) return "hurt";
  return "no-change";
}
