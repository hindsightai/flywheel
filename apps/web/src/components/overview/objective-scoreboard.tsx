"use client";

import { Target } from "lucide-react";
import { useTranslations } from "next-intl";
import { keyResultMet, keyResultPercent, type GoalTreeNode, type KeyResultSummary } from "@hindsight-os/shared";
import { Badge, cn, SectionLabel, Skeleton } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { formatKeyResultValue } from "@/lib/format";
import { useGoalTree } from "@/lib/api/goals";

/**
 * Every number on the tree, in reading order, labelled with the objective it hangs off.
 *
 * The label used to be the root objective's title, carried down the whole tree. A company has one root, so
 * every row on the board repeated the same sentence: seven rows reading "I want a printable field guide to
 * edible seaweeds of the Pacific Northwest", seventy-three characters wide, the widest thing on the row and
 * the same on all of them. The number's own sub-objective is the part that differs and the part he wants.
 */
function flatten(nodes: readonly GoalTreeNode[]): { kr: KeyResultSummary; under: string }[] {
  return nodes.flatMap((node) => [...node.keyResults.map((kr) => ({ kr, under: node.title })), ...flatten(node.children)]);
}

/**
 * Whether the company is winning, at the top of the page the Boss opens first.
 *
 * The dashboard carried agent cards, spend, approvals and three charts of run activity. At a moment when five
 * of six numbers were at target it had no way to say so, and the Boss had to open the objectives board and
 * compare twelve figures in his head. This is the one thing he runs the company on.
 */
export function ObjectiveScoreboard({ companyId, slug }: { companyId: string; slug: string }) {
  const t = useTranslations("overview.scoreboard");
  const tree = useGoalTree(companyId);
  if (tree.isPending) return <Skeleton className="h-[120px]" />;
  const rows = flatten(tree.data?.roots ?? []);
  if (rows.length === 0) return null;

  // One label on every row is no label: it is the heading again, seven times. Show it only where rows differ.
  const grouped = new Set(rows.map((row) => row.under)).size > 1;
  const met = rows.filter((row) => keyResultMet(row.kr)).length;
  const unmeasured = rows.filter((row) => row.kr.lastMeasuredAt === null).length;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="overview-scoreboard" data-testid="objective-scoreboard">
      <SectionLabel id="overview-scoreboard" action={<Link href={`/c/${slug}/goals`} className="text-muted-foreground hover:text-foreground hover:underline">{t("all")}</Link>}>
        {t("heading")}
      </SectionLabel>
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-[22px] font-semibold tabular-nums text-foreground" data-testid="scoreboard-headline">
            {t("met", { met, total: rows.length })}
          </span>
          {/* A number nobody has read is not a number at zero, and the difference is what the Boss asks about. */}
          {unmeasured > 0 ? <Badge variant="outline">{t("unmeasured", { count: unmeasured })}</Badge> : null}
        </div>
        <ul className="flex flex-col divide-y divide-border/60">
          {rows.map(({ kr, under }) => {
            const done = keyResultMet(kr);
            return (
              <li key={kr.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-[13px]" data-testid="scoreboard-row">
                <Target aria-hidden className={cn("size-3.5 shrink-0", done ? "text-success" : "text-muted-foreground")} />
                <span className="min-w-0 flex-1 truncate text-foreground">{kr.metric}</span>
                {grouped ? <span className="min-w-0 shrink basis-44 truncate text-[12px] text-muted-foreground">{under}</span> : null}
                <span className="w-24 shrink-0 text-right tabular-nums text-foreground">
                  {t({ at_most: "ofCeiling", exactly: "ofExactly", at_least: "ofTarget" }[kr.direction], { current: formatKeyResultValue(kr.current, kr.unit), target: formatKeyResultValue(kr.target, kr.unit) })}
                </span>
                <span aria-hidden className="h-1 w-16 shrink-0 overflow-hidden rounded-full bg-muted">
                  <span className={cn("block h-full rounded-full", done ? "bg-success" : "bg-primary")} style={{ width: `${keyResultPercent(kr)}%` }} />
                </span>
                {kr.lastMeasuredAt === null ? <Badge variant="outline">{t("never")}</Badge> : null}
                {/*
                 * Which way it last moved. A number falling looks exactly like a regression and often is not:
                 * one company reported 100 percent, looked harder, and reported 29, which was the company
                 * getting more honest. The board could not tell that apart from work being undone.
                 */}
                {kr.previous !== null && kr.previous !== kr.current ? (
                  <span className="shrink-0 text-[11px] text-muted-foreground" data-testid="scoreboard-moved">
                    {t(kr.current > kr.previous ? "rose" : "fell", { previous: formatKeyResultValue(kr.previous, kr.unit) })}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
