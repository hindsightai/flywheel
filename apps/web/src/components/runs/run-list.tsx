"use client";

import { useTranslations } from "next-intl";
import type { Run } from "@hindsight-os/shared";
import { Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { formatDateTime, formatMoney } from "@/lib/format";
import { RunStatusBadge } from "@/components/runs/run-status-badge";

function duration(run: Run): string {
  if (!run.startedAt) return "–";
  const end = run.finishedAt ? Date.parse(run.finishedAt) : Date.now();
  const s = Math.max(0, Math.round((end - Date.parse(run.startedAt)) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** Status, trigger, started, duration, comments, cost; rows link to the run page. */
export function RunList({ runs, slug, hasMore, loadMore, loading }: { runs: Run[]; slug: string; hasMore: boolean; loadMore: () => void; loading: boolean }) {
  const t = useTranslations("runs");
  return (
    <div className="flex flex-col gap-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("columns.status")}</TableHead>
            <TableHead>{t("columns.trigger")}</TableHead>
            <TableHead>{t("columns.started")}</TableHead>
            <TableHead>{t("columns.duration")}</TableHead>
            <TableHead className="text-right">{t("columns.comments")}</TableHead>
            <TableHead className="text-right">{t("columns.cost")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {runs.map((run) => (
            <TableRow key={run.id}>
              <TableCell>
                <Link href={`/c/${slug}/agents/${run.agentId}/runs/${run.id}`} className="inline-flex items-center gap-2 hover:underline">
                  <RunStatusBadge status={run.status} />
                </Link>
              </TableCell>
              <TableCell className="text-[13px]">{t(`trigger.${run.invocationSource}`)}</TableCell>
              <TableCell className="text-[13px] tabular-nums text-muted-foreground">{run.startedAt ? formatDateTime(run.startedAt) : "–"}</TableCell>
              <TableCell className="text-[13px] tabular-nums">{duration(run)}</TableCell>
              <TableCell className="text-right text-[13px] tabular-nums">{run.effects?.comments ?? 0}</TableCell>
              {/* The ledger's amount, in the one money format: a run must not read as "$0.01" on its card and "1¢" in this row,
                  and what the product charges against a budget is what it should show. A run with no cost event is not a zero-cost run. */}
              <TableCell className="text-right text-[13px] tabular-nums">{run.billedCents !== null ? formatMoney(run.billedCents) : "–"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {hasMore ? (
        <div className="flex justify-center">
          <Button variant="outline" onClick={loadMore} disabled={loading}>
            {loading ? t("loadingMore") : t("loadMoreRuns")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
