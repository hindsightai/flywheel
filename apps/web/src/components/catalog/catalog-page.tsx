"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { ArrowUpRight, ChevronDown, LayoutGrid, Search } from "lucide-react";
import { ANY_WORK_CATEGORY, FEATURED_SOLUTION_KEYS, SOLUTION_CATEGORIES, type SolutionSummary } from "@hindsightai/shared";
import { Button, cn, Input, Skeleton } from "@hindsightai/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useCompanies } from "@/lib/api/companies";
import { useSolutions } from "@/lib/api/solutions";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CopySetupPrompt } from "@/components/catalog/copy-setup-prompt";
import { ThemeToggle } from "@/components/theme-toggle";
import { EntryCard } from "@/components/catalog/solution-card";
import { catalogHref, companyHref } from "@/components/nav-items";
import { matches } from "@/components/catalog/search";
const GRID = "grid gap-3 min-[486px]:grid-cols-2 min-[1081px]:grid-cols-3";

function catalogLink(organizationSlug: string, key: string, query: string): string {
  const base = catalogHref(organizationSlug, key === "all" ? undefined : key);
  const q = query.trim();
  if (!q) return base;
  return `${base}${base.includes("?") ? "&" : "?"}q=${encodeURIComponent(q)}`;
}

export function CatalogPage({ organizationSlug }: { organizationSlug: string }) {
  const t = useTranslations("catalog");
  const router = useRouter();
  const search = useSearchParams();

  const [query, setQueryState] = useState(search?.get("q") ?? "");
  const organizations = useCompanies();
  const solutions = useSolutions();
  // The organization in the path. Reading "the first one" answered about the wrong organization.
  const organization = organizations.data?.find((row) => row.slug === organizationSlug) ?? null;

  const items: SolutionSummary[] = solutions.data?.items ?? [];
  const showCounts = solutions.data !== undefined;
  const groups = [...SOLUTION_CATEGORIES, ANY_WORK_CATEGORY].map((key) => ({
    key,
    label: key === ANY_WORK_CATEGORY ? t("buildYourOwn") : t(`category.${key}`),
    rows: items.filter((item) => item.category === key),
  }));
  const filters = [
    { key: "all", label: t("everyCategory"), rows: items },
    { key: "featured", label: t("featuredTeams"), rows: FEATURED_SOLUTION_KEYS.flatMap((key) => items.filter((item) => !item.catalogPackageId && item.key === key)) },
    ...groups,
  ];
  const selected = filters.find((filter) => filter.key === search?.get("category")) ?? filters[0]!;
  const visibleFilters = filters.filter((filter) => filter.rows.length || filter === selected);

  // The box answers at once. The URL follows with replace, so each key press adds no history entry.
  const setQuery = (next: string) => {
    setQueryState(next);
    router.replace(catalogLink(organizationSlug, selected.key, next), { scroll: false });
  };

  const body = () => {
    if (solutions.isPending || organizations.isPending) return <CatalogSkeleton />;
    if (solutions.error) return <ErrorState error={solutions.error} onRetry={solutions.refetch} />;
    if (organizations.error) return <ErrorState error={organizations.error} onRetry={organizations.refetch} />;

    if (items.length === 0) return <EmptyState icon={LayoutGrid} title={t("empty")} description={t("emptyDetail")} />;

    const searching = query.trim() !== "";
    const displayed = searching || selected.key !== "all"
      ? [{ ...selected, label: searching ? t("searchResults") : selected.label, rows: selected.rows.filter((item) => matches(query, item)) }]
      : groups;
    const sections = displayed.filter((group) => group.rows.length);

    if (sections.length === 0)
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
            {selected.key !== "all" && <Button
              variant="outline"
              className="h-11 sm:h-9"
              onClick={() => {
                setQueryState("");
                router.push(catalogHref(organizationSlug));
              }}
            >
              {t("seeEvery")}
            </Button>}
          </div>
        </div>
      );

    return (
      <div className="space-y-8">
        {sections.map(({ key, label, rows }) => (
          <section key={key} aria-labelledby={`catalog-${key}`}>
            <div className="mb-3 flex items-baseline gap-2">
              <h2 id={`catalog-${key}`} className="text-xl font-semibold tracking-tight">{label}</h2>
              <span className="text-sm text-muted-foreground tabular-nums">{rows.length}</span>
            </div>
            <ul className={GRID}>
              {rows.map((item) => <EntryCard key={item.catalogPackageId ?? item.key} summary={item} organizationSlug={organizationSlug} />)}
            </ul>
          </section>
        ))}
      </div>
    );
  };

  return (
    <div className="mx-auto min-h-dvh max-w-[1240px] px-4 pt-2 pb-16 sm:px-8">
      <div className="flex min-h-12 items-center justify-between gap-4 border-b border-border">
        <span className="shrink-0 font-semibold tracking-tight">{t("product")}</span>
        <div className="flex min-w-0 items-center gap-3">
          <ThemeToggle />
          {organization && (
            <Link href={companyHref(organization.slug, "")} aria-label={t("backTo", { name: organization.name })}
              className="flex min-h-11 min-w-0 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <span className="truncate">{organization.name}</span>
              <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0" />
            </Link>
          )}
        </div>
      </div>
      <header className="flex flex-col gap-4 border-b border-border py-5 md:flex-row md:items-center md:justify-between md:py-8">
        <div>
          <h1 className="text-[clamp(2rem,4vw,3rem)] leading-tight font-semibold tracking-tight">{t("hero")}</h1>
          <p className="mt-1 text-muted-foreground">{t("heroDetail")}</p>
        </div>
        <div className="relative md:w-[300px]">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("searchPlaceholder")} aria-label={t("searchPlaceholder")} className="h-11 bg-card pl-9" />
        </div>
      </header>
      <div className="grid items-start gap-4 pt-4 md:grid-cols-[160px_minmax(0,1fr)] md:gap-6 md:pt-6 min-[1081px]:grid-cols-[184px_minmax(0,1fr)] min-[1081px]:gap-8">
        <aside className="flex flex-wrap items-center justify-between gap-2 md:sticky md:top-5 md:block">
          <nav aria-label={t("filterByCategory")} className="hidden md:block">
            {visibleFilters.map(({ key, label, rows }) => (
              <Link key={key} href={catalogLink(organizationSlug, key, query)}
                aria-current={key === selected.key ? "page" : undefined}
                className={cn("flex min-h-10 items-center justify-between gap-2 rounded-md px-3 text-sm hover:bg-accent focus-visible:outline-ring",
                  key === selected.key && "bg-accent font-semibold", key === "featured" && "mb-3")}>
                {label}{showCounts && <span className="text-xs text-muted-foreground tabular-nums">{rows.length}</span>}
              </Link>
            ))}
          </nav>
          <div className="relative md:hidden">
            <select aria-label={t("filterByCategory")} value={selected.key}
              onChange={(event) => router.push(catalogLink(organizationSlug, event.target.value, query), { scroll: false })}
              className="h-11 appearance-none rounded-md border border-input bg-card pr-9 pl-3 text-sm">
              {visibleFilters.map(({ key, label, rows }) => <option key={key} value={key}>{showCounts ? `${label} (${rows.length})` : label}</option>)}
            </select>
            <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2" />
          </div>
        </aside>
        <div className="min-w-0">{body()}</div>
      </div>
      <footer className="mt-8 border-t border-border pt-4"><CopySetupPrompt quiet /></footer>
    </div>
  );
}

/** The page's shape while the list loads: the same grid, with cards in the shape of a real card. */
function CatalogSkeleton() {
  return (
    <div data-testid="catalog-skeleton" aria-busy="true" className={GRID}>
      {Array.from({ length: 8 }, (_, at) => (
        <div key={at} className="flex flex-col rounded-[14px] border border-border bg-card p-4">
          <Skeleton className="size-7 rounded-[7px]" />
          <Skeleton className="mt-3 h-3.5 w-3/4" />
          <div className="mt-2 flex flex-col gap-1.5">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
          <Skeleton className="mt-5 h-5 w-24 rounded" />
        </div>
      ))}
    </div>
  );
}
