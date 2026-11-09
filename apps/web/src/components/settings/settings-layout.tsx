"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, Puzzle } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn, SubNav, type SubNavItem } from "@hindsight-os/ui";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { useRunsRelease } from "@/lib/api/instance";
import { useTeams } from "@/lib/api/teams";
import { readLastTeam } from "@/lib/last-team";
import { useCompany } from "@/components/company-context";
import { companyHref, SETTINGS_GROUPS, SETTINGS_ITEMS, teamHref, type SettingsGroup } from "@/components/nav-items";
import { usePluginPages } from "@/components/plugins/plugin-nav";

/**
 * Organization settings. The rail and the account menu stay on the left. The settings sections sit beside the rail
 * in a second column.
 *
 * The column starts with a way back to the team the person was inside. Then come three groups: the organization,
 * its data, and what extends it. The technical pages sit under Advanced, which starts closed. It opens by itself on
 * a page inside it. Below `md` the column is a select above the page.
 *
 * Agents, Connectors and Audit are in the organization group, and the pages plugins add are in the extend group.
 * Their own routes draw this layout too, so the sections stay beside the rail there.
 */
export function SettingsLayout({ children }: { children: React.ReactNode }) {
  const company = useCompany();
  const t = useTranslations("nav");
  const pathname = usePathname();
  const router = useRouter();
  const pluginPages = usePluginPages(company.slug);
  const teams = useTeams(company.id);
  const runsRelease = useRunsRelease();

  const itemsOf = (group: SettingsGroup): SubNavItem[] => [
    ...SETTINGS_ITEMS.filter((item) => item.settingsGroup === group && (runsRelease || !item.needsRelease)).map((item) => {
      const href = companyHref(company.slug, item.segment);
      // "Settings" is the area's root, so only an exact match is active there. Every other page owns its subtree.
      const active = item.id === "settings" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
      const Icon = item.icon;
      return { key: item.id, href, label: t(item.id), icon: <Icon />, active };
    }),
    ...(group === "extend" ? pluginPages.map((page) => ({ ...page, icon: <Puzzle />, active: pathname === page.href || pathname.startsWith(`${page.href}/`) })) : []),
  ];
  const groups = SETTINGS_GROUPS.map((group) => ({ key: group, label: t(`settingsGroups.${group}`), items: itemsOf(group) }));
  const advanced = itemsOf("advanced");
  const inAdvanced = advanced.some((item) => item.active);
  const [open, setOpen] = useState(inAdvanced);
  useEffect(() => {
    if (inAdvanced) setOpen(true);
  }, [inAdvanced]);

  // The way back: the last team the person was inside, or the first team. With no team, Home.
  const items = teams.data?.items ?? [];
  const last = readLastTeam(company.slug);
  const team = items.find((candidate) => candidate.slug === last) ?? items[0];
  const back = team ? { href: teamHref(company.slug, team.slug), label: t("backTo", { name: team.name }) } : { href: companyHref(company.slug, ""), label: t("backHome") };
  const backLink = (
    <Link href={back.href} className="flex h-8 items-center gap-2 rounded-md px-3 text-[13px] text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground">
      <ArrowLeft className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 truncate">{back.label}</span>
    </Link>
  );

  const all = [...groups, { key: "advanced", label: t("settingsGroups.advanced"), items: advanced }];
  const current = all.flatMap((group) => group.items).find((item) => item.active)?.href ?? "";

  return (
    <div className="flex min-h-full flex-col md:flex-row">
      <div data-testid="settings-phone" className="flex flex-col gap-2 border-b border-border bg-card px-4 py-3 md:hidden">
        {backLink}
        <label className="flex flex-col">
          <span className="sr-only">{t("settingsSection")}</span>
          <select
            value={current}
            onChange={(event) => router.push(event.target.value)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-[14px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {current === "" ? <option value="">{t("settings")}</option> : null}
            {all.map((group) => (
              <optgroup key={group.key} label={group.label}>
                {group.items.map((item) => (
                  <option key={item.key} value={item.href}>
                    {item.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      </div>
      <div className="hidden shrink-0 border-r border-border bg-card p-3 md:block">
        <SubNav
          data-testid="settings-nav"
          aria-label={t("settings")}
          linkComponent={Link}
          className="sticky top-3 w-[200px]"
          groups={groups}
          header={backLink}
          footer={
            <div className="flex flex-col gap-1">
              <button
                type="button"
                aria-expanded={open}
                aria-controls="settings-advanced"
                onClick={() => setOpen((value) => !value)}
                className="flex h-8 items-center gap-1.5 rounded-md px-3 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
              >
                <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} aria-hidden />
                {t("settingsGroups.advanced")}
              </button>
              {open ? (
                <ul id="settings-advanced" className="flex flex-col gap-0.5">
                  {advanced.map((item) => (
                    <li key={item.key}>
                      <Link
                        href={item.href}
                        aria-current={item.active ? "page" : undefined}
                        className={cn(
                          "flex h-8 items-center gap-2.5 rounded-md px-3 text-[13px] transition-colors",
                          item.active ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                        )}
                      >
                        <span className="flex size-4 shrink-0 items-center justify-center [&>svg]:size-4">{item.icon}</span>
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          }
        />
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
