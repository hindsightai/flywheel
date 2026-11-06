"use client";

import { useState } from "react";
import { Coins, Play, Sigma } from "lucide-react";
import { useTranslations } from "next-intl";
import { CostBreakdownBy } from "@hindsight-os/shared";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, StatTile } from "@hindsight-os/ui";
import { useCostBreakdown, useCostSummary } from "@/lib/api/costs";
import { formatMoney } from "@/lib/format";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { CostBreakdownTable } from "@/components/costs/cost-breakdown-table";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

/**
 * Spec §8 /costs: what this month cost, and who or what it went on. The window is the server's default — the current
 * UTC month to date — so the page asks nothing before it answers.
 */
export function CostsPage({ embedded = false }: { embedded?: boolean | undefined }) {
  const company = useCompany();
  const t = useTranslations("costs");
  const [by, setBy] = useState<CostBreakdownBy>("agent");
  const summary = useCostSummary(company.id);
  const breakdown = useCostBreakdown(company.id, by);

  const Frame = embedded ? EmbeddedFrame : PageContainer;
  const header = embedded ? null : <PageHeader title={t("title")} />;
  if (summary.isPending) {
    return (
      <Frame>
        {header}
        <TableSkeleton rows={3} />
      </Frame>
    );
  }
  if (summary.error) {
    return (
      <Frame>
        {header}
        <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
      </Frame>
    );
  }

  const data = summary.data;
  const tokens = data.inputTokens + data.cachedInputTokens + data.cacheWriteTokens + data.outputTokens;

  return (
    <Frame>
      {header}
      {data.eventCount === 0 ? (
        <EmptyState icon={Coins} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            <StatTile label={t("spent")} value={formatMoney(data.costCents)} icon={<Coins />} />
            <StatTile label={t("runs")} value={data.runCount} icon={<Play />} iconBadgeClassName="bg-info/10 text-info-text" />
            <StatTile label={t("tokens")} value={tokens} icon={<Sigma />} iconBadgeClassName="bg-neutral/10 text-muted-foreground" />
          </div>

          {/*
            Usage a provider reports no price for is said out loud rather than counted as zero inside the total above.

            A zero says why it is zero. The operator pays one subscription price, so a run on it adds nothing to the
            figure, and "$0.00" beside 1.7M tokens reads as a broken tile. The unpriced warning still comes first,
            the way the Overview tile orders them: a figure that leaves runs out is the more urgent fact.
          */}
          {data.unpricedEventCount > 0 ? (
            <p className="text-[13px] leading-[19px] text-muted-foreground">{t("unpriced")}</p>
          ) : data.includedEventCount > 0 ? (
            <p className="text-[13px] leading-[19px] text-muted-foreground">{t("includedRuns", { count: data.includedEventCount })}</p>
          ) : null}

          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("groupBy")}</h2>
              <Select
                value={by}
                onValueChange={(value) => {
                  const parsed = CostBreakdownBy.safeParse(value);
                  if (parsed.success) setBy(parsed.data);
                }}
              >
                <SelectTrigger aria-label={t("groupBy")} className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CostBreakdownBy.options.map((option) => (
                    <SelectItem key={option} value={option}>
                      {t(`by.${option}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {breakdown.isPending ? (
              <TableSkeleton rows={3} />
            ) : breakdown.error ? (
              <ErrorState error={breakdown.error} onRetry={() => void breakdown.refetch()} />
            ) : (
              <CostBreakdownTable rows={breakdown.data.rows} />
            )}
          </section>
        </>
      )}
    </Frame>
  );
}

function EmbeddedFrame({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-6">{children}</div>;
}
