"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { ThemeToggle } from "@/components/theme-toggle";

/**
 * The bare header, for pages outside a company: onboarding, the instance pages, creating a company. The wordmark on
 * the left (the square mark below `sm`), the theme toggle on the right. Inside a company the sidebar is the chrome and
 * there is no header at all (P9 W1).
 */
export function AppHeader({ bare: _bare = true }: { slug?: string | undefined; bare?: boolean }) {
  const t = useTranslations("shell");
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
        <div className="min-w-0 flex-1" />
        <ThemeToggle />
      </div>
    </header>
  );
}
