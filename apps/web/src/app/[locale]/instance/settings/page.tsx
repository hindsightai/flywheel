import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { AppShell } from "@/components/app-shell";
import { InstanceSettingsPage } from "@/components/instance/instance-settings-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "instance", "title");
}

export default async function Page({ params }: { params: Params }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <AppShell bare>
      <InstanceSettingsPage />
    </AppShell>
  );
}
