"use client";

import { useCompanyBySlug } from "@/lib/api/companies";
import { useInbox } from "@/lib/api/inbox";
import { AppSidebar } from "@/components/app-sidebar";

/** Spec §8 "Inbox (with count)", P0: the count is the number of unread items and refreshes with every task mutation and every read mark. */
export function SidebarWithInbox({ slug }: { slug: string }) {
  const company = useCompanyBySlug(slug);
  const companyId = company.data?.id ?? "";
  const inbox = useInbox(companyId, { enabled: companyId !== "" });
  return <AppSidebar slug={slug} inboxCount={inbox.data?.unreadCount} />;
}
