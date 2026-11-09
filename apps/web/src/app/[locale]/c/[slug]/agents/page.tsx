import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { AgentsPage } from "@/components/agents/agents-page";
import { SettingsLayout } from "@/components/settings/settings-layout";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "nav", "agents");
}

/**
 * The organization's agents, across every team, in the organization settings. Only this list has the settings nav.
 * An agent's own page lives inside its team, so it does not carry the organization's menu.
 */
export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <SettingsLayout>
      <AgentsPage />
    </SettingsLayout>
  );
}
