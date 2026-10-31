"use client";

import { useState } from "react";
import { Download, History, ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { AGENT_ACTION_RESULTS, type AgentAction, type AgentActionResultFilter } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { fetchAllAgentActions, useAgentActions, useTimeline, useWriteNote, type AgentActionFilters } from "@/lib/api/audit";
import { AgentActionSentence, useAgentActionText, useOnBehalfOf } from "@/components/audit/agent-action-sentence";
import { useCompany } from "@/components/company-context";
import { useAgentLabel } from "@/components/actor-chip";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

/**
 * One chronological feed across tasks, runs, approvals, hires and notes.
 *
 * Paged with a timestamp cursor rather than an offset, which is what makes reading it while work happens
 * safe: an action arriving between pages cannot show one row twice and hide another.
 */
export function TimelineTab() {
  const company = useCompany();
  const t = useTranslations("timeline");
  const timeline = useTimeline(company.id);
  const note = useWriteNote(company.id);
  const [body, setBody] = useState("");

  if (timeline.isPending) return <TableSkeleton rows={4} />;
  if (timeline.error) return <ErrorState error={timeline.error} onRetry={() => void timeline.refetch()} />;
  const items = timeline.data.pages.flatMap((page) => page.items);

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="p-[21px]">
          <form
            className="flex items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!body.trim() || note.isPending) return;
              note.mutate(body.trim(), { onSuccess: () => { setBody(""); toast.success(t("noted")); } });
            }}
          >
            <Input value={body} onChange={(e) => setBody(e.target.value)} placeholder={t("notePlaceholder")} maxLength={5000} aria-label={t("note")} />
            <Button type="submit" variant="outline" disabled={!body.trim() || note.isPending}>
              {t("addNote")}
            </Button>
          </form>
        </CardContent>
      </Card>
      {items.length === 0 ? (
        <EmptyState icon={History} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <Card>
          <CardContent className="flex flex-col divide-y divide-border/40 p-0">
            {items.map((entry) => (
              <div key={`${entry.kind}-${entry.id}`} className="flex items-start gap-3 px-[21px] py-2.5">
                <span className="w-[112px] shrink-0 font-mono text-[12px] tabular-nums text-muted-foreground">{new Date(entry.at).toLocaleString()}</span>
                <Badge variant="neutral">{t(`kind.${entry.kind}`)}</Badge>
                <span className="min-w-0 flex-1 text-[13px] text-foreground">
                  {entry.href ? (
                    <Link href={`/c/${company.slug}/${entry.href}`} className="hover:underline">
                      {entry.summary}
                    </Link>
                  ) : (
                    entry.summary
                  )}
                </span>
                {entry.actorName ? <span className="shrink-0 text-[12px] text-muted-foreground">{entry.actorName}</span> : null}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {timeline.hasNextPage ? (
        <Button variant="outline" onClick={() => void timeline.fetchNextPage()} disabled={timeline.isFetchingNextPage}>
          {timeline.isFetchingNextPage ? t("loading") : t("more")}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * What agents did, with the refusals one click away.
 *
 * The filter is the reason this surface is worth having: an agent repeatedly trying something it is not
 * allowed to do is the signal, and a log where it sits among ten thousand successes hides it.
 */
export function AgentActionsTab() {
  const company = useCompany();
  const t = useTranslations("audit");
  const [result, setResult] = useState<AgentActionResultFilter>("all");
  const [agentId, setAgentId] = useState<string | null>(null);
  const [fromDay, setFromDay] = useState("");
  const [toDay, setToDay] = useState("");
  const [saving, setSaving] = useState(false);
  const filters: AgentActionFilters = {
    result,
    ...(agentId ? { agentId } : {}),
    // A day is the reader's own day: from its first instant, to the first instant of the day after `to`.
    ...(fromDay ? { from: startOfDay(fromDay, 0) } : {}),
    ...(toDay ? { to: startOfDay(toDay, 1) } : {}),
  };
  const actions = useAgentActions(company.id, filters);
  const agents = useAgents(company.id);
  // The log holds the agents of every team, so the label names the team when there is more than one.
  const agentLabel = useAgentLabel(company.id, { withTeam: true });
  const items = actions.data?.pages.flatMap((page) => page.items) ?? [];
  const behalfOf = useOnBehalfOf(company.id, items);
  const textOf = useAgentActionText();
  const nameOf = (action: AgentAction) => agentLabel({ id: action.agentId, name: action.agentName }) ?? action.agentName;

  const download = async () => {
    setSaving(true);
    try {
      const rows = await fetchAllAgentActions(company.id, filters);
      const header = [t("csv.when"), t("csv.agent"), t("csv.what"), t("csv.result"), t("csv.behalf"), t("csv.task"), t("csv.run")];
      const body = rows.map((action) => [action.createdAt, nameOf(action), textOf(action, nameOf(action)), action.result === "allowed" ? t("allowed") : t("refused"), behalfOf(action.onBehalfOf), action.taskIdentifier, action.runId]);
      const url = URL.createObjectURL(new Blob([[header, ...body].map(csvRow).join("\n")], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "agent-actions.csv";
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("downloadFailed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {AGENT_ACTION_RESULTS.map((candidate) => (
          <Button key={candidate} variant={candidate === result ? "secondary" : "ghost"} size="sm" onClick={() => setResult(candidate)} aria-pressed={candidate === result}>
            {t(`filter.${candidate}`)}
          </Button>
        ))}
        <Select value={agentId ?? ANY} onValueChange={(value) => setAgentId(value === ANY ? null : value)}>
          <SelectTrigger aria-label={t("filterAgent")} className="h-8 w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t("anyAgent")}</SelectItem>
            {(agents.data ?? []).map((agent) => (
              <SelectItem key={agent.id} value={agent.id}>
                {agent.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input type="date" aria-label={t("from")} value={fromDay} onChange={(event) => setFromDay(event.target.value)} className="h-8 w-36" />
        <Input type="date" aria-label={t("to")} value={toDay} onChange={(event) => setToDay(event.target.value)} className="h-8 w-36" />
        <div className="flex-1" />
        <Button variant="outline" size="sm" onClick={() => void download()} disabled={saving}>
          <Download className="size-3.5" />
          {t("download")}
        </Button>
      </div>
      {actions.isPending ? (
        <TableSkeleton rows={4} />
      ) : actions.error ? (
        <ErrorState error={actions.error} onRetry={() => void actions.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={ShieldAlert} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <Card>
          <CardContent className="flex flex-col divide-y divide-border/40 p-0">
            {items.map((action) => {
              const behalf = behalfOf(action.onBehalfOf);
              return (
                <div key={action.id} className="flex items-center gap-3 px-[21px] py-2.5">
                  <span className="w-[112px] shrink-0 font-mono text-[12px] tabular-nums text-muted-foreground">{new Date(action.createdAt).toLocaleString()}</span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <AgentActionSentence action={action} agent={nameOf(action)} slug={company.slug} />
                    {behalf ? (
                      <span data-testid="agent-action-behalf" className="truncate text-[12px] text-muted-foreground">
                        {t("onBehalfOf", { who: behalf })}
                      </span>
                    ) : null}
                  </span>
                  {action.runId ? (
                    <Link href={`/c/${company.slug}/agents/${action.agentId}/runs/${action.runId}`} className="shrink-0 text-[12px] text-primary hover:underline">
                      {t("viewRun")}
                    </Link>
                  ) : null}
                  <Badge variant={action.result === "allowed" ? "neutral" : "destructive"}>{action.result === "allowed" ? t("allowed") : t("refused")}</Badge>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}
      {actions.hasNextPage ? (
        <Button variant="outline" onClick={() => void actions.fetchNextPage()} disabled={actions.isFetchingNextPage}>
          {actions.isFetchingNextPage ? t("loading") : t("more")}
        </Button>
      ) : null}
    </div>
  );
}

const ANY = "any";

/** The first instant of a reader's local day, `days` after the given date, as an ISO instant. */
function startOfDay(day: string, days: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + days).toISOString();
}

/** A CSV cell, safe in a spreadsheet: a leading =, +, -, @, tab or return reads as text, not as a formula. */
function csvRow(values: readonly unknown[]): string {
  return values
    .map((value) => {
      const text = value === null || value === undefined ? "" : String(value);
      const defused = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
      return `"${defused.replace(/"/g, '""')}"`;
    })
    .join(",");
}
