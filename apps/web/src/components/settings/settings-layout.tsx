"use client";

import { Puzzle } from "lucide-react";
import { useTranslations } from "next-intl";
import { Identity, SubNav } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { companyHref, SETTINGS_GROUPS, SETTINGS_ITEMS } from "@/components/nav-items";
import { usePluginPages } from "@/components/plugins/plugin-nav";

/**
 * P9 W1: settings is a place with its own left nav, not a page with buttons. Four groups: the organization, its
 * data, what extends it, the instance. The pages inside keep their own container and header; this only decides
 * what sits to their left.
 *
 * P8: on a wide screen the shell hides its rail here, so this is the one menu. The organization's name at the top
 * opens its home page.
 *
 * Agents, Connectors and Audit are in the organization group, and the pages plugins add are in the extend group.
 * Their own routes draw this layout too, so the nav stays on the left there.
 */
export function SettingsLayout({ children }: { children: React.ReactNode }) {
  const company = useCompany();
  const t = useTranslations("nav");
  const pathname = usePathname();
  const pluginPages = usePluginPages(company.slug);
  const groups = SETTINGS_GROUPS.map((group) => ({
    key: group,
    label: t(`settingsGroups.${group}`),
    items: [
      ...SETTINGS_ITEMS.filter((item) => item.settingsGroup === group).map((item) => {
        const href = companyHref(company.slug, item.segment);
        // "General" is the area's root, so only an exact match is active there; every other page owns its subtree.
        const active = item.id === "settings" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
        const Icon = item.icon;
        return { key: item.id, href, label: t(item.id), icon: <Icon />, active };
      }),
      ...(group === "extend"
        ? pluginPages.map((page) => ({ ...page, icon: <Puzzle />, active: pathname === page.href || pathname.startsWith(`${page.href}/`) }))
        : []),
    ],
  }));
  return (
    <div className="flex min-h-full">
      <div className="hidden shrink-0 border-r border-border bg-card p-3 md:block">
        <SubNav
          data-testid="settings-nav"
          linkComponent={Link}
          className="sticky top-3"
          groups={groups}
          header={
            <Link href={`/c/${company.slug}`} className="flex h-9 items-center gap-2 rounded-md px-2 text-[13px] font-medium text-foreground hover:bg-accent/60">
              <span aria-hidden className="flex">
                <Identity id={company.id} name={company.name} size="xs" />
              </span>
              <span className="truncate">{company.name}</span>
            </Link>
          }
        />
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
