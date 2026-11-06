"use client";

import { Check, MoreHorizontal, Monitor, Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";
import { Avatar, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useProfile } from "@/lib/api/people";
import { useTheme, type ThemeMode } from "@/lib/theme-context";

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
export function SidebarAccount({ slug, collapsed }: { slug: string; collapsed: boolean }) {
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
          className={cn("flex h-12 w-full min-w-0 items-center gap-2.5 rounded-md px-2 text-left transition-colors hover:bg-accent", collapsed && "justify-center px-0")}
        >
          <Avatar name={name} size="sm" aria-hidden />
          {collapsed ? null : (
            <>
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{name}</span>
              <MoreHorizontal className="size-4 shrink-0 text-muted-foreground" />
            </>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-[260px]">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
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
