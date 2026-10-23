"use client";

import { useTranslations } from "next-intl";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { BudgetSection } from "@/components/budgets/budget-section";
import { DocumentsPanel } from "@/components/documents/documents-panel";
import { BrowsersSection } from "@/components/settings/browsers-section";
import { CompanyForm } from "@/components/settings/company-form";
import { DeleteCompanyCard } from "@/components/settings/delete-company-card";

/**
 * The company comes from the provider's by-slug query, which usePatchCompany updates. The form is keyed on the fields
 * it edits, so a save resets it while any other refresh of the company leaves an unsaved draft alone.
 * Memory internals (bank, stats, disposition) are provisioned and kept in sync by the server and never shown here.
 */
export function SettingsPage() {
  const company = useCompany();
  const t = useTranslations("settings");
  return (
    <PageContainer>
      <PageHeader title={t("title")} />
      <CompanyForm key={`company-${JSON.stringify([company.name, company.description, company.mission])}`} company={company} />
      {/* The company scope: the one limit that covers everything, wherever the spending happens. */}
      <BudgetSection companyId={company.id} scopeKind="company" scopeId={company.id} />
      {/* The self-hosted browsers' cap, price and egress (P4b D5–D7): keyed like the company form, so a save resets the drafts. */}
      <BrowsersSection key={`browsers-${JSON.stringify(company.settings.browsers)}`} company={company} />
      <DocumentsPanel ownerKind="company" ownerId={company.id} heading={t("documents.heading")} />
      <DeleteCompanyCard company={company} />
    </PageContainer>
  );
}
