"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { Building2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Company } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { isApiError } from "@/lib/api/client";
import { useCompanyBySlug } from "@/lib/api/companies";
import { CreateCompanyDialog } from "@/components/create-company-dialog";
import { forgetLastCompany, rememberLastCompany } from "@/lib/last-company";
import { PageContainer } from "@/components/app-shell";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { PageSkeleton } from "@/components/page-skeleton";

export const CompanyContext = createContext<Company | null>(null);

/** The company when there is one; null outside a /c/[slug] route. For chrome that renders in both places. */
export function useCompanyMaybe(): Company | null {
  return useContext(CompanyContext);
}

/** The resolved company of the current /c/[slug] route. Pages read `.id` for API paths and `.slug` for links. */
export function useCompany(): Company {
  const company = useContext(CompanyContext);
  if (!company) throw new Error("useCompany must be used inside a /c/[slug] route");
  return company;
}

/**
 * Resolves the route's slug through GET /companies/by-slug, remembers it as the last company
 * (the cookie the root redirect reads), and renders the shared loading, not-found, and error
 * states so pages only ever see a resolved company.
 *
 * The not-found button opens the create-organization dialog. There is no sign-in page to send the person to.
 */
export function CompanyProvider({ slug, children }: { slug: string; children: React.ReactNode }) {
  const t = useTranslations("company");
  const query = useCompanyBySlug(slug);
  const notFound = isApiError(query.error, "not_found");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (query.data) rememberLastCompany(query.data.slug);
    else if (notFound) forgetLastCompany();
  }, [query.data, notFound]);

  if (notFound) {
    return (
      <PageContainer>
        <EmptyState
          icon={Building2}
          title={t("notFound")}
          description={t("notFoundHint")}
          action={
            <Button variant="gradient" onClick={() => setCreating(true)}>
              {t("create")}
            </Button>
          }
        />
        <CreateCompanyDialog open={creating} onOpenChange={setCreating} />
      </PageContainer>
    );
  }
  if (query.error) {
    return (
      <PageContainer>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </PageContainer>
    );
  }
  if (!query.data) return <PageSkeleton />;
  return <CompanyContext.Provider value={query.data}>{children}</CompanyContext.Provider>;
}
