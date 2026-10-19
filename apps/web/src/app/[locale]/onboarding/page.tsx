import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { AppShell } from "@/components/app-shell";
import { OnboardingWizard } from "@/components/onboarding/wizard";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "onboarding", "title");
}

/**
 * No sidebar and a bare header: there is no company to navigate, switch, or search yet. The outage banner stays,
 * because an unreachable memory service is the one thing that will stop the first step from working.
 */
export default async function OnboardingPage({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <AppShell bare>
      <OnboardingWizard />
    </AppShell>
  );
}
