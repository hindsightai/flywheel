"use client";

import { useState, type FormEvent } from "react";
import { Key } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Badge, Button, Card, CardContent, Input, Textarea } from "@hindsight-os/ui";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { fieldErrors, isApiError } from "@/lib/api/client";
import { useBoardApiKeys, useChangePassword, useCreateBoardApiKey, useProfile, useRevokeBoardApiKey, useUpdateProfile } from "@/lib/api/auth";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Field, fieldControlProps } from "@/components/field";
import { CardSkeleton } from "@/components/page-skeleton";

/** Your name, your handle, your password, and the keys that act as you. One page, because it is one subject. */
export function AccountPage() {
  const t = useTranslations("account");
  const profile = useProfile();
  if (profile.isPending) return <CardSkeleton />;
  if (profile.error) return <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />;
  return (
    <PageContainer className="max-w-[720px] xl:max-w-[720px] 2xl:max-w-[720px]">
      <PageHeader title={t("title")} description={t("subtitle")} />
      <ProfileForm key={JSON.stringify(profile.data)} initial={profile.data} />
      <PasswordForm />
      <ApiKeys />
    </PageContainer>
  );
}

function ProfileForm({ initial }: { initial: { displayName: string; slug: string; title: string; bio: string } }) {
  const t = useTranslations("account");
  const update = useUpdateProfile();
  const [displayName, setDisplayName] = useState(initial.displayName);
  const [slug, setSlug] = useState(initial.slug);
  const [title, setTitle] = useState(initial.title);
  const [bio, setBio] = useState(initial.bio);

  const fields = fieldErrors(update.error);
  const slugTaken = isApiError(update.error, "conflict") ? t("handleTaken") : undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    update.mutate({ displayName: displayName.trim(), slug, title, bio }, { onSuccess: () => toast.success(t("saved")) });
  };

  return (
    <Card>
      <CardContent className="p-[21px]">
        <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
          <Field id="account-name" label={t("name")} error={fields.displayName}>
            <Input id="account-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={120} {...fieldControlProps("account-name", { error: fields.displayName })} />
          </Field>
          <Field id="account-slug" label={t("handle")} hint={t("handleHint")} error={fields.slug ?? slugTaken}>
            <Input id="account-slug" value={slug} onChange={(e) => setSlug(e.target.value)} maxLength={64} {...fieldControlProps("account-slug", { error: fields.slug ?? slugTaken, hint: t("handleHint") })} />
          </Field>
          <Field id="account-title" label={t("jobTitle")} error={fields.title}>
            <Input id="account-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
          </Field>
          <Field id="account-bio" label={t("bio")} error={fields.bio}>
            <Textarea id="account-bio" value={bio} onChange={(e) => setBio(e.target.value)} rows={3} maxLength={2000} />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" variant="gradient" disabled={update.isPending}>
              {update.isPending ? t("saving") : t("save")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** Changing a password ends every other session, and the form says so before it happens, not after. */
function PasswordForm() {
  const t = useTranslations("account");
  const change = useChangePassword();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");

  const wrong = isApiError(change.error, "validation_failed") ? t("wrongPassword") : undefined;
  const tooShort = newPassword.length > 0 && newPassword.length < 12 ? t("passwordTooShort") : undefined;
  const canSubmit = currentPassword.length > 0 && newPassword.length >= 12 && !change.isPending;

  return (
    <Card>
      <CardContent className="p-[21px]">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSubmit) return;
            change.mutate(
              { currentPassword, newPassword },
              {
                onSuccess: () => {
                  setCurrentPassword("");
                  setNewPassword("");
                  toast.success(t("passwordChanged"), { description: t("otherSessionsEnded") });
                },
              },
            );
          }}
          className="flex flex-col gap-5"
          noValidate
        >
          <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("password")}</h2>
          <Field id="account-current" label={t("currentPassword")} error={wrong}>
            <Input id="account-current" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" {...fieldControlProps("account-current", { error: wrong })} />
          </Field>
          <Field id="account-new" label={t("newPassword")} hint={t("endsOtherSessions")} error={tooShort}>
            <Input id="account-new" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" {...fieldControlProps("account-new", { error: tooShort, hint: t("endsOtherSessions") })} />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" variant="outline" disabled={!canSubmit}>
              {change.isPending ? t("saving") : t("changePassword")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** Like an invite link and an agent key: the value is shown once, and then it is gone. */
function ApiKeys() {
  const t = useTranslations("account");
  const keys = useBoardApiKeys();
  const create = useCreateBoardApiKey();
  const revoke = useRevokeBoardApiKey();
  const [name, setName] = useState("");
  const [token, setToken] = useState<string | null>(null);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("apiKeys")}</h2>
      <Card>
        <CardContent className="p-[21px]">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!name.trim() || create.isPending) return;
              create.mutate({ name: name.trim(), companyId: null }, { onSuccess: (created) => { setToken(created.token); setName(""); } });
            }}
            className="flex items-end gap-3"
            noValidate
          >
            <div className="flex-1">
              <Field id="key-name" label={t("keyName")} hint={t("keyNameHint")}>
                <Input id="key-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
              </Field>
            </div>
            <Button type="submit" variant="outline" disabled={create.isPending || !name.trim()}>
              {t("createKey")}
            </Button>
          </form>
          {token ? (
            <div className="mt-4 flex flex-col gap-1 rounded-[12px] border border-border bg-muted/40 p-3">
              <p className="text-[12px] font-medium text-foreground">{t("keyOnce")}</p>
              <code className="break-all font-mono text-[12px] text-muted-foreground">{token}</code>
            </div>
          ) : null}
        </CardContent>
      </Card>
      {keys.isPending ? null : keys.error ? (
        <ErrorState error={keys.error} onRetry={() => void keys.refetch()} />
      ) : keys.data.items.length === 0 ? (
        <EmptyState icon={Key} title={t("noKeys")} description={t("noKeysHint")} />
      ) : (
        <Card>
          <CardContent className="flex flex-col divide-y divide-border/40 p-0">
            {keys.data.items.map((key) => (
              <div key={key.id} className="flex items-center gap-3 px-[21px] py-3">
                <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{key.name}</span>
                <Badge variant="neutral">··· {key.lastFour}</Badge>
                <Button variant="ghost" size="sm" disabled={revoke.isPending} onClick={() => revoke.mutate(key.id, { onSuccess: () => toast.success(t("keyRevoked")) })}>
                  {t("revokeKey")}
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
