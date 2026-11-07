"use client";

import { Check, MoreHorizontal, Monitor, Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";
import { Avatar, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useProfile } from "@/lib/api/people";
import { useTheme, type ThemeMode } from "@/lib/theme-context";
import { wideOnly, type RailLayout } from "@/components/shell/nav-row";

const MODES: { mode: ThemeMode; icon: typeof Sun }[] = [
  { mode: "light", icon: Sun },
  { mode: "dark", icon: Moon },
  { mode: "system", icon: Monitor },
];

/**
 * The person is the sidebar's footer: avatar, name, and a menu with Organization settings, the theme and the account.
 *
 * The name comes from the person's row, so a rename shows here at once. While the row loads, the menu shows a
 * placeholder and no name.
 */
export function SidebarAccount({ slug, layout }: { slug: string; layout: RailLayout }) {
  const t = useTranslations("auth");
  const tn = useTranslations("nav");
  const tt = useTranslations("theme");
  const profile = useProfile();
  const { mode, setMode } = useTheme();
  const name = profile.data?.displayName ?? t("someone");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t("account", { name })}
          className={cn(
            "flex h-12 w-full min-w-0 items-center gap-2.5 rounded-md px-2 text-left transition-colors hover:bg-accent",
            layout === "icon" ? "justify-center px-0" : layout === "responsive" && "justify-center px-0 md:justify-start md:px-2",
          )}
        >
          <Avatar name={name} size="sm" aria-hidden />
          {/* The icon rail is 56px, so the name and the dots show only on the full rail. */}
          {layout === "icon" ? null : (
            <>
              <span className={cn("min-w-0 flex-1 truncate text-[13px] font-medium text-foreground", wideOnly(layout))}>{name}</span>
              <MoreHorizontal className={cn("size-4 shrink-0 text-muted-foreground", wideOnly(layout))} aria-hidden />
            </>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-[260px]">
        {/* The label's base style is small caps for section names. A name and an email keep their own case. */}
        <DropdownMenuLabel className="flex flex-col gap-0.5 normal-case tracking-normal">
          <span className="text-[13px] font-medium text-foreground">{name}</span>
          {profile.data?.email ? <span className="text-[12px] font-normal text-muted-foreground">{profile.data.email}</span> : null}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={`/c/${slug}/settings`}>{tn("organizationSettings")}</Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{tt("heading")}</DropdownMenuLabel>
        {MODES.map(({ mode: value, icon: Icon }) => (
          <DropdownMenuItem key={value} onSelect={() => setMode(value)} aria-checked={mode === value} role="menuitemradio">
            <Icon className="size-4" />
            <span className="flex-1">{tt(value)}</span>
            {mode === value ? <Check className="size-4 text-primary" /> : null}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/me">{t("yourAccount")}</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
