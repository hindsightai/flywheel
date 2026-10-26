"use client";

import { useMemo, useState } from "react";
import { Inbox as InboxIcon, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { INBOX_VIEWS, type InboxItem, type InboxReason, type InboxView } from "@hindsight-os/shared";
import { Badge, Button, cn, IconButton, RelativeTime, SectionLabel, TaskStatusGlyph, Toolbar, type BadgeProps } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { useSearchParams } from "next/navigation";
import { useDismissInboxTask, useInbox, useSidebarBadges } from "@/lib/api/inbox";
import { renderBlockedSentence } from "@/lib/blocked-reason";
import { ActorMark, useActorLabel } from "@/components/actor-chip";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { ApprovalsPage } from "@/components/approvals/approvals-page";
import { useCompany } from "@/components/company-context";
import { DecisionsPage } from "@/components/decisions/decisions-page";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { BlockedPill } from "@/components/inbox/blocked-pill";
import { DecisionList } from "@/components/inbox/decision-list";
import { TableSkeleton } from "@/components/page-skeleton";

/** Spec §6 and P2 order: what only the operator can clear, then review, then the operator's own tasks, then stalls the runtime is handling. Each group is a region named by its reason. */
const REASONS: readonly InboxReason[] = ["needs_you", "awaiting_review", "assigned_to_you", "waiting"];
const TONE: Record<InboxReason, BadgeProps["variant"]> = { needs_you: "destructive", awaiting_review: "warning", assigned_to_you: "info", waiting: "neutral" };

/** The server's five views plus the two pages that fold into the inbox as tabs (P9 W8). */
type Tab = InboxView | "approvals" | "decisions";
const TABS: readonly Tab[] = ["mine", "recent", "unread", "blocked", "approvals", "decisions", "all"];

/**
 * Seven tabs, one list.
 *
 * The view is a query parameter rather than component state, so a tab survives a reload and can be linked
 * to — "look at the blocked tab" is a thing one person says to another, and a tab that forgets itself makes
 * that sentence useless. Approvals and decisions have their own pages still; here they are the two tabs an
 * operator opens all day without leaving the one place that says what needs them.
 */
export function InboxPage() {
  const company = useCompany();
  const t = useTranslations("inbox");
  const search = useSearchParams();
  const pathname = usePathname();
  const requested = search?.get("view") ?? null;
  const tab: Tab = TABS.includes(requested as Tab) ? (requested as Tab) : "all";
  const view: InboxView = INBOX_VIEWS.includes(tab as InboxView) ? (tab as InboxView) : "all";
  const inbox = useInbox(company.id, { view, enabled: tab !== "approvals" && tab !== "decisions" });
  const badges = useSidebarBadges(company.id);
  const [q, setQ] = useState("");

  /**
   * Counts on the tabs worth scanning, and only once they are known. A number beside `all` would just be the size
   * of the page they are already looking at. Nothing is rendered while the badges are still loading.
   */
  const counts: Partial<Record<Tab, number>> = badges.data ? { blocked: badges.data.blocked, unread: badges.data.inbox - badges.data.decisions, approvals: badges.data.approvals, decisions: badges.data.decisions } : {};

  const needle = q.trim().toLowerCase();
  const items = useMemo(() => {
    const all = inbox.data?.items ?? [];
    if (!needle) return all;
    return all.filter((item) => item.task.title.toLowerCase().includes(needle) || item.task.identifier.toLowerCase().includes(needle));
  }, [inbox.data, needle]);

  return (
    <PageContainer>
      <PageHeader title={t("title")} />
      <nav aria-label={t("views")} className="-mt-2 flex items-center gap-1 overflow-x-auto border-b border-border">
        {TABS.map((candidate) => (
          <Link
            key={candidate}
            href={`${pathname}${candidate === "all" ? "" : `?view=${candidate}`}`}
            aria-current={candidate === tab ? "page" : undefined}
            className={cn(
              "-mb-px shrink-0 border-b-2 px-3 py-2 text-[13px] transition-colors",
              candidate === tab ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`view.${candidate}`)}
            {counts[candidate] ? <span className="ml-1.5 tabular-nums text-muted-foreground">{counts[candidate]}</span> : null}
          </Link>
        ))}
      </nav>
      {tab === "approvals" ? (
        <ApprovalsPage embedded />
      ) : tab === "decisions" ? (
        <DecisionsPage embedded />
      ) : (
        <>
          <Toolbar>
            <Toolbar.Search aria-label={t("search")} placeholder={t("searchPlaceholder")} value={q} onChange={(event) => setQ(event.target.value)} />
          </Toolbar>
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
                <ReasonGroup key={reason} reason={reason} items={stoppedLongestFirst(items.filter((item) => item.reason === reason))} slug={company.slug} companyId={company.id} />
              ))}
              {needle && items.length === 0 ? <p className="text-[13px] text-muted-foreground">{t("noMatch", { query: q.trim() })}</p> : null}
            </>
          )}
        </>
      )}
    </PageContainer>
  );
}

