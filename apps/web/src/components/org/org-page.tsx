"use client";

import { Network } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useOrgChart } from "@/lib/api/org-chart";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { OrgChartTree } from "@/components/org/org-chart-tree";

export function OrgPage() {
  const company = useCompany();
  const t = useTranslations("org");
  const chart = useOrgChart(company.id);

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {chart.isPending ? (
        <CardSkeleton className="h-64" />
      ) : chart.error ? (
        <ErrorState error={chart.error} onRetry={() => void chart.refetch()} />
      ) : chart.data.roots.length === 0 ? (
        <EmptyState
          icon={Network}
          title={t("empty")}
          description={t("emptyHint")}
          action={
            <Button variant="gradient" asChild>
              <Link href={`/c/${company.slug}/agents`}>{t("goToAgents")}</Link>
            </Button>
          }
        />
      ) : (
        <OrgChartTree roots={chart.data.roots} slug={company.slug} />
      )}
    </PageContainer>
  );
}
