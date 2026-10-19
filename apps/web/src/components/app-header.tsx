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
 *
 * Narrow screens: the row never scrolls sideways, and nothing leaves it. What gives way, in order — the lockup (the
 * square mark stands in for the 171px wordmark below `sm`), the search button's label and its ⌘K hint (in
 * command-palette.tsx, where the button keeps an `aria-label`), the side padding and the gaps, and last the company
 * name, which truncates. Everything but the company pill is `shrink-0`, so the pill is the only thing flexbox squeezes.
 */
export function AppHeader({ slug, bare = false }: { slug?: string | undefined; bare?: boolean }) {
  const t = useTranslations("shell");
  const me = useMe();
  const operator = me.data?.user.displayName ?? t("operator");
  return (
    <header className="h-14 shrink-0 border-b border-border bg-card px-4 text-card-foreground sm:px-6">
      <div className="flex h-full items-center gap-2 sm:gap-3">
        {/* The brand name is on the link, not on either image, so the home link reads the same at every width. */}
        <Link href="/" className="flex shrink-0 items-center transition-opacity hover:opacity-80" title={t("home")}>
          <Image src="/hindsight-mark.svg" alt="" width={32} height={32} className="size-8 sm:hidden" unoptimized priority />
          <Image src="/hindsight-wordmark.svg" alt="" width={171} height={32} className="hidden h-8 w-auto sm:block" unoptimized priority />
          <span className="sr-only">Hindsight</span>
        </Link>
        <span className="shrink-0 text-[13px] font-semibold leading-[19px] tracking-[-0.01em] text-muted-foreground">OS</span>
        {bare ? null : (
          <>
            <div className="mx-1 h-4 w-px shrink-0 bg-border" />
            <CompanySwitcher slug={slug} />
          </>
        )}
        <div className="min-w-0 flex-1" />
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          {bare ? null : <CommandPalette slug={slug} />}
          <ThemeToggle />
          {bare ? null : <Avatar name={operator} size="sm" title={operator} />}
        </div>
      </div>
    </header>
  );
}
