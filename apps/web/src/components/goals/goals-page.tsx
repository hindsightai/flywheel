"use client";

import { useState } from "react";
import { Plus, Target } from "lucide-react";
import { useTranslations } from "next-intl";
import { keyResultMet, type GoalTreeNode, type KeyResultSummary } from "@hindsight-os/shared";
import { Badge, Button } from "@hindsight-os/ui";
import { useGoalTree } from "@/lib/api/goals";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { GoalTree } from "@/components/goals/goal-tree";
import { NewGoalDialog } from "@/components/goals/new-goal-dialog";
import { CardSkeleton } from "@/components/page-skeleton";

/** Every number under every objective, however deep. */
function allNumbers(nodes: readonly GoalTreeNode[]): KeyResultSummary[] {
  return nodes.flatMap((node) => [...node.keyResults, ...allNumbers(node.children)]);
}

/**
 * How the board reads in one line.
 *
 * It showed six numbers as bare pairs, "6 of 6", "13.68% of 100%", "40, stay under 40". Learning where the
 * company stood meant comparing twelve figures by eye, every time.
 */
function TreeScore({ roots }: { roots: readonly GoalTreeNode[] }) {
  const t = useTranslations("goals");
  const numbers = allNumbers(roots);
  if (numbers.length === 0) return null;
  const met = numbers.filter(keyResultMet).length;
  const never = numbers.filter((kr) => kr.lastMeasuredAt === null).length;
  const unowned = numbers.filter((kr) => kr.owner === null).length;
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1" data-testid="tree-score">
      <span className="text-[17px] font-semibold tabular-nums text-foreground">{t("score", { met, total: numbers.length })}</span>
      {never > 0 ? <Badge variant="outline">{t("scoreNever", { count: never })}</Badge> : null}
      {unowned > 0 ? <Badge variant="warning">{t("scoreUnowned", { count: unowned })}</Badge> : null}
    </div>
  );
}

export function GoalsPage() {
  const company = useCompany();
  const t = useTranslations("goals");
  const tree = useGoalTree(company.id);
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <Button variant="gradient" onClick={() => setCreateOpen(true)}>
            <Plus />
            {t("create")}
          </Button>
        }
      />
      {tree.isPending ? (
        <CardSkeleton />
      ) : tree.error ? (
        <ErrorState error={tree.error} onRetry={() => void tree.refetch()} />
      ) : tree.data.roots.length === 0 ? (
        <EmptyState icon={Target} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <>
          {/* The one sentence the board could not say: how many of these are actually met. */}
          <TreeScore roots={tree.data.roots} />
          <GoalTree roots={tree.data.roots} slug={company.slug} />
        </>
      )}
      <NewGoalDialog open={createOpen} onOpenChange={setCreateOpen} companyId={company.id} />
    </PageContainer>
  );
}
