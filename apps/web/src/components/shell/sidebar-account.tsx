"use client";

import { Check, MoreHorizontal, Monitor, Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Avatar, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useSession, useSignOut } from "@/lib/api/auth";
import { useTheme, type ThemeMode } from "@/lib/theme-context";

const MODES: { mode: ThemeMode; icon: typeof Sun }[] = [
  { mode: "light", icon: Sun },
  { mode: "dark", icon: Moon },
  { mode: "system", icon: Monitor },
];

/**
 * The person is the sidebar's footer: avatar, name, and a menu with the things that are about them rather than
 * about the company — settings, inviting people, the theme, the account. In local mode there is nothing to sign out
 * of, so the menu says the instance is open and offers to close it, as the header's menu did.
 */
export function SidebarAccount({ slug, collapsed }: { slug: string; collapsed: boolean }) {
  const t = useTranslations("auth");
  const ts = useTranslations("shell");
  const tt = useTranslations("theme");
  const router = useRouter();
  const session = useSession();
  const signOut = useSignOut();
  const { mode, setMode } = useTheme();
  const name = session.data?.user?.displayName ?? (session.data?.localMode ? ts("operator") : t("someone"));
  const localMode = session.data?.localMode ?? false;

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
          {session.data?.user?.email ? <span className="text-[12px] font-normal text-muted-foreground">{session.data.user.email}</span> : null}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={`/c/${slug}/settings`}>{ts("settings")}</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href={`/c/${slug}/settings/access`}>{ts("invite")}</Link>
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
        {localMode ? (
          <>
            <div className="px-2 py-1.5">
              <p className="text-[12px] font-medium text-warning">{t("localMode")}</p>
              <p className="text-[12px] leading-[17px] text-muted-foreground">{t("localModeHint")}</p>
            </div>
            <DropdownMenuItem asChild>
              <Link href="/auth">{t("claim")}</Link>
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuItem asChild>
              <Link href="/me">{t("yourAccount")}</Link>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                signOut.mutate(undefined, {
                  onSuccess: () => {
                    toast.success(t("signedOut"));
                    router.push("/auth");
                  },
                })
              }
            >
              {t("signOut")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
