"use client";

import { useTranslations } from "next-intl";
import type { BusinessFunction, Task } from "@hindsight-os/shared";
import { cardOf, type CardContext } from "./board-lanes";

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
 * The state is the card's state, from `cardOf`, so the bar and the board agree. A task waits on you when the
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
    const state = cardOf(item, context).state;
    if (state === "settled") counts.settled += 1;
    else if (state === "waiting") counts.waitsOnYou += 1;
    else if (state === "agent") counts.agentOnIt += 1;
    else if (state === "blocked") counts.blocked += 1;
  }
  return counts;
}

/**
 * Setup progress, as `day-zero.html#team` draws it: the heading, "2 of 8 settled", a bar, the four counts, and
 * the sentence that says when the team starts on its own.
 *
 * It draws nothing when every task that holds the start is settled, or when there is none.
 */
export function SetupProgress({ fn, items, context = {} }: { fn: BusinessFunction; items: readonly Task[]; context?: CardContext }) {
  const t = useTranslations("teams");
  const counts = setupCounts(items, context);
  // Part 1: nothing the person owes is open. What is left holds nothing, so there is no setup to show.
  if (counts.settled === counts.total) return null;
  const share = (count: number) => (counts.total === 0 ? 0 : (count / counts.total) * 100);
  const states = [
    { key: "settled", count: counts.settled, dot: "bg-success", label: t("stateSettled", { count: counts.settled }) },
    { key: "waits", count: counts.waitsOnYou, dot: "bg-warning", label: t("stateWaits", { count: counts.waitsOnYou }) },
    { key: "agent", count: counts.agentOnIt, dot: "bg-primary", label: t("stateAgent", { count: counts.agentOnIt }) },
    { key: "blocked", count: counts.blocked, dot: "bg-muted-foreground/50", label: t("stateBlocked", { count: counts.blocked }) },
  ] as const;
  return (
    <section data-testid="setup-progress" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-[21px] shadow-sm">
      <div className="flex flex-wrap items-baseline gap-3">
        <h3 className="text-[13.5px] font-semibold text-foreground">{t("settingUp", { fn: fn.name })}</h3>
        <span className="ml-auto text-[12px] tabular-nums text-muted-foreground">{t("settledOf", { settled: counts.settled, total: counts.total })}</span>
      </div>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        {states.map((state) => (state.count > 0 ? <span key={state.key} className={`block h-full rounded-sm ${state.dot}`} style={{ width: `${share(state.count)}%` }} /> : null))}
      </div>
      <ul className="flex flex-wrap gap-4 text-[11.5px] text-muted-foreground">
        {states.map((state) => (
          <li key={state.key} className="inline-flex items-center gap-1.5">
            <span className={`size-2 shrink-0 rounded-full ${state.dot}`} aria-hidden />
            {state.label}
          </li>
        ))}
      </ul>
      <p className="text-[12px] text-muted-foreground">{t("startsWhen")}</p>
    </section>
  );
}
