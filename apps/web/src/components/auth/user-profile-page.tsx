"use client";

import { UserX } from "lucide-react";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { UserProfile } from "@hindsight-os/shared";
import { Avatar, Card, CardContent } from "@hindsight-os/ui";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { apiFetch } from "@/lib/api/client";
import { EmptyState } from "@/components/empty-state";
import { CardSkeleton } from "@/components/page-skeleton";

/** One person, as everyone else in the company sees them. No email: a handle is public here, an address is not. */
export function UserProfilePage({ userSlug }: { userSlug: string }) {
  const company = useCompany();
  const t = useTranslations("profile");
  const profile = useQuery({
    queryKey: ["company", company.id, "profile", userSlug],
    queryFn: ({ signal }) => apiFetch(`/companies/${company.id}/users/${encodeURIComponent(userSlug)}/profile`, { schema: UserProfile, signal }),
    retry: false,
  });

  if (profile.isPending) return <CardSkeleton />;
  if (profile.error) return <EmptyState icon={UserX} title={t("notFound")} description={t("notFoundHint")} />;

  return (
    <PageContainer className="max-w-[720px] xl:max-w-[720px] 2xl:max-w-[720px]">
      <PageHeader title={profile.data.displayName} description={profile.data.title || undefined} />
      <Card>
        <CardContent className="flex items-start gap-4 p-[21px]">
          <Avatar name={profile.data.displayName} size="lg" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <span className="font-mono text-[12px] text-muted-foreground">@{profile.data.slug}</span>
            {profile.data.bio ? <p className="text-[13px] leading-[19px] text-foreground">{profile.data.bio}</p> : null}
            <p className="text-[12px] text-muted-foreground">{t("memberSince", { date: new Date(profile.data.memberSince).toLocaleDateString() })}</p>
          </div>
        </CardContent>
      </Card>
    </PageContainer>
  );
}
