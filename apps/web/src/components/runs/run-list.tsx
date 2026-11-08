"use client";

import { useTranslations } from "next-intl";
import type { Run } from "@hindsight-os/shared";
import { Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { formatDateTime, formatMoney } from "@/lib/format";
import { RunStatusBadge } from "@/components/runs/run-status-badge";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";

function duration(run: Run): string {
  if (!run.startedAt) return "–";
  const end = run.finishedAt ? Date.parse(run.finishedAt) : Date.now();
  const s = Math.max(0, Math.round((end - Date.parse(run.startedAt)) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/**
 * Status, (agent,) trigger, started, duration, comments, cost (not on a subscription); rows link to the run page. `agentNames` adds the agent column, for lists across agents.
 * `agentsRoot` is where the agent pages sit. An agent page inside a team passes the team's, so a row stays inside the team.
 */
export function RunList({
  runs,
  slug,
  agentsRoot = `/c/${slug}/agents`,
  hasMore,
  loadMore,
  loading,
  agentNames,
}: {
  runs: Run[];
  slug: string;
  agentsRoot?: string | undefined;
  hasMore: boolean;
  loadMore: () => void;
  loading: boolean;
  agentNames?: ReadonlyMap<string, string> | undefined;
}) {
  const t = useTranslations("runs");
  // P28: a subscription pays for every run at once, so each run costs nothing on its own. The column shows only
  // beside a finished run the subscription did not pay for. A live run has no usage yet and does not count.
  const showCost = runs.some((run) => run.usage !== null && run.usage.billing !== "subscription");
  const subscription = (run: Run) => run.usage?.billing === "subscription";
  return (
    <div className="flex flex-col gap-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("columns.status")}</TableHead>
            {agentNames ? <TableHead>{t("columns.agent")}</TableHead> : null}
            <TableHead>{t("columns.trigger")}</TableHead>
            <TableHead>{t("columns.started")}</TableHead>
            <TableHead>{t("columns.duration")}</TableHead>
            <TableHead className="text-right">{t("columns.comments")}</TableHead>
            {showCost ? <TableHead className="text-right">{t("columns.cost")}</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {runs.map((run) => (
            // The started time is the one link. Its ::after covers the row, so a click anywhere on the row opens the run.
            <TableRow key={run.id} className="relative cursor-pointer">
              <TableCell>
                <RunStatusBadge status={run.status} />
              </TableCell>
              {agentNames ? (
                <TableCell className="text-[13px]">
                  <span className="inline-flex items-center gap-2">
                    <AgentAvatar id={run.agentId} name={agentNames.get(run.agentId) ?? t("agent")} size="xs" />
                    <span className="truncate">{agentNames.get(run.agentId) ?? t("agent")}</span>
                  </span>
                </TableCell>
              ) : null}
              <TableCell className="text-[13px]">{t(`trigger.${run.invocationSource}`)}</TableCell>
              <TableCell className="text-[13px] tabular-nums text-muted-foreground">
                <Link href={`${agentsRoot}/${run.agentId}/runs/${run.id}`} className="hover:underline after:absolute after:inset-0 after:content-['']">
                  {run.startedAt ? formatDateTime(run.startedAt) : "–"}
                </Link>
              </TableCell>
              <TableCell className="text-[13px] tabular-nums">{duration(run)}</TableCell>
              <TableCell className="text-right text-[13px] tabular-nums">{run.effects?.comments ?? 0}</TableCell>
              {/* The ledger's amount, in the one money format: a run must not read as "$0.01" on its card and "1¢" in this row,
                  and what the product charges against a budget is what it should show. A run with no cost event is not a zero-cost run. */}
              {showCost ? <TableCell className="text-right text-[13px] tabular-nums">{run.billedCents !== null && !subscription(run) ? formatMoney(run.billedCents) : "–"}</TableCell> : null}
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
