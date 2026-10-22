import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AppShell, PageContainer, PageHeader } from "@/components/app-shell";
import { InviteLanding } from "@/components/auth/invite-landing";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; token: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "invite", "title");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, token } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("invite");
  return (
    <AppShell bare>
      <PageContainer className="max-w-[460px] xl:max-w-[460px] 2xl:max-w-[460px]">
        <PageHeader title={t("title")} description={t("subtitle")} />
        <InviteLanding token={token} />
      </PageContainer>
    </AppShell>
  );
}
