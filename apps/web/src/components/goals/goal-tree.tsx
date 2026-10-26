"use client";

import { Target } from "lucide-react";
import { useTranslations } from "next-intl";
import { keyResultMet, keyResultPercent, type GoalTreeNode, type KeyResultSummary } from "@hindsight-os/shared";
import { Badge, cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { DIRECTION_SUFFIX, formatDate, formatKeyResultValue } from "@/lib/format";
import { keyResultMarks, nobodyOwnsAnything } from "@/lib/goal-tree-marks";
import { GoalStatusBadge } from "@/components/goal-status-badge";

/** Spec §8: the goal tree as nested lists; each row links to the goal page. */
export function GoalTree({ roots, slug }: { roots: GoalTreeNode[]; slug: string }) {
  const t = useTranslations("goals.keyResults");
  // Said once, at the top, instead of twice on every row. `nobodyOwnsAnything` carries why.
  const waitingForTeam = nobodyOwnsAnything(roots);
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-[21px]">
      {waitingForTeam ? (
        <p className="text-[12px] leading-[17px] text-muted-foreground" data-testid="tree-waiting-for-team">
          {t("waitingForTeam")}
        </p>
      ) : null}
      <GoalBranch nodes={roots} slug={slug} depth={0} teamHired={!waitingForTeam} />
    </div>
  );
}

function GoalBranch({ nodes, slug, depth, teamHired }: { nodes: GoalTreeNode[]; slug: string; depth: number; teamHired: boolean }) {
  const t = useTranslations("goals");
  return (
    <ul className={depth === 0 ? "flex flex-col gap-1" : "ml-4 flex flex-col gap-1 border-l border-border/60 pl-4"}>
      {nodes.map((node) => (
        <li key={node.id} className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2 rounded-[10px] px-2 py-1.5 transition-colors hover:bg-accent">
            <Link href={`/c/${slug}/goals/${node.slug}`} className="text-[13px] font-medium text-foreground hover:underline">
              {node.title}
            </Link>
            <GoalStatusBadge status={node.status} />
            {node.targetDate ? <span className="text-[12px] tabular-nums text-muted-foreground">{t("target", { date: formatDate(node.targetDate) })}</span> : null}
          </div>
          {/* P10b: the numbers hang off the leaves, so they are read here and nowhere else in the tree. */}
          {node.keyResults.length > 0 ? <KeyResultRows rows={node.keyResults} teamHired={teamHired} /> : null}
          {node.children.length > 0 ? <GoalBranch nodes={node.children} slug={slug} depth={depth + 1} teamHired={teamHired} /> : null}
        </li>
      ))}
    </ul>
  );
}

/** A leaf's key results: the number against its target, what the number is for, and the two marks. */
function KeyResultRows({ rows, teamHired }: { rows: readonly KeyResultSummary[]; teamHired: boolean }) {
  const t = useTranslations("goals.keyResults");
  return (
    <ul aria-label={t("heading")} className="ml-4 flex flex-col gap-1 border-l border-border/60 pl-4">
      {rows.map((kr) => {
        const marks = keyResultMarks(kr, teamHired);
        return (
          <li key={kr.id} data-testid="tree-key-result" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1">
            {/* Met or not, before the figures: the Boss reads the state, not the arithmetic. */}
            <Target aria-hidden className={cn("size-3.5 shrink-0", keyResultMet(kr) ? "text-success" : "text-muted-foreground/60")} />
            <span className="text-[13px] text-foreground">{kr.metric}</span>
            <span className="text-[12px] tabular-nums text-muted-foreground">{t(`progress${DIRECTION_SUFFIX[kr.direction]}`, { current: formatKeyResultValue(kr.current, kr.unit), target: formatKeyResultValue(kr.target, kr.unit) })}</span>
            <span aria-hidden className="h-1 w-16 shrink-0 overflow-hidden rounded-full bg-muted">
              <span className={cn("block h-full rounded-full", keyResultMet(kr) ? "bg-success" : "bg-primary")} style={{ width: `${keyResultPercent(kr)}%` }} />
            </span>
            <Badge variant="outline" data-kind={kr.kind} title={t(`kindMeans.${kr.kind}`)}>
              {t(`kind.${kr.kind}`)}
            </Badge>
            {/*
             * A zero nobody has read is not a result.
             *
             * One company's board read 4 of 7 for hours when it was 6 of 7: two numbers were already earned and
             * nobody had typed them in. Nothing on the row said which zeros were work and which were silence, so
             * the Boss had to ask his Chief one by one.
             */}
            {marks.neverMeasured ? (
              <Badge variant="outline" data-testid="tree-never-measured" title={t("neverMeasuredMeans")}>
                {t("neverMeasured")}
              </Badge>
            ) : null}
            {/*
             * Nobody's number is nobody's job.
             *
             * Five of six numbers on a live company reached target; the sixth read zero and had never been
             * measured once, because it had no owner. "Not measured" reads as "nobody has counted it yet" and
             * sends the Boss to ask for a count. The real answer was that nobody was ever going to.
             */}
            {marks.noOwner ? (
              <Badge variant="warning" data-testid="tree-no-owner" title={t("noOwnerMeans")}>
                {t("noOwner")}
              </Badge>
            ) : null}
            {kr.stale ? (
              <Badge variant="warning" data-testid="tree-stale" title={t("staleMeans")}>
                {t("stale")}
              </Badge>
            ) : null}
            {kr.unmeasured ? (
              <Badge variant="neutral" data-testid="tree-unmeasured" title={t("unmeasuredMeans")}>
                {t("unmeasured")}
              </Badge>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
