"use client";

import { useState } from "react";
import { Gauge, RefreshCw, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { TASK_STATUSES, type StatusCard, type TaskStatus } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Checkbox, IconButton, Input } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useArchiveStatusCard, useCreateStatusCard, useRefreshStatusCard, useStatusCards } from "@/lib/api/status-cards";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";

const EMPTY_QUERY = { statuses: [] as TaskStatus[], assigneeId: null, projectId: null, goalId: null, labelIds: [], blockedOnly: false };

/**
 * Cards that watch some work and say what changed.
 *
 * A card works with no model: the query, the count and the list of changes are all plain reads. Only the
 * written summary needs one, and its absence is a card without prose rather than a card that does not work.
 */
export function StatusPage({ embedded = false }: { embedded?: boolean | undefined }) {
  const company = useCompany();
  const t = useTranslations("status");
  const cards = useStatusCards(company.id);
  const create = useCreateStatusCard(company.id);
  const [title, setTitle] = useState("");
  const [blockedOnly, setBlockedOnly] = useState(false);
  const [statuses, setStatuses] = useState<TaskStatus[]>([]);

  const toggleStatus = (status: TaskStatus) => setStatuses((current) => (current.includes(status) ? current.filter((s) => s !== status) : [...current, status]));

  const Frame = embedded ? EmbeddedFrame : PageContainer;
  return (
    <Frame>
      {embedded ? null : <PageHeader title={t("title")} />}
      <Card>
        <CardContent className="p-[21px]">
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!title.trim() || create.isPending) return;
              create.mutate(
                { title: title.trim(), interestPrompt: "", query: { ...EMPTY_QUERY, statuses, blockedOnly } },
                {
                  onSuccess: () => {
                    setTitle("");
                    setStatuses([]);
                    setBlockedOnly(false);
                    toast.success(t("created"));
                  },
                },
              );
            }}
          >
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("titlePlaceholder")} aria-label={t("cardTitle")} maxLength={120} />
            <div className="flex flex-wrap items-center gap-3">
              {TASK_STATUSES.map((status) => (
                <label key={status} className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  <Checkbox checked={statuses.includes(status)} onCheckedChange={() => toggleStatus(status)} aria-label={t(`status.${status}`)} />
                  {t(`status.${status}`)}
                </label>
              ))}
              <label className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                <Checkbox checked={blockedOnly} onCheckedChange={(value) => setBlockedOnly(value === true)} aria-label={t("blockedOnly")} />
                {t("blockedOnly")}
              </label>
              <div className="flex-1" />
              <Button type="submit" variant="outline" size="sm" disabled={!title.trim() || create.isPending}>
                {t("watch")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
      {cards.isPending ? (
        <CardSkeleton />
      ) : cards.error ? (
        <ErrorState error={cards.error} onRetry={() => void cards.refetch()} />
      ) : cards.data.items.length === 0 ? (
        <EmptyState icon={Gauge} title={t("empty")} description={t("emptyHint")} />
      ) : (
        <div className="flex flex-col gap-4">
          {cards.data.items.map((card) => (
            <CardRow key={card.id} card={card} />
          ))}
        </div>
      )}
    </Frame>
  );
}

function CardRow({ card }: { card: StatusCard }) {
  const company = useCompany();
  const t = useTranslations("status");
  const refresh = useRefreshStatusCard(company.id);
  const archive = useArchiveStatusCard(company.id);
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-[21px]">
        <div className="flex items-center gap-3">
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{card.title}</span>
          <Badge variant="neutral">{t("watching", { count: card.matchCount })}</Badge>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5"
            disabled={refresh.isPending}
            onClick={() => refresh.mutate(card.id, { onSuccess: (result) => toast.success(result.changed === 0 ? t("nothingMoved") : t("moved", { count: result.changed })) })}
          >
            <RefreshCw className="size-3.5" />
            {t("refresh")}
          </Button>
          <IconButton aria-label={t("stopWatching", { title: card.title })} disabled={archive.isPending} onClick={() => archive.mutate(card.id)}>
            <X />
          </IconButton>
        </div>
        {/* The prose when a model wrote some, and no empty frame when none did. */}
        {card.summary ? (
          <p data-testid="card-summary" className="whitespace-pre-wrap text-[13px] leading-[19px] text-foreground">
            {card.summary}
          </p>
        ) : null}
        {card.updates.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">{t("noChanges")}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {card.updates.slice(0, 8).map((update) => (
              <li key={update.id} className="flex items-center gap-2 text-[12px]">
                <Badge variant={update.changeKind === "left" ? "neutral" : update.changeKind === "joined" ? "success" : "info"}>{t(`change.${update.changeKind}`)}</Badge>
                {update.taskIdentifier ? (
                  <Link href={`/c/${company.slug}/tasks/${update.taskIdentifier}`} className="font-mono text-primary hover:underline">
                    {update.taskIdentifier}
                  </Link>
                ) : null}
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{update.detail}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function EmbeddedFrame({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-6">{children}</div>;
}
