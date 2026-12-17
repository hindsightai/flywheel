import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { PluginDashboardPage } from "@/components/plugins/plugin-dashboard-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; pluginKey: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "plugins.dashboard", "title");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, pluginKey } = await params;
  setRequestLocale(locale);
  return <PluginDashboardPage pluginKey={pluginKey} />;
}
