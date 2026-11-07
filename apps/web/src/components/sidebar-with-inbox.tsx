"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { Sheet, SheetContent, SheetTitle } from "@hindsight-os/ui";
import { usePathname } from "@/i18n/navigation";
import { useShell } from "@/components/shell/shell-context";
import { useCompanyBySlug } from "@/lib/api/companies";
import { CompanyContext } from "@/components/company-context";
import { useLiveRuns } from "@/lib/api/runs";
import { Sidebar } from "@/components/shell/sidebar";
import { OrganizationEvents } from "@/components/organization-events";

/**
 * The rail, with the organization resolved and the live-run signal attached. Below 768px it also holds the drawer.
 *
 * P2.6 took the Inbox row out of the rail, so this no longer reads the badge counts. The one number the rail
 * carries is what the person owes, and the rail reads that from the queue the row opens.
 */
export function SidebarWithInbox({ slug }: { slug: string }) {
  const company = useCompanyBySlug(slug);
  const companyId = company.data?.id ?? "";
  /**
   * The Overview's live-run list uses the same query, so the signal and the list agree. The query polls every 15 s
   * while nothing is live, so a poll on every page costs little.
   */
  const live = useLiveRuns(companyId, { enabled: companyId !== "" });
  const t = useTranslations("nav");
  const pathname = usePathname();
  const { drawerOpen, setDrawerOpen } = useShell();
  // A row in the drawer opens a page. The drawer closes when the page changes.
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname, setDrawerOpen]);
  /*
   * The rail sits outside `CompanyProvider`, which wraps only the page.
   *
   * So `useCompanyMaybe()` in the rail was always null, and the teams block never rendered. The rail's own tests
   * passed, because they hand it an organization that the real tree never gave it. This component resolves the
   * organization, so it provides it.
   */
  return (
    <CompanyContext.Provider value={company.data ?? null}>
      {/* The rail stays on every page, Organization settings too. The settings sections sit beside it. */}
      <div data-testid="shell-rail" className="flex h-full shrink-0">
        <Sidebar slug={slug} runningCount={live.data?.items.length ?? 0} />
      </div>
      {/* Below 768px: the full rail, with the team, its counts and its agents, opened from the page header. */}
      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent side="left" aria-describedby={undefined} className="w-[288px] max-w-[85vw] gap-0 bg-card p-0 md:hidden">
          <SheetTitle className="sr-only">{t("sidebar")}</SheetTitle>
          <Sidebar slug={slug} runningCount={live.data?.items.length ?? 0} drawer />
        </SheetContent>
      </Sheet>
      {/*
        This component is on every page of an organization and nowhere else, so the live stream mounts here.
        It renders nothing. It refreshes the open page and says what needs a toast.
      */}
      {companyId ? <OrganizationEvents companyId={companyId} slug={slug} /> : null}
    </CompanyContext.Provider>
  );
}
