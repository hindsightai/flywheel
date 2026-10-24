import { setRequestLocale } from "next-intl/server";
import { AppShell } from "@/components/app-shell";
import { RequireSession } from "@/components/auth/require-session";
import { CompanyProvider } from "@/components/company-context";

export default async function CompanyLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string; slug: string }> }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  return (
    <AppShell slug={slug} bareOnRoot>
      {/* Nothing company-scoped renders before we know who is asking; local mode passes straight through. */}
      <RequireSession>
        <CompanyProvider slug={slug}>{children}</CompanyProvider>
      </RequireSession>
    </AppShell>
  );
}
