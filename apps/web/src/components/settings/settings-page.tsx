"use client";

import { useTranslations } from "next-intl";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { BudgetSection } from "@/components/budgets/budget-section";
import { CompanyForm } from "@/components/settings/company-form";
import { DeleteCompanyCard } from "@/components/settings/delete-company-card";
import { TeamRules } from "@/components/teams/team-rules";

/**
 * The company comes from the provider's by-slug query, which usePatchCompany updates. The form is keyed on the fields
 * it edits, so a save resets it while any other refresh of the company leaves an unsaved draft alone.
 * Memory internals (bank, stats, disposition) are provisioned and kept in sync by the server and never shown here.
 * The browser limits have their own page at /settings/browsers. The organization's documents live with its work.
 */
export function SettingsPage() {
  const company = useCompany();
  const t = useTranslations("settings");
  return (
    <PageContainer>
      <PageHeader title={t("title")} />
      <CompanyForm key={`company-${JSON.stringify([company.name, company.description, company.pacing])}`} company={company} />
      {/* The company scope: the one limit that covers everything, wherever the spending happens. */}
      <BudgetSection companyId={company.id} scopeKind="company" scopeId={company.id} />
      {/* The rules that hold for every team. A team's settings show them and link here. */}
      <TeamRules functions={[]} scope="organization" />
      <DeleteCompanyCard company={company} />
    </PageContainer>
  );
}
