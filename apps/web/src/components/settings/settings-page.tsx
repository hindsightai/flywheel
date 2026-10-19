"use client";

import { useTranslations } from "next-intl";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { DocumentsPanel } from "@/components/documents/documents-panel";
import { CompanyForm } from "@/components/settings/company-form";
import { DeleteCompanyCard } from "@/components/settings/delete-company-card";
import { DispositionForm } from "@/components/settings/disposition-form";
import { MemoryCard } from "@/components/settings/memory-card";

/**
 * The company comes from the provider's by-slug query, which usePatchCompany updates. Each form is keyed on the fields
 * it edits, so saving one card resets that card and leaves the other card's unsaved draft alone.
 */
export function SettingsPage() {
  const company = useCompany();
  const t = useTranslations("settings");
  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <CompanyForm key={`company-${JSON.stringify([company.name, company.description, company.mission])}`} company={company} />
      <DispositionForm key={`disposition-${JSON.stringify(company.settings.disposition)}`} company={company} />
      <MemoryCard company={company} />
      <DocumentsPanel ownerKind="company" ownerId={company.id} heading={t("documents.heading")} />
      <DeleteCompanyCard company={company} />
    </PageContainer>
  );
}
