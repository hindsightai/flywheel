"use client";

import { ArrowLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { SubNav } from "@hindsight-os/ui";
import { Link, usePathname } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { companyHref, SETTINGS_GROUPS, SETTINGS_ITEMS } from "@/components/nav-items";

/**
 * P9 W1: settings is a place with its own left nav, not a page with buttons. Four groups — the company, its data,
 * what extends it, the instance — and a way back to the company at the top. The pages inside keep their own
 * container and header; this only decides what sits to their left.
 */
export function SettingsLayout({ children }: { children: React.ReactNode }) {
  const company = useCompany();
  const t = useTranslations("nav");
  const pathname = usePathname();
  const groups = SETTINGS_GROUPS.map((group) => ({
    key: group,
    label: t(`settingsGroups.${group}`),
    items: SETTINGS_ITEMS.filter((item) => item.settingsGroup === group).map((item) => {
      const href = companyHref(company.slug, item.segment);
      // "General" is the area's root, so only an exact match is active there; every other page owns its subtree.
      const active = item.id === "settings" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
      const Icon = item.icon;
      return { key: item.id, href, label: t(item.id), icon: <Icon />, active };
    }),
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
            <Link href={`/c/${company.slug}/overview`} className="flex h-8 items-center gap-2 rounded-md px-3 text-[12px] text-muted-foreground hover:bg-accent/60 hover:text-foreground">
              <ArrowLeft className="size-3.5" />
              <span className="truncate">{t("backToCompany", { company: company.name })}</span>
            </Link>
          }
        />
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
