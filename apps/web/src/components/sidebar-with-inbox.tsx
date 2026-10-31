"use client";

import { cn } from "@hindsight-os/ui";
import { usePathname } from "@/i18n/navigation";
import { useCompanyBySlug } from "@/lib/api/companies";
import { CompanyContext } from "@/components/company-context";
import { useLiveRuns } from "@/lib/api/runs";
import { Sidebar } from "@/components/shell/sidebar";
import { LiveToasts } from "@/components/live-toasts";
import { inSettings } from "@/components/nav-items";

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
  // P8: settings has its own menu. Two sidebars took 485 px, so the rail leaves on a wide screen. Below `md` the
  // settings menu is hidden, and the icon rail stays as the way around.
  const settings = inSettings(slug, usePathname());
  /*
   * The rail sits outside `CompanyProvider`, which wraps only the page.
   *
   * So `useCompanyMaybe()` in the rail was always null, and the teams block never rendered: no teams, no
   * business functions, no Add a team. The rail's own tests passed because they hand it a company the real
   * tree never gave it. This component already resolves the company, so it provides it.
   */
  return (
    <CompanyContext.Provider value={company.data ?? null}>
      <div data-testid="shell-rail" className={cn("flex h-full shrink-0", settings && "md:hidden")}>
        <Sidebar slug={slug} runningCount={live.data?.items.length ?? 0} />
      </div>
      {/*
        Mounted beside the sidebar because this is the one component that is on every page of a company and
        nowhere else — the same reason the inbox count lives here. It renders nothing; it listens.
      */}
      {companyId ? <LiveToasts companyId={companyId} slug={slug} /> : null}
    </CompanyContext.Provider>
  );
}
