"use client";

import type { Task } from "@hindsight-os/shared";
import { setupStateOf, type CardContext } from "./board-lanes";

interface SetupCounts {
  settled: number;
  waitsOnYou: number;
  agentOnIt: number;
  blocked: number;
  total: number;
}

/**
 * The four states of a setup task, counted.
 *
 * The state comes from `setupStateOf`. A task waits on you when the
 * queue holds it: a setup question or a sign-in the person has not answered. An open task that waits on
 * nobody and that no agent moves is counted in the total and in no state. A cancelled task is not setup any
 * more: it is in no state and not in the total.
 *
 * Part 1: an optional setup task holds nothing. It is in no state and not in the total. It is under "Ways to do
 * better".
 */
export function setupCounts(items: readonly Task[], context: CardContext = {}): SetupCounts {
  const counts: SetupCounts = { settled: 0, waitsOnYou: 0, agentOnIt: 0, blocked: 0, total: 0 };
  for (const item of items) {
    if (item.status === "cancelled" || item.setupOptional) continue;
    counts.total += 1;
    const state = setupStateOf(item, context);
    if (state === "settled") counts.settled += 1;
    else if (state === "waiting") counts.waitsOnYou += 1;
    else if (state === "agent") counts.agentOnIt += 1;
    else if (state === "blocked") counts.blocked += 1;
  }
  return counts;
}
