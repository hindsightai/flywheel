"use client";

import { useCompanyBySlug } from "@/lib/api/companies";
import { useInbox } from "@/lib/api/inbox";
import { useLiveRuns } from "@/lib/api/runs";
import { AppSidebar } from "@/components/app-sidebar";

/** Spec §8 "Inbox (with count)", P0: the count is the unread items plus (P3) the decisions waiting for an answer, and it refreshes with every task mutation and every read mark. */
export function SidebarWithInbox({ slug }: { slug: string }) {
  const company = useCompanyBySlug(slug);
  const companyId = company.data?.id ?? "";
  const inbox = useInbox(companyId, { enabled: companyId !== "" });
  const count = inbox.data ? inbox.data.unreadCount + inbox.data.decisions.length : undefined;
  /**
   * The same query the Overview's live-run list uses, so the signal and the list can never disagree — and it
   * already backs itself off to 15 s while nothing is live, which is what makes a poll on every page acceptable.
   */
  const live = useLiveRuns(companyId, { enabled: companyId !== "" });
  return <AppSidebar slug={slug} inboxCount={count} runningCount={live.data?.items.length ?? 0} />;
}
