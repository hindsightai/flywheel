import type { BusinessFunction } from "@hindsight-os/shared";

/**
 * What a function's traits tell a screen to draw.
 *
 * A business function stores seven yes or no answers about the work it does. A screen asks one of them. No
 * screen asks what kind of work a function does, so a fifth kind of work needs no fifth screen: it is a set
 * of seven answers nobody has named.
 *
 * A function is null for a task filed under none. Nothing then says a trait is yes, so every reader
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
  /** The party the work waits on, in the words whoever handed the work over used. */
  who: string;
  since: string;
}

/** The four fields a wait is read from. A task carries them. */
export interface Waits {
  waitingOn: string | null;
  waitingSince: string | null;
  enteredStageAt: string | null;
  updatedAt: string;
}

/**
 * Who this task waits on, and since when.
 *
 * Read from the task's own two fields. Nothing here derives it from a blocker: a blocker is our word for
 * something we did, and a customer holding an invoice is not that. Null when nothing outside the organization
 * holds the work.
 */
export function waitingOn(item: Waits): WaitingOn | null {
  if (item.waitingOn === null || item.waitingOn.trim() === "" || item.waitingSince === null) return null;
  return { who: item.waitingOn, since: item.waitingSince };
}

/**
 * Since when this task has waited.
 *
 * The time the wait began, when a party holds it. Else the time the task entered its stage, which is how long
 * it has sat there. Else the last time anything happened to it.
 */
export function waitingSince(item: Waits): string {
  return item.waitingSince ?? item.enteredStageAt ?? item.updatedAt;
}

/** Longest wait first. The queue of a function that waits outside is read in this order. */
export function byWaitingTime<Row>(rows: readonly Row[], itemOf: (row: Row) => Waits): Row[] {
  return [...rows].sort((a, b) => Date.parse(waitingSince(itemOf(a))) - Date.parse(waitingSince(itemOf(b))));
}
