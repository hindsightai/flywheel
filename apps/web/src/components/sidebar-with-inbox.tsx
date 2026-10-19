"use client";

import { useCompanyBySlug } from "@/lib/api/companies";
import { useInbox } from "@/lib/api/inbox";
import { AppSidebar } from "@/components/app-sidebar";

/** Spec §8 "Inbox (with count)", P0: the count is the unread items plus (P3) the decisions waiting for an answer, and it refreshes with every task mutation and every read mark. */
export function SidebarWithInbox({ slug }: { slug: string }) {
  const company = useCompanyBySlug(slug);
  const companyId = company.data?.id ?? "";
  const inbox = useInbox(companyId, { enabled: companyId !== "" });
  const count = inbox.data ? inbox.data.unreadCount + inbox.data.decisions.length : undefined;
  return <AppSidebar slug={slug} inboxCount={count} />;
}
