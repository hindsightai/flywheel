"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { LayoutGrid } from "lucide-react";
import { ANY_WORK_CATEGORY, FEATURED_SOLUTION_KEYS, SOLUTION_CATEGORIES, type SolutionCategory, type SolutionSummary } from "@hindsight-os/shared";
import { Button, cn, Input, Skeleton } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useCompanies } from "@/lib/api/companies";
import { useSolutions } from "@/lib/api/solutions";
import { useBusinessFunctions, useTeams } from "@/lib/api/teams";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CopySetupPrompt } from "@/components/catalog/copy-setup-prompt";
import { OrganizationBar } from "@/components/catalog/organization-bar";
import { BuildYourOwnRow, EntryRow, FeaturedEntry } from "@/components/catalog/solution-card";
import { catalogHref, teamHref } from "@/components/nav-items";
import { matches } from "@/components/catalog/search";
import { readCategory } from "@/components/catalog/solution-lines";

/** The catalog link with the search in it, so a person can send a filtered page. */
function catalogLink(organizationSlug: string, category: SolutionCategory | null, query: string): string {
  const base = catalogHref(organizationSlug, category ?? undefined);
  const q = query.trim();
  if (!q) return base;
  return `${base}${base.includes("?") ? "&" : "?"}q=${encodeURIComponent(q)}`;
}

/**
 * The catalog, as a page of its own.
 *
 * The page answers one question: which work a team will run. The five featured entries come first and larger.
 * The rest is a list under one heading per category. "Build your own" is one quiet row at the end. With a
 * category or a search on, the page shows only the list. The category and the search are in the URL.
 *
 * It resolves the organization itself, because there is no organization shell here to read it from.
 */
