import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AppShell, PageContainer, PageHeader } from "@/components/app-shell";
import { SignInForm } from "@/components/auth/sign-in-form";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "auth", "title");
}

export default async function AuthPage({ params, searchParams }: { params: Params; searchParams: Promise<{ next?: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { next } = await searchParams;
  const t = await getTranslations("auth");
  return (
    <AppShell>
      <PageContainer className="max-w-[460px] xl:max-w-[460px] 2xl:max-w-[460px]">
        <PageHeader title={t("title")} description={t("subtitle")} />
        <SignInForm {...(next ? { next } : {})} />
      </PageContainer>
    </AppShell>
  );
}
