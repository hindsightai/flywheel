import type { OrganizationEvent } from "@hindsight-os/shared";

/**
 * Whether the organization stream is open, and the listeners of its events.
 *
 * Module state, because the stream is one per page and its readers sit anywhere in the tree: a query hook reads
 * the state to choose its polling interval, and `useOrganizationEvent` listens from any component.
 */
let open = false;
const listeners = new Set<(event: OrganizationEvent) => void>();

export const isStreamOpen = (): boolean => open;
export function setStreamOpen(value: boolean): void {
  open = value;
}

/** While the stream is open, a query the events refresh polls at most this often. */
export const SLOW_POLL_MS = 60_000;

/**
 * The polling interval of a query the events refresh.
 *
 * While the stream is open the events refresh the query, so it polls once a minute as a safety net. While the
 * stream is closed it polls as it always did. A query reads this on each fetch, so the change shows at the next one.
 */
export function pollWhileClosed(ms: number | false): number | false {
  if (ms === false) return false;
  return open ? Math.max(ms, SLOW_POLL_MS) : ms;
}

export function emitOrganizationEvent(event: OrganizationEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // One listener that throws must not stop the others, or the page refresh that follows.
    }
  }
}

export function onOrganizationEvent(listener: (event: OrganizationEvent) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
