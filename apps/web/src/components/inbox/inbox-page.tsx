"use client";

import { Inbox as InboxIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { InboxItem, InboxReason } from "@hindsight-os/shared";
import { Badge, Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useInbox } from "@/lib/api/inbox";
import { ActorChip } from "@/components/actor-chip";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { PriorityBadge, TaskStatusBadge } from "@/components/task-status-badge";

/** Spec §6 order: review first. Each group is a region named by its reason. */
const REASONS: readonly InboxReason[] = ["awaiting_review", "assigned_to_you"];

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
      ) : inbox.data.items.length === 0 ? (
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
        REASONS.map((reason) => <ReasonGroup key={reason} reason={reason} items={inbox.data.items.filter((item) => item.reason === reason)} slug={company.slug} companyId={company.id} />)
      )}
    </PageContainer>
  );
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
        {items.map(({ task }) => (
          <li key={task.id} className="flex items-center gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0">
            <Badge variant={reason === "awaiting_review" ? "warning" : "info"}>{t(`reason.${reason}`)}</Badge>
            <Link href={`/c/${slug}/tasks/${task.identifier}`} className="font-mono text-[12px] text-muted-foreground hover:underline">
              {task.identifier}
            </Link>
            <Link href={`/c/${slug}/tasks/${task.identifier}`} className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground hover:underline">
              {task.title}
            </Link>
            <PriorityBadge priority={task.priority} />
            <TaskStatusBadge status={task.status} />
            <ActorChip actor={task.assignee} companyId={companyId} />
          </li>
        ))}
      </ul>
    </section>
  );
}
