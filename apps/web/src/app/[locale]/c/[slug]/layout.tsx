import { setRequestLocale } from "next-intl/server";
import { AppShell } from "@/components/app-shell";
import { CompanyProvider } from "@/components/company-context";
import { HarnessBanner } from "@/components/harness-banner";
import { UpdatedBanner } from "@/components/shell/updated-banner";

export default async function CompanyLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string; slug: string }> }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  return (
    <AppShell slug={slug}>
      <CompanyProvider slug={slug}>
        <HarnessBanner slug={slug} />
        <UpdatedBanner />
        {children}
      </CompanyProvider>
    </AppShell>
  );
}