/**
 * Longest-stopped first, which is the whole reason the age is on the row. A task that is not stopped at all sorts
 * after every stopped one rather than being mixed in by an age it does not have.
 *
 * `waitingSince` counts as a stop. A task nobody has answered is stopped on the person reading this list, and it
 * sorted last before this, because it carries no blocked reason.
 */
function stoppedLongestFirst(items: InboxItem[]): InboxItem[] {
  return [...items].sort((a, b) => {
    // What is holding other work up comes first, whatever its age. A row with four tasks behind it is the one
    // to answer now, and an older row with nothing behind it is not.
    if (a.stoppedBehind !== b.stoppedBehind) return b.stoppedBehind - a.stoppedBehind;
    const since = (item: InboxItem) => {
      const at = item.waitingSince ?? item.task.blockedReason?.since;
      return at ? new Date(at).getTime() : Number.POSITIVE_INFINITY;
    };
    return since(a) - since(b);
  });
}

function ReasonGroup({ reason, items, slug, companyId }: { reason: InboxReason; items: InboxItem[]; slug: string; companyId: string }) {
  const t = useTranslations("inbox");
  if (items.length === 0) return null;
  const headingId = `inbox-${reason}`;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <SectionLabel id={headingId} count={items.length}>
        {t(`reason.${reason}`)}
      </SectionLabel>
      <ul className="flex flex-col divide-y divide-border/60 rounded-lg border border-border bg-card">
        {items.map((item) => (
          <InboxRow key={item.task.id} item={item} slug={slug} companyId={companyId} reason={reason} />
        ))}
      </ul>
    </section>
  );
}

/**
 * P9 W8, one row: the glyph, the title, one pill for the reason, the kind and age of a stop, the assignee's mark,
 * the identifier, when it moved, and the ×. The whole row is the link; the stop's sentence is the row's title and
 * lives on the task. Unread rows carry a dot, a bolder title, and "Unread" for assistive tech.
 */
function InboxRow({ item, slug, companyId, reason }: { item: InboxItem; slug: string; companyId: string; reason: InboxReason }) {
  const t = useTranslations("inbox");
  const ts = useTranslations("tasks.status");
  const dismiss = useDismissInboxTask(companyId);
  const label = useActorLabel(companyId);
  const { task, unread, stoppedBehind, waitingSince } = item;
  const assignee = label(task.assignee);
  return (
    <li data-unread={unread} className={cn("flex h-10 items-center gap-2 pr-2", unread && "bg-primary/5")}>
      <Link
        href={`/c/${slug}/tasks/${task.identifier}`}
        title={task.blockedReason ? renderBlockedSentence(task.blockedReason) : task.title}
        className="flex h-full min-w-0 flex-1 items-center gap-2.5 px-3 text-[13px] transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/40"
      >
        <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", unread ? "bg-primary" : "bg-transparent")} />
        <TaskStatusGlyph status={task.status} label={ts(task.status)} />
        <span className={cn("min-w-0 flex-1 truncate text-foreground", unread ? "font-semibold" : "font-medium")}>{task.title}</span>
        {/* After the title, so the row's accessible name starts with what it is about. */}
        {unread ? <span className="sr-only">{t("unread")}</span> : null}
        <Badge variant={TONE[reason]}>{t(`reason.${reason}`)}</Badge>
        {/*
         * What is stopped behind this row.
         *
         * Without it the Boss cannot tell a question he can answer next week from the one that has halted the
         * company. One row read "Print, cut, fold, and inspect the numbered proof" for six hours, and four tasks
         * waited on it with nothing else to run.
         */}
        {stoppedBehind > 0 ? (
          <Badge variant="destructive" title={t("stopsTitle", { count: stoppedBehind })}>
            {t("stops", { count: stoppedBehind })}
          </Badge>
        ) : null}
        <BlockedPill reason={task.blockedReason} />
        {task.assignee && assignee ? <ActorMark actor={task.assignee} name={assignee} size="xs" /> : null}
        <span className="w-[72px] shrink-0 text-right font-mono text-[11px] text-muted-foreground">{task.identifier}</span>
        {/*
         * The age is how long this has waited on the reader, not when the task last moved. Answering used to reset
         * it, so a question held for six hours read "1m" the moment the person replied.
         */}
        <RelativeTime at={waitingSince ?? task.updatedAt} className={cn("w-9 shrink-0 text-right text-[11px]", waitingSince ? "font-medium text-foreground" : "text-muted-foreground")} />
      </Link>
      <IconButton aria-label={t("dismiss", { identifier: task.identifier })} disabled={dismiss.isPending} onClick={() => dismiss.mutate(task.id, { onSuccess: () => toast.success(t("dismissed", { identifier: task.identifier })) })}>
        <X />
      </IconButton>
    </li>
  );
}
