"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { Avatar } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useMe } from "@/lib/api/me";
import { CommandPalette } from "@/components/command-palette";
import { CompanySwitcher } from "@/components/company-switcher";
import { ThemeToggle } from "@/components/theme-toggle";

/**
 * Header chrome matching the shipped Hindsight Cloud header (bank-selector.tsx is its source of
 * truth; see "Decisions" for why 56px rather than the Kit's 44px): card surface, wordmark,
 * hairline separator, the company pill, then the palette, theme, and account controls.
 */
export function AppHeader({ slug, bare = false }: { slug?: string | undefined; bare?: boolean }) {
  const t = useTranslations("shell");
  const me = useMe();
  const operator = me.data?.user.displayName ?? t("operator");
  return (
    <header className="h-14 shrink-0 border-b border-border bg-card px-6 text-card-foreground">
      <div className="flex h-full items-center gap-3">
        <Link href="/" className="transition-opacity hover:opacity-80" title={t("home")}>
          <Image src="/hindsight-wordmark.svg" alt="Hindsight" width={171} height={32} className="h-8 w-auto" unoptimized priority />
        </Link>
        <span className="text-[13px] font-semibold leading-[19px] tracking-[-0.01em] text-muted-foreground">OS</span>
        {bare ? null : (
          <>
            <div className="mx-1 h-4 w-px bg-border" />
            <CompanySwitcher slug={slug} />
          </>
        )}
        <div className="flex-1" />
        <div className="flex items-center gap-3">
          {bare ? null : <CommandPalette slug={slug} />}
          <ThemeToggle />
          {bare ? null : <Avatar name={operator} size="sm" title={operator} />}
        </div>
      </div>
    </header>
  );
}
