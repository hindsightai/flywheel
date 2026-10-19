"use client";

import Image from "next/image";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { Avatar } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { ThemeToggle } from "@/components/theme-toggle";

/**
 * Header chrome, matching the shipped Hindsight Cloud header (bank-selector.tsx is its
 * source of truth): 56px card surface, wordmark, hairline separator, a pill for the
 * current scope, then the account controls on the right.
 */
export function AppHeader() {
  const t = useTranslations("shell");
  return (
    <header className="h-14 shrink-0 border-b border-border bg-card px-6 text-card-foreground">
      <div className="flex h-full items-center gap-3">
        <Link href="/" className="transition-opacity hover:opacity-80" title={t("home")}>
          <Image src="/hindsight-wordmark.svg" alt="Hindsight" width={171} height={32} className="h-8 w-auto" unoptimized priority />
        </Link>
        <span className="text-[13px] font-semibold leading-[19px] tracking-[-0.01em] text-muted-foreground">OS</span>

        <div className="mx-1 h-4 w-px bg-border" />

        {/* Company pill: dot + name + chevron. Switching companies arrives with the org model. */}
        <button
          type="button"
          className="inline-flex max-w-[280px] items-center gap-1.5 rounded-[10px] border border-border bg-transparent px-2 py-0.5 transition-colors hover:bg-accent"
          title={t("companyHint")}
        >
          <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground/40" />
          <span className="truncate text-[13px] font-medium leading-[19px] text-foreground">{t("noCompany")}</span>
          <ChevronDown className="size-2.5 shrink-0 text-muted-foreground" />
        </button>

        <div className="flex-1" />

        <div className="flex items-center gap-3">
          <ThemeToggle />
          <Avatar name={t("operator")} size="sm" title={t("operator")} />
        </div>
      </div>
    </header>
  );
}
