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
import { LiveToasts } from "@/components/live-toasts";

/**
 * The rail, with the company resolved and the live-run signal attached.
 *
 * P2.6 took the Inbox row out of the rail, so this no longer reads the badge counts. The one number the rail
 * carries is what the person owes, and the rail reads that from the queue the row opens.
 */
export function SidebarWithInbox({ slug }: { slug: string }) {
  const company = useCompanyBySlug(slug);
  const companyId = company.data?.id ?? "";
  /**
   * The same query the Overview's live-run list uses, so the signal and the list can never disagree — and it
   * already backs itself off to 15 s while nothing is live, which is what makes a poll on every page acceptable.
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
   * So `useCompanyMaybe()` in the rail was always null, and the teams block never rendered: no teams, no
   * business functions, no Add a team. The rail's own tests passed because they hand it a company the real
   * tree never gave it. This component already resolves the company, so it provides it.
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
        Mounted beside the sidebar because this is the one component that is on every page of a company and
        nowhere else — the same reason the inbox count lives here. It renders nothing; it listens.
      */}
      {companyId ? <LiveToasts companyId={companyId} slug={slug} /> : null}
    </CompanyContext.Provider>
  );
}
