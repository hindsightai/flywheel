"use client";

import { useCompanyMaybe } from "@/components/company-context";
import { useCompanyPlugins } from "@/lib/api/plugins";

export interface PluginNavPage {
  key: string;
  href: string;
  label: string;
}

/**
 * The pages plugins add to the settings nav, for this organization only.
 *
 * Read from the organization's own list, so a plugin turned on for one organization shows up there and nowhere
 * else. An entry is a page the plugin declared with `nav: "company"`, in the order it asked for. The list is
 * empty outside an organization or when no plugin has a page.
 */
export function usePluginPages(slug: string): PluginNavPage[] {
  const company = useCompanyMaybe();
  const plugins = useCompanyPlugins(company?.id ?? "", Boolean(company));
  if (!company) return [];
  return (plugins.data?.items ?? [])
    .flatMap((plugin) => plugin.ui.filter((page) => page.kind === "page" && page.nav === "company").map((page) => ({ plugin, page })))
    .sort((a, b) => a.page.order - b.page.order || a.page.displayName.localeCompare(b.page.displayName))
    .map(({ plugin, page }) => ({ key: `${plugin.pluginKey}:${page.key}`, href: `/c/${slug}/p/${plugin.pluginKey}/${page.key}`, label: page.displayName }));
}
