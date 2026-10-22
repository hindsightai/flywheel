"use client";

import { Repeat } from "lucide-react";
import { useTranslations } from "next-intl";
import { Card, CardContent, Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useRoutineRuns } from "@/lib/api/routines";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { formatDateTime } from "@/lib/format";

/**
 * Every firing in the company, newest first.
 *
 * Including the ones that produced nothing. "It is off", "the last one is still open" and "it failed" are
 * three different answers to *why is there no task today*, and a list of only the successful runs answers
 * none of them.
 */
export function RoutineRunsPage() {
  const company = useCompany();
  const t = useTranslations("routines");
  const runs = useRoutineRuns(company.id);
  const items = runs.data?.items ?? [];

  return (
    <PageContainer>
      <PageHeader
        title={t("viewAllRuns")}
        description={t("subtitle")}
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href={`/c/${company.slug}/routines`}>{t("back")}</Link>
          </Button>
        }
      />
      {runs.isError ? <ErrorState error={runs.error} onRetry={() => void runs.refetch()} /> : null}
      {runs.isPending ? <CardSkeleton /> : null}
      {runs.isSuccess && items.length === 0 ? <EmptyState icon={Repeat} title={t("neverRan")} description={t("emptyHint")} /> : null}
      {items.length > 0 ? (
        <Card>
          <CardContent className="flex flex-col gap-2 p-[21px]">
            <ul className="flex flex-col gap-2">
              {items.map((run) => (
                <li key={run.id} className="flex flex-wrap items-center gap-3 border-b border-border/40 pb-2 text-[12px] last:border-b-0">
                  <Link href={`/c/${company.slug}/routines/${run.routineId}/runs`} className="text-[13px] text-foreground hover:underline">
                    {run.routineName}
                  </Link>
                  <span className="text-foreground">{t(`outcome.${run.outcome}`)}</span>
                  <span className="text-muted-foreground">{t(`triggerOf.${run.trigger}`)}</span>
                  <span className="text-muted-foreground">{formatDateTime(run.createdAt)}</span>
                  {run.taskIdentifier ? (
                    <Link href={`/c/${company.slug}/tasks/${run.taskIdentifier}`} className="font-mono text-foreground hover:underline">
                      {run.taskIdentifier}
                    </Link>
                  ) : null}
                  {run.detail ? <span className="text-muted-foreground">{run.detail}</span> : null}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </PageContainer>
  );
}
