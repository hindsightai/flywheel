import type { GoalStatus, HypothesisStatus, PaceStatus } from "@hindsight-os/shared";

/**
 * The static tags of the outcome events, PRD section 4.15.1. Each retain of a goal, pace, hypothesis or team test
 * event uses these functions, so each event carries the same names.
 *
 * The functions return the tags of the event only. The caller adds the actor's read scope. `retainEvent` adds
 * `kind:<kind>`. The function tag is `fn:<slug>`, the form that `services/memory.ts` writes.
 */

/**
 * The keys of the static tags and of the entity label groups (PRD 4.15.2). A key that is both a static tag and a
 * label lets one filter find both kinds of fact.
 */
export const OUTCOME_TAG_KEYS = ["goal", "hypothesis", "measure", "test", "effect", "cause", "choice", "pace"] as const;
export type OutcomeTagKey = (typeof OUTCOME_TAG_KEYS)[number];

/** The `result:` value of an ended goal. */
export type GoalResult = Extract<GoalStatus, "met" | "missed" | "dropped">;
/** The `result:` value of a decided hypothesis. */
export type HypothesisResult = Extract<HypothesisStatus, "held" | "failed" | "dropped">;
export type Effect = "helped" | "hurt" | "no-change";

interface FunctionRef {
  slug: string;
}
interface HypothesisRef {
  slug: string;
}
interface GoalRef {
  id: string;
  measureKey: string;
}
interface TeamTestRef {
  id: string;
  measureKey: string;
}

/** The function tag, `fn:<slug>`. Each tag function of this file starts with it. */
export function fnTag(slug: string): string {
  return `fn:${slug}`;
}

/** Hindsight compares labels in lower case. The server writes a measure key in lower case in each tag. */
export function measureTag(key: string): string {
  return `measure:${key.toLowerCase()}`;
}

/** Task B4: the tag of a deliverable type, `type:<key>`, lower-cased like a measure key. */
export function typeTag(key: string): string {
  return `type:${key.toLowerCase()}`;
}

/** The choice tag, `choice:<field>=<value>`. The server writes the field and the value in lower case, as for a measure key. */
export function choiceTag(field: string, value: string): string {
  return `choice:${field.toLowerCase()}=${value.toLowerCase()}`;
}

/** The hypothesis tag, `hypothesis:<slug>`. Hindsight writes the same key from an entity label (decision 9). */
export function hypothesisTag(slug: string): string {
  return `hypothesis:${slug}`;
}

/** The tags of a goal event: proposed, made active, declined, changed or ended. An ended goal adds its result. */
export function goalEventTags(fn: FunctionRef, goal: GoalRef, hypothesis: HypothesisRef, result?: GoalResult): string[] {
  const tags = [fnTag(fn.slug), `goal:${goal.id}`, hypothesisTag(hypothesis.slug), measureTag(goal.measureKey)];
  return result ? [...tags, `result:${result}`] : tags;
}

/** The tags of a change in the pace status of a goal. */
export function paceEventTags(fn: FunctionRef, goal: GoalRef, hypothesis: HypothesisRef, status: PaceStatus): string[] {
  return [...goalEventTags(fn, goal, hypothesis), `pace:${status}`];
}

/** The tags of a hypothesis event: proposed or decided. A decided hypothesis adds its result. */
export function hypothesisEventTags(fn: FunctionRef, hypothesis: HypothesisRef, result?: HypothesisResult): string[] {
  const tags = [fnTag(fn.slug), hypothesisTag(hypothesis.slug)];
  return result ? [...tags, `result:${result}`] : tags;
}

/** The tags of a team test event: the test starts or the team decides it. */
export function teamTestEventTags(fn: FunctionRef, test: TeamTestRef, hypothesis: HypothesisRef): string[] {
  return [fnTag(fn.slug), `test:${test.id}`, hypothesisTag(hypothesis.slug), measureTag(test.measureKey)];
}

/**
 * The direction of the north star. True when a higher value is toward the outcome.
 *
 * With a done value, the direction is the done value against `start`, the value of the measure before the decision.
 * With no done value, or a done value equal to `start`, the direction is the goal's target against its start value.
 * Null when neither gives a direction. The caller then has no effect to write.
 */
export function upOf(input: { doneValue: number | null; start: number; goal: { startValue: number; target: number } | null }): boolean | null {
  if (input.doneValue !== null && input.doneValue !== input.start) return input.doneValue > input.start;
  if (input.goal && input.goal.target !== input.goal.startValue) return input.goal.target > input.goal.startValue;
  return null;
}

/**
 * The `effect:` value of a settled decision. `before` and `after` are the medians of the north star's measure over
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
