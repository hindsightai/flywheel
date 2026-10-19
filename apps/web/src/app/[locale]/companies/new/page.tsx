import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AppShell, PageContainer, PageHeader } from "@/components/app-shell";
import { CreateCompanyForm } from "@/components/companies/create-company-form";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "companies.create", "title");
}

export default async function NewCompanyPage({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("companies.create");
  return (
    <AppShell>
      <PageContainer className="max-w-[720px] xl:max-w-[720px] 2xl:max-w-[720px]">
        <PageHeader title={t("title")} description={t("subtitle")} />
        <CreateCompanyForm />
      </PageContainer>
    </AppShell>
  );
}
