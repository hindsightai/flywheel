"use client";

import { useTranslations } from "next-intl";
import type { GoalTreeNode } from "@hindsight-os/shared";
import { Link } from "@/i18n/navigation";
import { formatDate } from "@/lib/format";
import { GoalStatusBadge } from "@/components/goal-status-badge";

/** Spec §8: the goal tree as nested lists; each row links to the goal page. */
export function GoalTree({ roots, slug }: { roots: GoalTreeNode[]; slug: string }) {
  return (
    <div className="rounded-[16px] border border-border bg-card p-[21px]">
      <GoalBranch nodes={roots} slug={slug} depth={0} />
    </div>
  );
}

function GoalBranch({ nodes, slug, depth }: { nodes: GoalTreeNode[]; slug: string; depth: number }) {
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
          {node.children.length > 0 ? <GoalBranch nodes={node.children} slug={slug} depth={depth + 1} /> : null}
        </li>
      ))}
    </ul>
  );
}
