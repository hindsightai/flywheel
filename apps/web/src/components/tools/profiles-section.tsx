"use client";

import { useTranslations } from "next-intl";
import type { ToolProfile } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { useToolProfiles } from "@/lib/api/tool-access";

/**
 * Who gets what: each profile, what it lets through by default, and whether anyone is bound to it. A profile that
 * is bound to nobody is the quiet failure here — it reads as a rule that works and permits nothing — so the row
 * says so instead of showing a zero.
 */
export function ProfilesSection({ companyId }: { companyId: string }) {
  const t = useTranslations("tools");
  const profiles = useToolProfiles(companyId);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("profiles.heading")}</h2>
      <p className="text-[12px] leading-[17px] text-muted-foreground">{t("profiles.hint")}</p>
      {profiles.isPending ? (
        <TableSkeleton rows={2} />
      ) : profiles.error ? (
        <ErrorState error={profiles.error} onRetry={() => void profiles.refetch()} />
      ) : profiles.data.length === 0 ? (
        <p className="text-[13px] leading-[19px] text-muted-foreground">
          {t("profiles.empty")} {t("profiles.emptyHint")}
        </p>
      ) : (
        <ul className="flex flex-col overflow-hidden rounded-[16px] border border-border bg-card">
          {profiles.data.map((profile) => (
            <ProfileRow key={profile.id} profile={profile} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ProfileRow({ profile }: { profile: ToolProfile }) {
  const t = useTranslations("tools");
  return (
    <li className="flex flex-wrap items-center gap-3 border-b border-border/40 px-[21px] py-3 last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[13px] text-foreground">{profile.name}</span>
        <span className="text-[12px] leading-[17px] text-muted-foreground">{profile.defaultAction === "allow" ? t("profiles.defaultAllow") : t("profiles.defaultDeny")}</span>
      </div>
      {profile.status === "disabled" ? <Badge variant="neutral">{t("rules.off")}</Badge> : null}
    </li>
  );
}
