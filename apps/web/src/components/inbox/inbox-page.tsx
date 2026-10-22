"use client";

import { Inbox as InboxIcon, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { InboxItem, InboxReason } from "@hindsight-os/shared";
import { Badge, Button, cn, IconButton, type BadgeProps } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useDismissInboxTask, useInbox } from "@/lib/api/inbox";
import { ActorChip } from "@/components/actor-chip";
import { BlockedPill } from "@/components/inbox/blocked-pill";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { DecisionList } from "@/components/inbox/decision-list";
import { TableSkeleton } from "@/components/page-skeleton";
import { PriorityBadge, TaskStatusBadge } from "@/components/task-status-badge";

/** Spec §6 and P2 order: what only the operator can clear, then review, then the operator's own tasks, then stalls the runtime is handling. Each group is a region named by its reason. */
const REASONS: readonly InboxReason[] = ["needs_you", "awaiting_review", "assigned_to_you", "waiting"];
const TONE: Record<InboxReason, BadgeProps["variant"]> = { needs_you: "destructive", awaiting_review: "warning", assigned_to_you: "info", waiting: "neutral" };

export function InboxPage() {
  const company = useCompany();
  const t = useTranslations("inbox");
  const inbox = useInbox(company.id);

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {inbox.isPending ? (
        <TableSkeleton rows={3} />
      ) : inbox.error ? (
        <ErrorState error={inbox.error} onRetry={() => void inbox.refetch()} />
      ) : inbox.data.items.length === 0 && inbox.data.decisions.length === 0 ? (
        <EmptyState
          icon={InboxIcon}
          title={t("empty")}
          description={t("emptyHint")}
          action={
            <Button variant="outline" asChild>
              <Link href={`/c/${company.slug}/tasks`}>{t("goToTasks")}</Link>
            </Button>
          }
        />
      ) : (
        <>
          {/* What needs one answer comes first; the four reason groups are the tasks behind it. */}
          <DecisionList decisions={inbox.data.decisions} companyId={company.id} slug={company.slug} />
          {REASONS.map((reason) => (
            <ReasonGroup key={reason} reason={reason} items={stoppedLongestFirst(inbox.data.items.filter((item) => item.reason === reason))} slug={company.slug} companyId={company.id} />
          ))}
        </>
      )}
    </PageContainer>
  );
}

/**
 * Longest-stopped first, which is the whole reason the age is on the row.
 *
 * An operator with six stalls wants the one that has been sitting for three days, not the one from nine minutes
 * ago, and before this the order was whatever the server returned. A task that is not stopped at all sorts after
 * every stopped one rather than being mixed in by an age it does not have.
 */
function stoppedLongestFirst(items: InboxItem[]): InboxItem[] {
  return [...items].sort((a, b) => {
    const since = (item: InboxItem) => (item.task.blockedReason ? new Date(item.task.blockedReason.since).getTime() : Number.POSITIVE_INFINITY);
    return since(a) - since(b);
  });
}

function ReasonGroup({ reason, items, slug, companyId }: { reason: InboxReason; items: InboxItem[]; slug: string; companyId: string }) {
  const t = useTranslations("inbox");
  if (items.length === 0) return null;
  const headingId = `inbox-${reason}`;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <h2 id={headingId} className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
          {t(`reason.${reason}`)}
        </h2>
        <span className="text-[11px] tabular-nums text-muted-foreground">{items.length}</span>
      </div>
      <ul className="flex flex-col overflow-hidden rounded-[16px] border border-border bg-card">
        {items.map((item) => (
          <InboxRow key={item.task.id} item={item} slug={slug} companyId={companyId} />
        ))}
      </ul>
    </section>
  );
}

/**
 * Unread rows carry a dot, a bolder title, and the "Unread" text for assistive tech; every row can be dismissed.
 *
 * A stopped task carries a pill and its age rather than its sentence. The sentence has not gone anywhere — it is
 * on the task, pinned in the action strip — and a list of forty of them was a list nobody scanned.
 */
function InboxRow({ item, slug, companyId }: { item: InboxItem; slug: string; companyId: string }) {
  const t = useTranslations("inbox");
  const dismiss = useDismissInboxTask(companyId);
  const { task, reason, unread } = item;
  return (
    <li data-unread={unread} className={cn("flex items-center gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0", unread && "bg-primary/5")}>
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", unread ? "bg-primary" : "bg-transparent")} />
      {unread ? <span className="sr-only">{t("unread")}</span> : null}
      <Badge variant={TONE[reason]}>{t(`reason.${reason}`)}</Badge>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <Link href={`/c/${slug}/tasks/${task.identifier}`} className="flex min-w-0 items-baseline gap-3 hover:underline">
          <span className="font-mono text-[12px] text-muted-foreground">{task.identifier}</span>
          <span className={cn("min-w-0 flex-1 truncate text-[13px] text-foreground", unread ? "font-semibold" : "font-medium")}>{task.title}</span>
        </Link>

      </span>
      {/* The kind and the age, where the full sentence used to be: a row is scanned, a task is read. */}
      <BlockedPill reason={task.blockedReason} />
      <PriorityBadge priority={task.priority} />
      <TaskStatusBadge status={task.status} />
      <ActorChip actor={task.assignee} companyId={companyId} />
      <IconButton
        aria-label={t("dismiss", { identifier: task.identifier })}
        disabled={dismiss.isPending}
        onClick={() => dismiss.mutate(task.id, { onSuccess: () => toast.success(t("dismissed", { identifier: task.identifier })) })}
      >
        <X />
      </IconButton>
    </li>
  );
}
