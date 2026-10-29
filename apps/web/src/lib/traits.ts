import type { BusinessFunction, Case } from "@hindsight-os/shared";

/**
 * What a function's traits tell a screen to draw.
 *
 * A business function stores seven yes or no answers about the work it does. A screen asks one of them. No
 * screen asks what kind of work a function does, so a fifth kind of work needs no fifth screen: it is a set
 * of seven answers nobody has named.
 *
 * A function is null for a work item filed under none. Nothing then says a trait is yes, so every reader
 * here answers false.
 */

/** Is there something to look at before the work goes out? Draws the gallery, the player and the review screen. */
export const reviewsItsOutput = (fn: BusinessFunction | null | undefined): boolean => fn?.traits.reviewableOutput === true;

/** Are there hundreds, all alike? Draws a table with one row each. False draws the gallery of cards. */
export const listsAsRows = (fn: BusinessFunction | null | undefined): boolean => fn?.traits.manyInstances === true;

/** Does the work wait on somebody outside the company? Draws who it waits on, and since when. */
export const waitsOutside = (fn: BusinessFunction | null | undefined): boolean => fn?.traits.waitsOutside === true;

/** A function draws a gallery when it reviews its output and declares a type that leaves the company. */
export const showsGallery = (fn: BusinessFunction): boolean => reviewsItsOutput(fn) && fn.deliverableTypes.some((type) => type.isDeliverable);

/** Who the work waits on, and since when. */
export interface WaitingOn {
  /** The party the work waits on, in the words whoever stopped it used. */
  who: string;
  /** What they were asked for. Empty when nobody said. */
  detail: string;
  since: string;
}

/** The oldest of two times. */
const earlier = (a: string, b: string): string => (Date.parse(a) <= Date.parse(b) ? a : b);

/**
 * Who this work item waits on, and since when.
 *
 * Read from the open stops on the work item, oldest first: the one that has held it up longest is the one to
 * name. Null while no stop names anybody, which is a work item nothing outside the company is holding.
 */
export function waitingOn(item: Case): WaitingOn | null {
  const open = item.blockers.filter((blocker) => blocker.resolvedAt === null && blocker.cause.trim() !== "");
  const oldest = open.reduce<(typeof open)[number] | null>((held, blocker) => (held === null || Date.parse(blocker.since) < Date.parse(held.since) ? blocker : held), null);
  return oldest === null ? null : { who: oldest.cause, detail: oldest.detail, since: oldest.since };
}

/**
 * Since when this work item has waited.
 *
 * The oldest open stop, if one names a time. Else the time the work entered its stage, which is how long it
 * has sat there. Else the last time anything happened to it.
 */
export function waitingSince(item: Case): string {
  const named = waitingOn(item);
  const moved = item.enteredStageAt ?? item.updatedAt;
  return named === null ? moved : earlier(named.since, moved);
}

/** Longest wait first. The queue of a function that waits outside is read in this order. */
export function byWaitingTime<Row>(rows: readonly Row[], caseOf: (row: Row) => Case): Row[] {
  return [...rows].sort((a, b) => Date.parse(waitingSince(caseOf(a))) - Date.parse(waitingSince(caseOf(b))));
}
