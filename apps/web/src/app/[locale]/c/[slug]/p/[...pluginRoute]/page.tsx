import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { PluginPage } from "@/components/plugins/plugin-page";
import { pageTitle } from "@/lib/page-title";

/** `/c/[slug]/p/<pluginKey>/<pageKey>`: a page a plugin declared. The page key may be left off for the first one. */
type Params = Promise<{ locale: string; slug: string; pluginRoute: string[] }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "plugins.page", "title");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, pluginRoute } = await params;
  setRequestLocale(locale);
  const [pluginKey = "", pageKey = null] = pluginRoute;
  return <PluginPage pluginKey={pluginKey} pageKey={pageKey} />;
}
