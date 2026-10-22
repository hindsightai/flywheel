"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Avatar, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useSession, useSignOut } from "@/lib/api/auth";

/**
 * The avatar in the header, and what it opens.
 *
 * In local mode — nobody has set a password — there is no sign-out, because there is nothing to sign out of
 * and the control would do nothing. What there is instead is one line saying the instance is open and a link
 * to close it, which is the only honest thing to show somebody whose install anyone on the network can use.
 */
export function AccountMenu() {
  const t = useTranslations("auth");
  const router = useRouter();
  const session = useSession();
  const signOut = useSignOut();
  const name = session.data?.user?.displayName ?? t("someone");
  const localMode = session.data?.localMode ?? false;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-8 rounded-full p-0" aria-label={t("account", { name })}>
          <Avatar name={name} size="sm" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[260px]">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          <span className="text-[13px] font-medium text-foreground">{name}</span>
          {session.data?.user?.email ? <span className="text-[12px] font-normal text-muted-foreground">{session.data.user.email}</span> : null}
        </DropdownMenuLabel>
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
