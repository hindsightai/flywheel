"use client";

import { useTranslations } from "next-intl";
import { Badge, Skeleton } from "@hindsight-os/ui";
import { useRevisions } from "@/lib/api/documents";
import { formatDateTime } from "@/lib/format";
import { useActorLabel } from "@/components/actor-chip";
import { ErrorState } from "@/components/error-state";

/** Spec §5: every revision with its author, newest first; the current one is marked. Selecting a row shows that revision read-only. */
export function RevisionHistory({ companyId, documentId, currentNumber, viewing, onSelect }: { companyId: string; documentId: string; currentNumber: number; viewing: number | null; onSelect: (n: number) => void }) {
  const t = useTranslations("documents");
  const tt = useTranslations("tasks");
  const label = useActorLabel(companyId);
  const revisions = useRevisions(companyId, documentId);

  if (revisions.isPending) return <Skeleton className="h-16 w-full" />;
  if (revisions.error) return <ErrorState error={revisions.error} onRetry={() => void revisions.refetch()} />;
  const rows = [...revisions.data].sort((a, b) => b.revisionNumber - a.revisionNumber);

  return (
    <ol aria-label={t("history")} className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-[10px] border border-border">
      {rows.map((row) => {
        const selected = viewing === row.revisionNumber || (viewing === null && row.revisionNumber === currentNumber);
        return (
          <li key={row.id}>
            <button
              type="button"
              aria-current={selected ? "true" : undefined}
              onClick={() => onSelect(row.revisionNumber)}
              className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left text-[12px] leading-[17px] transition-colors hover:bg-accent aria-[current=true]:bg-accent/60"
            >
              <span className="font-mono font-medium">{t("revisionLabel", { n: row.revisionNumber })}</span>
              <span className="text-muted-foreground">{t("by", { author: label(row.author) ?? tt("someone") })}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{row.summary ?? t("noSummary")}</span>
              {row.revisionNumber === currentNumber ? <Badge variant="success">{t("current")}</Badge> : null}
              <time dateTime={row.createdAt} className="tabular-nums text-muted-foreground">
                {formatDateTime(row.createdAt)}
              </time>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