export function CatalogPage({ organizationSlug }: { organizationSlug: string }) {
  const t = useTranslations("catalog");
  const router = useRouter();
  const search = useSearchParams();
  const category = readCategory(search?.get("category") ?? null);
  const [query, setQueryState] = useState(search?.get("q") ?? "");
  const organizations = useCompanies();
  const solutions = useSolutions();
  // The organization in the path. Reading "the first one" answered about the wrong organization.
  const organization = organizations.data?.find((row) => row.slug === organizationSlug) ?? null;
  const functions = useBusinessFunctions(organization?.id ?? "");
  const teams = useTeams(organization?.id ?? "", { enabled: organization !== null });
  // An entry that runs here links to the team that runs it, so the person does not build it twice by mistake.
  const runningTeamHref = new Map<string, string>();
  for (const fn of functions.data?.items ?? []) {
    const team = teams.data?.items.find((row) => row.id === fn.teamId);
    if (team && fn.solutionKey && !runningTeamHref.has(fn.solutionKey)) runningTeamHref.set(fn.solutionKey, teamHref(organizationSlug, team.slug));
  }

  // The box answers at once. The URL follows with replace, so each key press adds no history entry.
  const setQuery = (next: string) => {
    setQueryState(next);
    router.replace(catalogLink(organizationSlug, category, next), { scroll: false });
  };

  const body = () => {
    if (solutions.isPending || organizations.isPending) return <CatalogSkeleton />;
    if (solutions.error) return <ErrorState error={solutions.error} onRetry={solutions.refetch} />;
    if (organizations.error) return <ErrorState error={organizations.error} onRetry={organizations.refetch} />;

    const items: SolutionSummary[] = solutions.data.items;
    if (items.length === 0) return <EmptyState icon={LayoutGrid} title={t("empty")} description={t("emptyDetail")} />;

    const searching = query.trim() !== "";
    const anyWork = items.filter((item) => item.category === ANY_WORK_CATEGORY && matches(query, item));
    const work = items.filter((item) => item.category !== ANY_WORK_CATEGORY && (category === null || item.category === category) && matches(query, item));
    // The featured row shows on the whole catalog only. A filter or a search is a request for the list.
    const showFeatured = category === null && !searching;
    const featured = showFeatured ? FEATURED_SOLUTION_KEYS.flatMap((key) => work.filter((item) => item.key === key)) : [];
    const listed = work.filter((item) => !featured.includes(item));
    const groups = SOLUTION_CATEGORIES.map((name) => ({ name, rows: listed.filter((item) => item.category === name) })).filter((group) => group.rows.length > 0);

    if (work.length === 0 && (searching || anyWork.length === 0))
      return (
        /* A miss offers a way out. A sentence alone left the person with a filtered page and no next step. */
        <div className="flex flex-col items-center gap-4 rounded-lg border border-border bg-card px-6 py-10 text-center">
          <p className="text-sm text-muted-foreground">{searching ? t("nothingMatches", { query: query.trim() }) : t("nothingInCategory")}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {searching ? (
              <Button variant="outline" className="h-11 sm:h-9" onClick={() => setQuery("")}>
                {t("clearSearch")}
              </Button>
            ) : null}
            <Button
              variant="outline"
              className="h-11 sm:h-9"
              onClick={() => {
                setQueryState("");
                router.push(catalogHref(organizationSlug));
              }}
            >
              {t("seeEvery")}
            </Button>
          </div>
        </div>
      );

    return (
      <div className="flex flex-col gap-12">
        {featured.length > 0 ? (
          <section aria-labelledby="catalog-featured">
            <h2 id="catalog-featured" className="text-xl font-semibold tracking-tight text-foreground">
              {t("featuredHeading")}
            </h2>
            <ul className="mt-4 grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2 lg:grid-cols-6">
              {featured.map((item, at) => (
                <FeaturedEntry key={item.key} summary={item} organizationSlug={organizationSlug} runningTeamHref={runningTeamHref.get(item.key) ?? null} position={at} count={featured.length} />
              ))}
            </ul>
          </section>
        ) : null}

        {groups.map((group) => (
          <section key={group.name} aria-labelledby={`catalog-${group.name}`}>
            <h2 id={`catalog-${group.name}`} className="text-base font-semibold text-foreground">
              {t(`category.${group.name}`)}
            </h2>
            <ul className="mt-3 divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {group.rows.map((item) => (
                <EntryRow key={item.key} summary={item} organizationSlug={organizationSlug} runningTeamHref={runningTeamHref.get(item.key) ?? null} />
              ))}
            </ul>
          </section>
        ))}

        {anyWork.map((item) => (
          <BuildYourOwnRow key={item.key} summary={item} organizationSlug={organizationSlug} />
        ))}
      </div>
    );
  };

  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-10 px-4 py-6 sm:px-6 sm:py-8">
        <OrganizationBar organization={organization} />
        <header className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-[60ch]">
            <h1 className="text-3xl font-semibold tracking-tight text-balance text-foreground">{t("hero")}</h1>
            <p className="mt-3 text-base leading-relaxed text-muted-foreground">{t("heroDetail")}</p>
          </div>
          <div className="flex flex-col items-start gap-2 lg:shrink-0 lg:items-end lg:text-right">
            <CopySetupPrompt />
            <p className="text-xs leading-normal text-muted-foreground">{t("setupPrompt.line")}</p>
          </div>
        </header>

        <div className="flex flex-col gap-3 border-b border-border pb-4 md:flex-row md:items-center md:justify-between">
          <nav aria-label={t("filterByCategory")} className="-mx-1 flex flex-wrap gap-1">
            <Pill href={catalogLink(organizationSlug, null, query)} label={t("everyCategory")} active={category === null} />
            {SOLUTION_CATEGORIES.map((name) => (
              <Pill key={name} href={catalogLink(organizationSlug, name, query)} label={t(`category.${name}`)} active={category === name} />
            ))}
          </nav>
          <div className="w-full md:w-[280px]">
            <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("searchPlaceholder")} aria-label={t("searchPlaceholder")} className="h-11 text-sm md:h-9" />
          </div>
        </div>

        {body()}
      </div>
    </div>
  );
}

/** One category link. The selected one carries the accent, because the accent marks selection. */
function Pill({ href, label, active }: { href: string; label: string; active: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex min-h-11 items-center rounded-md px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:min-h-9",
        active ? "bg-primary/10 font-medium text-info-text" : "text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      {label}
    </Link>
  );
}

/** The page's shape while the list loads: the featured block, then rows. */
function CatalogSkeleton() {
  return (
    <div data-testid="catalog-skeleton" aria-busy="true" className="flex flex-col gap-12">
      <div className="flex flex-col gap-4">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-72 w-full rounded-lg" />
      </div>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-5 w-32" />
        <div className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {Array.from({ length: 4 }, (_, at) => (
            <div key={at} className="flex flex-col gap-2 px-5 py-4">
              <Skeleton className="h-4 w-56" />
              <Skeleton className="h-3.5 w-80 max-w-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
