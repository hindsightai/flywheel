"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, Card, CardContent, Input, Textarea } from "@hindsight-os/ui";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { fieldErrors, isApiError } from "@/lib/api/client";
import { useProfile, useUpdateProfile } from "@/lib/api/people";
import { PersonalSlackAlerts } from "./slack-inbox-alerts";
import { ErrorState } from "@/components/error-state";
import { Field, fieldControlProps } from "@/components/field";
import { CardSkeleton } from "@/components/page-skeleton";

/** Your name, handle, title and bio. A rename here changes the name on every screen. */
export function AccountPage() {
  const t = useTranslations("account");
  const profile = useProfile();
  if (profile.isPending) return <CardSkeleton />;
  if (profile.error) return <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />;
  return (
    <PageContainer className="max-w-[720px] xl:max-w-[720px] 2xl:max-w-[720px]">
      <PageHeader title={t("title")} description={t("subtitle")} />
      <ProfileForm key={JSON.stringify(profile.data)} initial={profile.data} />
      <PersonalSlackAlerts />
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
