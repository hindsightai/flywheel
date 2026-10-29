"use client";

import { useState } from "react";
import { Clock } from "lucide-react";
import { useTranslations } from "next-intl";
import type { WaitingGroup } from "@hindsight-os/shared";
import { cn, SectionLabel } from "@hindsight-os/ui";
import { isDeliverable, useTeamWork } from "@/lib/team-work";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { useDeliverableMedia } from "@/components/teams/deliverable-media";
import { WaitingCard } from "@/components/teams/waiting-card";

/**
 * Waiting on a person.
 *
 * One queue. It holds setup work on day zero and finished deliverables after that, because both are work
 * items with an ask. There is no separate setup table and no separate setup screen. Each row shows which
 * approval step it is at, so a person can tell one step from three.
 *
 * `teamSlug` narrows it to one team; without it the queue is the whole company, which is what the Needs you
 * row at the top of the rail opens.
 */
export function WaitingPage({ teamSlug }: { teamSlug?: string }) {
  const company = useCompany();
  const t = useTranslations("waiting");
  const { work, types, isPending, error, refetch } = useTeamWork(company.id);
  const media = useDeliverableMedia(company.id);
  const [functionId, setFunctionId] = useState<string | null>(null);

  const teams = teamSlug === undefined ? work : work.filter((team) => team.team.slug === teamSlug);
  const title = teamSlug === undefined ? t("title") : (teams[0]?.team.name ?? t("title"));

  if (isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <ErrorState error={error} onRetry={refetch} />
      </PageContainer>
    );
  }

  const groups: WaitingGroup[] = teams.flatMap((team) => team.waiting);
  const total = groups.reduce((count, group) => count + group.items.length, 0);
  const shown = functionId === null ? groups : groups.filter((group) => group.businessFunctionId === functionId);

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={teamSlug === undefined ? undefined : [{ label: title }]} />

      <header>
        <h2 className="text-[20px] font-semibold text-foreground">{t("heading", { count: total })}</h2>
        {/* The person filter waits on named approvers, which the UX spec section 7 puts out of scope. One person approves everything today. */}
        <p className="mt-1 text-[13px] text-muted-foreground">{t("oneApprover")}</p>
      </header>

      {groups.length > 0 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("filterByFunction")}>
          <FilterChip active={functionId === null} onClick={() => setFunctionId(null)} label={t("everyFunction")} count={total} />
          {groups.map((group) => (
            <FilterChip
              key={group.businessFunctionId ?? "none"}
              active={functionId === group.businessFunctionId}
              onClick={() => setFunctionId(group.businessFunctionId)}
              label={group.businessFunctionName ?? t("noFunction")}
              count={group.items.length}
            />
          ))}
        </div>
      ) : null}

      {shown.length === 0 ? (
        <EmptyState icon={Clock} title={t("nothingWaiting")} description={t("nothingWaitingDetail")} />
      ) : (
        shown.map((group) => (
          <section key={group.businessFunctionId ?? "none"} className="flex flex-col gap-3">
            <SectionLabel count={group.items.length}>{group.businessFunctionName ?? t("noFunction")}</SectionLabel>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {group.items.map((item) => (
                <WaitingCard key={item.case.id} slug={company.slug} item={item} functionName={group.businessFunctionName} artifact={media.of(item.case)} deliverable={isDeliverable(item.case, types)} />
              ))}
            </div>
          </section>
        ))
      )}
    </PageContainer>
  );
}

function FilterChip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn("rounded-full border px-3 py-1 text-[12px] transition-colors", active ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground")}
    >
      {label} <span className="tabular-nums opacity-70">{count}</span>
    </button>
  );
}
