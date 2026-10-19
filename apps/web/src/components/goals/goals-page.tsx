"use client";

import { useState } from "react";
import { Plus, Target } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { useGoalTree } from "@/lib/api/goals";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { GoalTree } from "@/components/goals/goal-tree";
import { NewGoalDialog } from "@/components/goals/new-goal-dialog";
import { CardSkeleton } from "@/components/page-skeleton";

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
        <GoalTree roots={tree.data.roots} slug={company.slug} />
      )}
      <NewGoalDialog open={createOpen} onOpenChange={setCreateOpen} companyId={company.id} />
    </PageContainer>
  );
}
