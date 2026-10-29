"use client";

import { useState } from "react";
import { Check, ChevronsUpDown, Plus, UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Identity, Skeleton } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useCompanies } from "@/lib/api/companies";
import { rememberLastCompany } from "@/lib/last-company";
import { CreateCompanyDialog } from "@/components/create-company-dialog";

/**
 * The company is the sidebar's header: its mark, its name, and the switcher behind a chevron. The brand mark left the
 * top of the page with the global header; inside a company the company is the brand.
 */
export function SidebarCompany({ slug, collapsed }: { slug: string; collapsed: boolean }) {
  const t = useTranslations("shell");
  const router = useRouter();
  const companies = useCompanies();
  const [creating, setCreating] = useState(false);
  const current = companies.data?.find((c) => c.slug === slug);
  const label = (() => {
    if (current) return current.name;
    if (companies.isPending) return slug;
    if (!companies.data) return slug;
    return companies.data.length > 0 ? t("chooseCompany") : t("noCompany");
  })();

  const go = (nextSlug: string) => {
    rememberLastCompany(nextSlug);
    router.push(`/c/${nextSlug}`);
  };

  return (
    <>
      <CreateCompanyDialog open={creating} onOpenChange={setCreating} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t("switchCompany")}
            className={cn("flex h-12 w-full min-w-0 items-center gap-2.5 rounded-md px-2 text-left transition-colors hover:bg-accent", collapsed && "justify-center px-0")}
          >
            {current ? <Identity id={current.id} name={current.name} plain size="sm" /> : <Skeleton className="size-6 rounded-[6px]" />}
            {collapsed ? null : (
              <>
                {label ? (
                  <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">{label}</span>
                ) : (
                  <Skeleton data-testid="company-switcher-skeleton" className="h-4 w-24" />
                )}
                <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
              </>
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t("companies")}</DropdownMenuLabel>
          {companies.data?.map((c) => (
            <DropdownMenuItem key={c.id} onSelect={() => go(c.slug)} className="flex items-center gap-2">
              <Identity id={c.id} name={c.name} plain size="xs" />
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              {c.slug === slug ? <Check className="size-4 shrink-0 text-primary" /> : null}
            </DropdownMenuItem>
          ))}
          {companies.data && companies.data.length === 0 ? <div className="px-2 py-1.5 text-[13px] text-muted-foreground">{t("noCompany")}</div> : null}
          <DropdownMenuSeparator />
          {/* P2 decision 4: this opens the dialog. It used to open `/auth`, which signs the person in again. */}
          <DropdownMenuItem onSelect={() => setCreating(true)}>
            <Plus className="size-4" />
            {t("createCompany")}
          </DropdownMenuItem>
          {current ? (
            <DropdownMenuItem asChild>
              <Link href={`/c/${current.slug}/settings/access`}>
                <UserPlus className="size-4" />
                {t("invitePeople", { company: current.name })}
              </Link>
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
