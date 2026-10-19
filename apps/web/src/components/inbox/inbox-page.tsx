"use client";

import { Inbox as InboxIcon, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { InboxHire, InboxItem, InboxReason } from "@hindsight-os/shared";
import { Avatar, Badge, Button, cn, IconButton, type BadgeProps } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useApproveHire, useDeclineHire, useDismissInboxTask, useInbox } from "@/lib/api/inbox";
import { ActorChip } from "@/components/actor-chip";
import { BlockedReasonLine } from "@/components/blocked-reason";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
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
      ) : inbox.data.items.length === 0 && inbox.data.hires.length === 0 ? (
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
          {/* A hire an agent asked for is the one thing in here that cannot move without the operator, so it leads. */}
          <HiresGroup hires={inbox.data.hires} companyId={company.id} />
          {REASONS.map((reason) => (
            <ReasonGroup key={reason} reason={reason} items={inbox.data.items.filter((item) => item.reason === reason)} slug={company.slug} companyId={company.id} />
          ))}
        </>
      )}
    </PageContainer>
  );
}

function HiresGroup({ hires, companyId }: { hires: InboxHire[]; companyId: string }) {
  const t = useTranslations("inbox");
  if (hires.length === 0) return null;
  return (
    <section aria-labelledby="inbox-hires" className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <h2 id="inbox-hires" className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
          {t("hires")}
        </h2>
        <span className="text-[11px] tabular-nums text-muted-foreground">{hires.length}</span>
      </div>
      <ul className="flex flex-col overflow-hidden rounded-[16px] border border-border bg-card">
        {hires.map((hire) => (
          <HireRow key={hire.agent.id} hire={hire} companyId={companyId} />
        ))}
      </ul>
    </section>
  );
}

/** One question, two buttons, and everything the answer needs: who the hire is, who asked for it, and the charter it was given. */
function HireRow({ hire, companyId }: { hire: InboxHire; companyId: string }) {
  const t = useTranslations("inbox");
  const approve = useApproveHire(companyId);
  const decline = useDeclineHire(companyId);
  const { agent, requestedBy } = hire;
  const busy = approve.isPending || decline.isPending;
  const answer = (mutation: typeof approve, message: "approved" | "declined") =>
    mutation.mutate(agent.id, { onSuccess: () => toast.success(t(message, { name: agent.name })) });
  return (
    <li className="flex items-center gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0">
      <Avatar name={agent.name} size="sm" />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-[13px] font-medium text-foreground">
          {requestedBy ? t("hireLine", { requester: requestedBy.name, name: agent.name, title: agent.title }) : t("hireLineNoRequester", { name: agent.name, title: agent.title })}
        </span>
        {agent.charter ? <span className="line-clamp-2 text-[12px] leading-[18px] text-muted-foreground">{agent.charter}</span> : null}
      </span>
      <Button variant="outline" disabled={busy} onClick={() => answer(approve, "approved")}>
        {t("approve")}
      </Button>
      <Button variant="ghost" disabled={busy} onClick={() => answer(decline, "declined")}>
        {t("decline")}
      </Button>
    </li>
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
        {items.map((item) => (
          <InboxRow key={item.task.id} item={item} slug={slug} companyId={companyId} />
        ))}
      </ul>
    </section>
  );
}

/** Unread rows carry a dot, a bolder title, and the "Unread" text for assistive tech; every row can be dismissed; a stalled task carries its sentence under the title. */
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
        <BlockedReasonLine reason={task.blockedReason} />
      </span>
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
