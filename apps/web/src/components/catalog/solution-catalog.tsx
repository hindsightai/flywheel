"use client";

import { LayoutGrid } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { SOLUTION_CATEGORIES, type BusinessFunction, type SolutionSummary } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useSolutions } from "@/lib/api/solutions";
import { useBusinessFunctions } from "@/lib/api/teams";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { SolutionCard } from "@/components/catalog/solution-card";
import { readCategory } from "@/components/catalog/solution-lines";

/**
 * The solution catalog: every business process a person can start.
 *
 * One card per solution the route returns, so twelve more solutions need no change here. The chips carry the
 * category in the URL, so a person can send somebody a link to one category. A category nothing declares
 * shows every card. A link outlives the category it names, and the whole catalog answers such a link better
 * than an empty page.
 */
export function SolutionCatalog() {
  const company = useCompany();
  const t = useTranslations("catalog");
  const search = useSearchParams();
  const category = readCategory(search?.get("category") ?? null);
  const solutions = useSolutions();
  const functions = useBusinessFunctions(company.id);

  if (solutions.isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (solutions.error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <ErrorState error={solutions.error} onRetry={solutions.refetch} />
      </PageContainer>
    );
  }

  const items: SolutionSummary[] = solutions.data.items;
  const shown = category === null ? items : items.filter((item) => item.category === category);
  const base = `/c/${company.slug}/catalog`;
  // Which solution the company already runs. A second pick of one is refused, so the card says so instead.
  const runningOf = (key: string): BusinessFunction | null => functions.data?.items.find((fn) => fn.solutionKey === key) ?? null;

  return (
    <PageContainer>
      <PageHeader title={t("title")} />

      <header>
        <h2 className="text-[20px] font-semibold text-foreground">{t("heading")}</h2>
        <p className="mt-1 max-w-[62ch] text-[13px] text-muted-foreground">{t("sub")}</p>
      </header>

      <div className="flex flex-wrap gap-2" role="group" aria-label={t("filterByCategory")}>
        <CategoryChip href={base} label={t("everyCategory")} count={items.length} active={category === null} />
        {SOLUTION_CATEGORIES.map((name) => (
          <CategoryChip
            key={name}
            href={`${base}?category=${name}`}
            label={t(`category.${name}`)}
            count={items.filter((item) => item.category === name).length}
            active={category === name}
          />
        ))}
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={LayoutGrid} title={t("empty")} description={t("emptyDetail")} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((item) => (
            <SolutionCard key={item.key} slug={company.slug} summary={item} running={runningOf(item.key)} />
          ))}
        </div>
      )}
    </PageContainer>
  );
}

/** One category chip. A link and not a button, so a person can send the filtered page to somebody. */
function CategoryChip({ href, label, count, active }: { href: string; label: string; count: number; active: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={cn(
        "rounded-full border px-3 py-1 text-[12px] transition-colors",
        active ? "border-foreground bg-foreground text-background" : "border-border bg-card text-muted-foreground hover:text-foreground",
      )}
    >
      {label} <span className="tabular-nums">{count}</span>
    </Link>
  );
}
