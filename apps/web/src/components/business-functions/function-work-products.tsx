import type { WorkProductListItem } from "@hindsight-os/shared";
import { isOpenWork } from "@/components/teams/work-board";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** The counts of one work product type that has stages. */
export interface LifecycleCount {
  typeId: string;
  label: string;
  /** Not sent out and not closed. */
  inFlight: number;
  /** Open, and an open task of it waits on the person. */
  waitingOnYou: number;
  /** Sent out or closed in the last 7 days. */
  doneThisWeek: number;
}

/**
 * The counts per work product type, for each type that has stages. A type has stages when one of its work products
 * is in a stage. Types keep the order of their first work product.
 */
export function lifecycleCounts(items: readonly WorkProductListItem[], now: number): LifecycleCount[] {
  const staged = new Set(items.filter((item) => item.stage !== null).map((item) => item.type.id));
  const counts = new Map<string, LifecycleCount>();
  for (const item of items) {
    if (!staged.has(item.type.id)) continue;
    const row = counts.get(item.type.id) ?? { typeId: item.type.id, label: item.type.label, inFlight: 0, waitingOnYou: 0, doneThisWeek: 0 };
    if (isOpenWork(item)) {
      row.inFlight += 1;
      if (item.flags.waitingOnYou) row.waitingOnYou += 1;
    } else {
      // A stopped work product ended without its result. It is not done.
      const at = item.stopReason === null ? (item.sentOutAt ?? item.closedAt) : null;
      if (at !== null && now - Date.parse(at) <= WEEK_MS) row.doneThisWeek += 1;
    }
    counts.set(item.type.id, row);
  }
  return [...counts.values()];
}
