"use client";

import { Vote } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Badge, Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useDecisionQueueItems, useDecisionQueues, useReseedDecisionQueue } from "@/lib/api/decisions";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { DecisionCard } from "./decision-card";

/**
 * One queue, at its key.
 *
 * The key is the address on purpose: `/decisions/queues/release-readiness` is a URL people paste to each
 * other, and the same page at a uuid is one nobody can say out loud.
 */
export function DecisionQueuePage({ queueKey }: { queueKey: string }) {
  const company = useCompany();
  const t = useTranslations("decisions");
  const queues = useDecisionQueues(company.id);
  const items = useDecisionQueueItems(company.id, queueKey);
  const reseed = useReseedDecisionQueue(company.id);
  const queue = queues.data?.items.find((candidate) => candidate.key === queueKey);

  return (
    <PageContainer>
      <PageHeader
        title={queue?.name ?? queueKey}
        description={queue?.description || undefined}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href={`/c/${company.slug}/decisions`}>{t("queues.backToDecisions")}</Link>
            </Button>
            <Button variant="outline" size="sm" disabled={reseed.isPending} onClick={() => reseed.mutate(queueKey, { onSuccess: () => toast.success(t("queues.reseeded")) })}>
              {t("queues.reseed")}
            </Button>
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-mono text-[11px] text-muted-foreground">{queueKey}</span>
        {queue ? <Badge variant="neutral">{t("queues.openCount", { count: queue.openCount })}</Badge> : null}
        {queue && queue.seedRule === null ? <span className="text-[12px] text-muted-foreground">{t("queues.ruleByHand")}</span> : null}
      </div>

      {items.isError ? <ErrorState error={items.error} onRetry={() => void items.refetch()} /> : null}
      {items.isPending ? <CardSkeleton /> : null}
      {items.isSuccess && items.data.items.length === 0 ? <EmptyState icon={Vote} title={t("queues.emptyQueue")} description={t("page.emptyHint")} /> : null}
      <div className="flex flex-col gap-3">
        {(items.data?.items ?? []).map((decision) => (
          <DecisionCard key={decision.id} decision={decision} companyId={company.id} slug={company.slug} />
        ))}
      </div>
    </PageContainer>
  );
}
