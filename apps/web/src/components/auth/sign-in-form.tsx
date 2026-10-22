"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Button, Card, CardContent, Input } from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { isApiError } from "@/lib/api/client";
import { useClaimInstance, useSession, useSignIn } from "@/lib/api/auth";
import { Field, fieldControlProps } from "@/components/field";

/**
 * One screen that is two screens, decided by whether the instance has ever been claimed.
 *
 * A fresh install has nobody to sign in as, so showing a sign-in form would be a dead end with no way out of
 * it — there is no sign-up link anywhere in the product, because an account is made by invitation. The first
 * person gets the claim form instead, and the same form signs them in when they submit it.
 */
export function SignInForm({ next }: { next?: string }) {
  const t = useTranslations("auth");
  const router = useRouter();
  const session = useSession();
  const signIn = useSignIn();
  const claim = useClaimInstance();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const claiming = session.data ? !session.data.claimed : false;
  const pending = signIn.isPending || claim.isPending;
  const canSubmit = email.trim().length > 0 && password.length > 0 && (!claiming || displayName.trim().length > 0) && !pending;
  const destination = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";

  // 401 is the only failure a sign-in reports, and it deliberately does not say which half was wrong.
  const failed = isApiError(signIn.error, "unauthorized") ? t("wrongCredentials") : undefined;
  const claimFailed = isApiError(claim.error, "conflict") ? t("alreadyClaimed") : undefined;
  const tooShort = claiming && password.length > 0 && password.length < 12 ? t("passwordTooShort") : undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    const onSuccess = () => router.push(destination);
    if (claiming) claim.mutate({ displayName: displayName.trim(), email: email.trim(), password }, { onSuccess });
    else signIn.mutate({ email: email.trim(), password }, { onSuccess });
  };

  return (
    <Card>
      <CardContent className="p-[21px]">
        <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
          {claiming ? (
            <Field id="sign-in-name" label={t("yourName")}>
              <Input id="sign-in-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoFocus required maxLength={120} autoComplete="name" />
            </Field>
          ) : null}
          <Field id="sign-in-email" label={t("email")} error={failed ?? claimFailed}>
            <Input
              id="sign-in-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoFocus={!claiming}
              required
              autoComplete="email"
              {...fieldControlProps("sign-in-email", { error: failed ?? claimFailed })}
            />
          </Field>
          <Field id="sign-in-password" label={t("password")} hint={claiming ? t("passwordHint") : undefined} error={tooShort}>
            <Input
              id="sign-in-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete={claiming ? "new-password" : "current-password"}
              {...fieldControlProps("sign-in-password", { error: tooShort, hint: claiming ? t("passwordHint") : undefined })}
            />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" variant="gradient" disabled={!canSubmit}>
              {pending ? t("submitting") : claiming ? t("claim") : t("signIn")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
