"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { LayoutGrid } from "lucide-react";
import { SOLUTION_CATEGORIES, type BusinessFunction, type SolutionSummary } from "@hindsight-os/shared";
import { cn, Input } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCompanies } from "@/lib/api/companies";
import { useSolutions } from "@/lib/api/solutions";
import { useBusinessFunctions } from "@/lib/api/teams";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { SolutionCard } from "@/components/catalog/solution-card";
import { readCategory } from "@/components/catalog/solution-lines";

/**
 * The catalog, as a page of its own.
 *
 * `specs/mocks/catalog.html` has no rail and no company chrome: a top bar, a hero, the pills, a search box and
 * the grid. It is the screen somebody opens first, so it carries nothing from the product around it.
 *
 * It resolves the organization itself, because there is no company shell here to read it from.
 */
export function CatalogPage() {
  const t = useTranslations("catalog");
  const search = useSearchParams();
  const category = readCategory(search?.get("category") ?? null);
  const [query, setQuery] = useState("");
  const organizations = useCompanies();
  const solutions = useSolutions();
  const organization = organizations.data?.[0] ?? null;
  const functions = useBusinessFunctions(organization?.id ?? "");

  const body = () => {
    if (solutions.isPending || organizations.isPending) return <CardSkeleton />;
    if (solutions.error) return <ErrorState error={solutions.error} onRetry={solutions.refetch} />;
    if (organizations.error) return <ErrorState error={organizations.error} onRetry={organizations.refetch} />;

    const items: SolutionSummary[] = solutions.data.items;
    const needle = query.trim().toLowerCase();
    const shown = items
      .filter((item) => category === null || item.category === category)
      .filter((item) => needle === "" || item.name.toLowerCase().includes(needle) || item.oneLine.toLowerCase().includes(needle));
    // Which solution this organization already runs. A second pick of one is refused, so the card says so.
    const runningOf = (key: string): BusinessFunction | null => functions.data?.items.find((fn) => fn.solutionKey === key) ?? null;

    return (
      <>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("filterByCategory")}>
            <Pill href="/catalog" label={t("everyCategory")} active={category === null} />
            {SOLUTION_CATEGORIES.map((name) => (
              <Pill key={name} href={`/catalog?category=${name}`} label={t(`category.${name}`)} active={category === name} />
            ))}
          </div>
          <div className="ml-auto w-full sm:w-[260px]">
            <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("searchPlaceholder")} aria-label={t("searchPlaceholder")} />
          </div>
        </div>

        {items.length === 0 ? (
          <EmptyState icon={LayoutGrid} title={t("empty")} description={t("emptyDetail")} />
        ) : shown.length === 0 ? (
          <p className="py-10 text-center text-[13px] text-muted-foreground">{t("nothingMatches")}</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((item) => (
              <SolutionCard key={item.key} summary={item} running={runningOf(item.key)} organizationSlug={organization?.slug ?? null} />
            ))}
          </div>
        )}
      </>
    );
  };

  return (
    <div className="min-h-dvh bg-background">
      {/* The top bar the mock draws: the product, and the way back to what is already running. */}
      <header className="border-b border-border">
        <div className="mx-auto flex h-14 w-full max-w-[1180px] items-center gap-4 px-6">
          <span className="text-[14px] font-semibold text-foreground">{t("product")}</span>
          {organization ? (
            <Link href={`/c/${organization.slug}`} className="ml-auto text-[13px] text-muted-foreground hover:text-foreground">
              {t("myAutomations")}
            </Link>
          ) : null}
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6 px-6 py-10">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("eyebrow")}</div>
          <h1 className="mt-2 text-[32px] font-semibold leading-tight text-foreground text-balance">{t("heading")}</h1>
          <p className="mt-2 max-w-[62ch] text-[14px] text-muted-foreground">{t("sub")}</p>
        </div>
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
        "rounded-full border px-3 py-1 text-[13px] transition-colors",
        active ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </Link>
  );
}
