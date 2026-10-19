"use client";

import { useCompanyBySlug } from "@/lib/api/companies";
import { useInbox } from "@/lib/api/inbox";
import { AppSidebar } from "@/components/app-sidebar";

/** Spec §8 "Inbox (with count)". The company comes from the provider's cached by-slug query; the count is the inbox length and refreshes with every task mutation. */
export function SidebarWithInbox({ slug }: { slug: string }) {
  const company = useCompanyBySlug(slug);
  const companyId = company.data?.id ?? "";
  const inbox = useInbox(companyId, { enabled: companyId !== "" });
  return <AppSidebar slug={slug} inboxCount={inbox.data?.items.length} />;
}
