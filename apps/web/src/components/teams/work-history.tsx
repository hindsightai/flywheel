"use client";

import type { WorkProductHistoryOutcome } from "@hindsight-os/shared";
import { useTranslations } from "next-intl";
import { Button, cn } from "@hindsight-os/ui";
import { ErrorState } from "@/components/error-state";
import { workProductHref } from "@/components/nav-items";
import { TableSkeleton } from "@/components/page-skeleton";
import { Link } from "@/i18n/navigation";
import { formatDay } from "@/lib/format";
import { useWorkProductHistory } from "@/lib/api/work-products";

interface WorkHistoryProps {
  companyId: string;
  teamId: string;
  typeId: string;
  slug: string;
  outcome: WorkProductHistoryOutcome;
  onOutcomeChange: (outcome: WorkProductHistoryOutcome) => void;
}

export function WorkHistory({ companyId, teamId, typeId, slug, outcome, onOutcomeChange }: WorkHistoryProps) {
  const t = useTranslations("workHistory");
  const history = useWorkProductHistory(companyId, teamId, typeId, outcome);
  const items = history.data?.pages.flatMap((page) => page.items);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div role="group" aria-label={t("filters")} className="flex flex-wrap gap-2">
        {(["all", "completed", "stopped"] as const).map((filter) => (
          <button
            key={filter}
            type="button"
            aria-pressed={filter === outcome}
            onClick={() => onOutcomeChange(filter)}
            className={cn("rounded-full border px-3 py-1 text-[12px]", filter === outcome ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground")}
          >
            {t(`outcome.${filter}`)}
          </button>
        ))}
      </div>

      {history.isPending && <TableSkeleton />}
      {items?.length === 0 && <p className="py-6 text-sm text-muted-foreground">{t(`empty.${outcome}`)}</p>}
      {items && items.length > 0 && (
        <ol className="divide-y divide-border rounded-lg border border-border bg-card">
          {items.map((item) => (
            <li key={item.id} className="flex min-w-0 flex-col gap-1 px-4 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <Link href={workProductHref(slug, item.id)} className="min-w-0 break-words text-sm font-medium hover:underline">{item.title}</Link>
                <time dateTime={item.finishedAt} className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatDay(item.finishedAt)}</time>
              </div>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
                <span className="font-medium">{t(`outcome.${item.outcome}`)}</span>
                {item.stageName && <span className="break-words text-muted-foreground">{t("lastStage", { name: item.stageName })}</span>}
              </div>
              {item.outcome === "stopped" && item.stopReason && (
                item.stopReason.length > 160 ? (
                  <details className="text-sm text-muted-foreground">
                    <summary className="w-fit cursor-pointer font-medium">{t("stopReason")}</summary>
                    <p className="mt-1 whitespace-pre-wrap break-words">{item.stopReason}</p>
                  </details>
                ) : <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{item.stopReason}</p>
              )}
            </li>
          ))}
        </ol>
      )}
      {history.error && (
        <ErrorState
          error={history.error}
          title={history.isFetchNextPageError ? t("olderFailed") : undefined}
          onRetry={() => void (history.isFetchNextPageError ? history.fetchNextPage() : history.refetch())}
        />
      )}
      {history.hasNextPage && !history.error && (
        <Button variant="outline" className="self-start" disabled={history.isFetching} onClick={() => void history.fetchNextPage()}>
          {history.isFetchingNextPage ? t("loadingOlder") : t("loadOlder")}
        </Button>
      )}
    </div>
  );
}
