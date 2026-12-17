"use client";

import { useTranslations } from "next-intl";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { BrowsersSection } from "@/components/settings/browsers-section";

/** The self-hosted browsers' cap, price and egress (P4b D5 to D7), on a settings page of their own. */
export function BrowsersPage() {
  const company = useCompany();
  const t = useTranslations("nav");
  return (
    <PageContainer>
      <PageHeader title={t("browsers")} />
      {/* Keyed on the settings, so a save resets the drafts. */}
      <BrowsersSection key={`browsers-${JSON.stringify(company.settings.browsers)}`} company={company} />
    </PageContainer>
  );
}
