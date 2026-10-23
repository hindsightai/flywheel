"use client";

import { useTranslations } from "next-intl";
import { Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { BudgetSection } from "@/components/budgets/budget-section";
import { DocumentsPanel } from "@/components/documents/documents-panel";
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
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href={`/c/${company.slug}/settings/export`}>{t("export")}</Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href={`/c/${company.slug}/settings/import`}>{t("import")}</Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href={`/c/${company.slug}/settings/plugins`}>{t("plugins")}</Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href={`/c/${company.slug}/settings/supervisor`}>{t("supervisor")}</Link>
            </Button>
          </div>
        }
      />
      <CompanyForm key={`company-${JSON.stringify([company.name, company.description, company.mission])}`} company={company} />
      {/* The company scope: the one limit that covers everything, wherever the spending happens. */}
      <BudgetSection companyId={company.id} scopeKind="company" scopeId={company.id} />
      <DocumentsPanel ownerKind="company" ownerId={company.id} heading={t("documents.heading")} />
      <DeleteCompanyCard company={company} />
    </PageContainer>
  );
}
