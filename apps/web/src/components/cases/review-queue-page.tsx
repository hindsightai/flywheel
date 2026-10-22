"use client";

import { Inbox } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge, Card, CardContent } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCaseAttention, useReviewQueue } from "@/lib/api/cases";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { formatDateTime } from "@/lib/format";

/**
 * What is waiting for somebody.
 *
 * Two lists, deliberately separate. The queue is every open case nobody has taken, oldest first — the
 * question "what should I pick up". The attention list is every case that needs something done about it with
 * the reason named, which is a different question and often a different person's.
 */
export function ReviewQueuePage() {
  const company = useCompany();
  const t = useTranslations("reviewQueue");
  const tc = useTranslations("cases");
  const queue = useReviewQueue(company.id);
  const attention = useCaseAttention(company.id);
  const items = queue.data?.items ?? [];

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />

      {queue.isError ? <ErrorState error={queue.error} onRetry={() => void queue.refetch()} /> : null}
      {queue.isPending ? <CardSkeleton /> : null}
      {queue.isSuccess && items.length === 0 ? <EmptyState icon={Inbox} title={t("empty")} description={t("emptyHint")} /> : null}

      {items.length > 0 ? (
        <Card>
          <CardContent className="flex flex-col gap-2 p-[21px]">
            <ul className="flex flex-col gap-2">
              {items.map((subject) => (
                <li key={subject.id} className="flex flex-wrap items-center gap-3 border-b border-border/40 pb-2 text-[12px] last:border-b-0">
                  <Link href={`/c/${company.slug}/cases/${subject.id}`} className="font-mono text-muted-foreground hover:underline">
                    {subject.identifier}
                  </Link>
                  <Link href={`/c/${company.slug}/cases/${subject.id}`} className="text-[13px] text-foreground hover:underline">
                    {subject.title}
                  </Link>
                  {subject.stageName ? <Badge variant="neutral">{subject.stageName}</Badge> : null}
                  <div className="flex-1" />
                  <span className="text-muted-foreground">{formatDateTime(subject.enteredStageAt ?? subject.createdAt)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {(attention.data?.items ?? []).length > 0 ? (
        <Card>
          <CardContent className="flex flex-col gap-2 p-[21px]">
            <h2 className="text-[15px] font-medium text-foreground">{t("attention")}</h2>
            <ul className="flex flex-col gap-2">
              {(attention.data?.items ?? []).map((entry) => (
                <li key={`${entry.case.id}-${entry.reason}`} className="flex flex-wrap items-center gap-3 border-b border-border/40 pb-2 text-[12px] last:border-b-0" data-testid={`attention-${entry.case.id}`}>
                  <Link href={`/c/${company.slug}/cases/${entry.case.id}`} className="font-mono text-muted-foreground hover:underline">
                    {entry.case.identifier}
                  </Link>
                  <span className="text-[13px] text-foreground">{entry.case.title}</span>
                  <Badge variant={entry.reason === "blocked" ? "warning" : "neutral"}>{t(`reason.${entry.reason}`)}</Badge>
                  {entry.case.stageName ? <span className="text-muted-foreground">{entry.case.stageName}</span> : null}
                  <div className="flex-1" />
                  <span className="text-muted-foreground">{t("since", { when: formatDateTime(entry.since) })}</span>
                  <span className="text-muted-foreground">{entry.case.claimedByAgentName ? tc("claimedBy", { name: entry.case.claimedByAgentName }) : tc("unclaimed")}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </PageContainer>
  );
}
