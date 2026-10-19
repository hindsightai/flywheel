"use client";

import { Check, ChevronDown, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Skeleton,
} from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useCompanies } from "@/lib/api/companies";
import { rememberLastCompany } from "@/lib/last-company";

/** The header's scope pill (the Cloud bank pill, with companies): dot, name, chevron; a menu of companies plus "Create company". */
export function CompanySwitcher({ slug }: { slug?: string | undefined }) {
  const t = useTranslations("shell");
  const router = useRouter();
  const companies = useCompanies();
  const current = companies.data?.find((c) => c.slug === slug);
  // "No company yet" is a verdict only the loaded list can give. Until it is in, the URL's slug is the best name we have
  // (undefined renders a skeleton); if the list failed, the banner explains and the pill still offers the menu.
  const label = (() => {
    if (current) return current.name;
    if (companies.isPending) return slug;
    if (!companies.data) return slug ?? t("chooseCompany");
    return companies.data.length > 0 ? t("chooseCompany") : t("noCompany");
  })();

  const go = (nextSlug: string) => {
    rememberLastCompany(nextSlug);
    router.push(`/c/${nextSlug}/overview`);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t("switchCompany")}
          // min-w-0: the pill is the one thing in the header that may lose width, and without it the button's own
          // min-content size (the untruncated name) is a floor that pushes the whole header past a 390px screen.
          className="inline-flex min-w-0 max-w-[280px] items-center gap-1.5 rounded-[10px] border border-border bg-transparent px-2 py-0.5 transition-colors hover:bg-accent"
        >
          <span className={cn("size-1.5 shrink-0 rounded-full", current ? "bg-success" : "bg-muted-foreground/40")} />
          {label ? <span className="truncate text-[13px] font-medium leading-[19px] text-foreground">{label}</span> : <Skeleton data-testid="company-switcher-skeleton" className="h-4 w-24" />}
          <ChevronDown className="size-2.5 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("companies")}</DropdownMenuLabel>
        {companies.data?.map((c) => (
          <DropdownMenuItem key={c.id} onSelect={() => go(c.slug)} className="flex items-center justify-between gap-2">
            <span className="truncate">{c.name}</span>
            {c.slug === slug ? <Check className="size-4 shrink-0 text-primary" /> : null}
          </DropdownMenuItem>
        ))}
        {companies.data && companies.data.length === 0 ? <div className="px-2 py-1.5 text-[13px] text-muted-foreground">{t("noCompany")}</div> : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => router.push("/companies/new")}>
          <Plus className="size-4" />
          {t("createCompany")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
