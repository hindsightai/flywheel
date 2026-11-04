"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { LayoutGrid } from "lucide-react";
import { ANY_WORK_CATEGORY, SOLUTION_CATEGORIES, type SolutionSummary } from "@hindsight-os/shared";
import { Button, cn, Input } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useCompanies } from "@/lib/api/companies";
import { useSolutions } from "@/lib/api/solutions";
import { useBusinessFunctions, useTeams } from "@/lib/api/teams";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { CopySetupPrompt } from "@/components/catalog/copy-setup-prompt";
import { OrganizationBar } from "@/components/catalog/organization-bar";
import { SolutionCard } from "@/components/catalog/solution-card";
import { catalogHref, teamHref } from "@/components/nav-items";
import { matches } from "@/components/catalog/search";
import { readCategory } from "@/components/catalog/solution-lines";

/**
 * The catalog, as a page of its own.
 *
 * `specs/mocks/catalog.html` has no rail and no company chrome: a top bar, a hero, the pills, a search box and
 * the grid. It is the screen somebody opens first, so it carries nothing from the product around it.
 *
 * It resolves the organization itself, because there is no company shell here to read it from.
 */
export function CatalogPage({ organizationSlug }: { organizationSlug: string }) {
  const t = useTranslations("catalog");
  const router = useRouter();
  const search = useSearchParams();
  const category = readCategory(search?.get("category") ?? null);
  const [query, setQuery] = useState("");
  const organizations = useCompanies();
  const solutions = useSolutions();
  // The organization in the path. Reading "the first one" answered about the wrong organization.
  const organization = organizations.data?.find((row) => row.slug === organizationSlug) ?? null;
  const functions = useBusinessFunctions(organization?.id ?? "");
  const teams = useTeams(organization?.id ?? "", { enabled: organization !== null });
  // A solution that runs here links to the team that runs it, so the person does not build it twice by mistake.
  const runningTeamHref = new Map<string, string>();
  for (const fn of functions.data?.items ?? []) {
    const team = teams.data?.items.find((row) => row.id === fn.teamId);
    if (team && fn.solutionKey && !runningTeamHref.has(fn.solutionKey)) runningTeamHref.set(fn.solutionKey, teamHref(organizationSlug, team.slug));
  }

  const body = () => {
    if (solutions.isPending || organizations.isPending) return <CardSkeleton />;
    if (solutions.error) return <ErrorState error={solutions.error} onRetry={solutions.refetch} />;
    if (organizations.error) return <ErrorState error={organizations.error} onRetry={organizations.refetch} />;

    const items: SolutionSummary[] = solutions.data.items;
    // Part 6: the card for any work shows under every pill, as the mock draws it.
    const shown = items.filter((item) => category === null || item.category === category || item.category === ANY_WORK_CATEGORY).filter((item) => matches(query, item));

    return (
      <>
        {/* The filter bar: one surface holding the categories and the search, as the design draws it. */}
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-2.5 shadow-sm">
          <div className="flex flex-wrap gap-1" role="group" aria-label={t("filterByCategory")}>
            <Pill href={catalogHref(organizationSlug)} label={t("everyCategory")} active={category === null} />
            {SOLUTION_CATEGORIES.map((name) => (
              <Pill key={name} href={catalogHref(organizationSlug, name)} label={t(`category.${name}`)} active={category === name} />
            ))}
          </div>
          <div className="ml-auto w-full sm:w-[280px]">
            <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("searchPlaceholder")} aria-label={t("searchPlaceholder")} />
          </div>
        </div>


        {items.length === 0 ? (
          <EmptyState icon={LayoutGrid} title={t("empty")} description={t("emptyDetail")} />
        ) : shown.length === 0 ? (
          /* A miss offers a way out. A sentence alone left the person with a filtered page and no next step. */
          <div className="flex flex-col items-center gap-4 rounded-lg border border-border bg-card px-6 py-10 text-center shadow-sm">
            <p className="text-[13.5px] text-muted-foreground">{query.trim() ? t("nothingMatches", { query: query.trim() }) : t("nothingInCategory")}</p>
            <div className="flex flex-wrap justify-center gap-2">
              {query.trim() ? (
                <Button variant="outline" size="sm" onClick={() => setQuery("")}>
                  {t("clearSearch")}
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setQuery("");
                  router.push(catalogHref(organizationSlug));
                }}
              >
                {t("seeEvery")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((item) => (
              <SolutionCard key={item.key} summary={item} organizationSlug={organizationSlug} runningTeamHref={runningTeamHref.get(item.key) ?? null} />
            ))}
          </div>
        )}
      </>
    );
  };

  return (
    // The page is one step darker than a card, which is how a surface reads here. No pattern on the ground.
    <div className="min-h-dvh bg-background">
      <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-8 px-6 py-12">
        <OrganizationBar organization={organization} />
        {/* The opening: what the catalog is for. No marketing bar; this is inside the product. */}
        <header>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">{t("heading")}</div>
            <CopySetupPrompt />
          </div>
          <h1 className="mt-3 text-[38px] font-semibold leading-[1.08] tracking-[-0.03em] text-foreground">{t("hero")}</h1>
          <p className="mt-3 max-w-[62ch] text-[14.5px] leading-[1.55] text-muted-foreground">{t("heroDetail")}</p>
        </header>
        {body()}
      </div>
    </div>
  );
}

function Pill({ href, label, active }: { href: string; label: string; active: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "rounded-md px-3 py-1.5 text-[13px] transition-colors",
        active ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </Link>
  );
}
