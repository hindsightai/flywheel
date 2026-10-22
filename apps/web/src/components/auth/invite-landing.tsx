"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, Card, CardContent, Input } from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { isApiError } from "@/lib/api/client";
import { useAcceptInvite, useInviteLanding, useSession } from "@/lib/api/auth";
import { ErrorState } from "@/components/error-state";
import { Field, fieldControlProps } from "@/components/field";
import { CardSkeleton } from "@/components/page-skeleton";

/**
 * What an invitation link leads to.
 *
 * Three cases, and the page decides which rather than asking: somebody already signed in just accepts; an
 * address that already has an account is sent to sign in first; anybody else chooses a name and a password
 * here and is signed in by accepting. There is no sign-up anywhere else in the product, so this is the only
 * place an account is ever created.
 */
export function InviteLanding({ token }: { token: string }) {
  const t = useTranslations("invite");
  const router = useRouter();
  const session = useSession();
  const landing = useInviteLanding(token);
  const accept = useAcceptInvite(token);
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");

  if (landing.isPending) return <CardSkeleton />;
  if (landing.error) {
    const gone = isApiError(landing.error, "link_no_longer_valid");
    return <ErrorState error={landing.error} {...(gone ? {} : { onRetry: () => void landing.refetch() })} />;
  }

  const invite = landing.data;
  const signedIn = session.data?.user !== null && session.data?.claimed === true;
  const needsSignIn = !signedIn && invite.emailHasAccount;
  const tooShort = password.length > 0 && password.length < 12 ? t("passwordTooShort") : undefined;
  const canSubmit = signedIn || (!needsSignIn && displayName.trim().length > 0 && password.length >= 12);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || accept.isPending) return;
    accept.mutate(signedIn ? {} : { displayName: displayName.trim(), password }, {
      onSuccess: (result) => {
        toast.success(t("joined", { company: result.companySlug ?? "" }));
        router.push(result.companySlug ? `/c/${result.companySlug}/overview` : "/");
      },
    });
  };

  return (
    <Card>
      <CardContent className="flex flex-col gap-5 p-[21px]">
        <p className="text-[13px] leading-[19px] text-foreground">
          {invite.invitedBy ? t("invitedBy", { who: invite.invitedBy, company: invite.companyName ?? t("thisCompany") }) : t("invitedTo", { company: invite.companyName ?? t("thisCompany") })}
        </p>
        {needsSignIn ? (
          <>
            <p className="text-[13px] leading-[19px] text-muted-foreground">{t("alreadyHaveAccount")}</p>
            <div className="flex justify-end">
              <Button variant="gradient" onClick={() => router.push(`/auth?next=${encodeURIComponent(`/invites/${token}`)}`)}>
                {t("signInFirst")}
              </Button>
            </div>
          </>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
            {signedIn ? null : (
              <>
                <Field id="invite-name" label={t("yourName")}>
                  <Input id="invite-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoFocus maxLength={120} autoComplete="name" />
                </Field>
                <Field id="invite-password" label={t("choosePassword")} hint={t("passwordHint")} error={tooShort}>
                  <Input id="invite-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" {...fieldControlProps("invite-password", { error: tooShort, hint: t("passwordHint") })} />
                </Field>
              </>
            )}
            <div className="flex justify-end">
              <Button type="submit" variant="gradient" disabled={!canSubmit || accept.isPending}>
                {accept.isPending ? t("joining") : t("join")}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
