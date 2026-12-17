"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";
import { ThemeToggle } from "@/components/theme-toggle";

/**
 * The bare header, for pages outside a company: onboarding and the instance pages. The wordmark on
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
          <Image src="/flywheel-mark.svg" alt="" width={32} height={32} className="size-8 sm:hidden" unoptimized priority />
          <Image src="/flywheel-wordmark.svg" alt="" width={144} height={32} className="hidden h-8 w-auto sm:block" unoptimized priority />
          <span className="sr-only">Flywheel</span>
        </Link>
        <div className="min-w-0 flex-1" />
        <ThemeToggle />
      </div>
    </header>
  );
}
