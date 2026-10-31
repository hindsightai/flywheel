"use client";

import { useState } from "react";
import { Download, History, ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { AGENT_ACTION_RESULTS, type AgentActionResultFilter } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Input } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { agentActionsCsvHref, useAgentActions, useTimeline, useWriteNote } from "@/lib/api/audit";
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
  const actions = useAgentActions(company.id, result);
  // The log holds the agents of every team, so the label names the team when there is more than one.
  const agentLabel = useAgentLabel(company.id, { withTeam: true });
  const items = actions.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        {AGENT_ACTION_RESULTS.map((candidate) => (
          <Button key={candidate} variant={candidate === result ? "secondary" : "ghost"} size="sm" onClick={() => setResult(candidate)} aria-pressed={candidate === result}>
            {t(`filter.${candidate}`)}
          </Button>
        ))}
        <div className="flex-1" />
        {/* A plain link: the browser saves the file, and the page never holds ten thousand rows twice. */}
        <Button variant="outline" size="sm" asChild>
          <a href={agentActionsCsvHref(company.id)} download>
            <Download className="size-3.5" />
            {t("download")}
          </a>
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
            {items.map((action) => (
              <div key={action.id} className="flex items-center gap-3 px-[21px] py-2.5">
                <span className="w-[112px] shrink-0 font-mono text-[12px] tabular-nums text-muted-foreground">{new Date(action.createdAt).toLocaleString()}</span>
                <span className="w-[120px] shrink-0 truncate text-[13px] text-foreground">{agentLabel({ id: action.agentId, name: action.agentName })}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-muted-foreground">{action.action}</span>
                {action.taskIdentifier ? (
                  <Link href={`/c/${company.slug}/tasks/${action.taskIdentifier}`} className="shrink-0 font-mono text-[12px] text-primary hover:underline">
                    {action.taskIdentifier}
                  </Link>
                ) : null}
                <Badge variant={action.result === "allowed" ? "neutral" : "destructive"}>{action.result}</Badge>
              </div>
            ))}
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
