"use client";

import { useTranslations } from "next-intl";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { InvitesPanel } from "@/components/access/invites-panel";
import { JoinRequestsPanel } from "@/components/access/join-requests-panel";
import { MembersPanel } from "@/components/access/members-panel";

/** Members, invitations and requests on one page: they are three views of the same question. */
export function AccessPage() {
  const company = useCompany();
  const t = useTranslations("access");
  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <MembersPanel companyId={company.id} />
      <InvitesPanel companyId={company.id} />
      <JoinRequestsPanel companyId={company.id} />
    </PageContainer>
  );
}
