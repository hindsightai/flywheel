"use client";

import { useState } from "react";
import { Send } from "lucide-react";
import { useTranslations } from "next-intl";
import type { BusinessFunction, Case } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { useTeamWork } from "@/lib/team-work";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { DeliverableCard } from "@/components/teams/deliverable-card";
import { useDeliverableMedia } from "@/components/teams/deliverable-media";

/**
 * Published work: the gallery.
 *
 * Deliverables only. A work product never appears beside a deliverable, so the list is the team's finished
 * work items whose type the solution declared, and nothing else. Every card carries a platform chip, which
 * is what lets a view count and an impression count sit in one grid without reading as one number.
 *
 * The page is reachable only when a function in the team declares a deliverable type. The rail drops the row
 * in the same case, so a function that was never going to fill a gallery renders no empty one.
 */
export function PublishedWorkPage({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("publishedWork");
  const { work, isPending, error, refetch } = useTeamWork(company.id);
  const media = useDeliverableMedia(company.id);
  const [functionId, setFunctionId] = useState<string | null>(null);
  const team = work.find((candidate) => candidate.team.slug === teamSlug);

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
  if (!team || !team.hasDeliverableType) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <EmptyState icon={Send} title={t("noDeliverableType")} description={t("noDeliverableTypeDetail")} />
      </PageContainer>
    );
  }

  const producing = team.functions.filter((fn: BusinessFunction) => fn.deliverableTypes.some((type) => type.isDeliverable));
  const shown = functionId === null ? team.published : team.published.filter((item: Case) => item.businessFunctionId === functionId);
  const functionOf = (id: string | null) => team.functions.find((fn) => fn.id === id) ?? null;

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={[{ label: team.team.name }]} />

      <header>
        <h2 className="text-[20px] font-semibold text-foreground">{t("heading", { count: team.published.length })}</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">{t("galleryNote")}</p>
      </header>

      {producing.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("filterByFunction")}>
          <FilterChip active={functionId === null} onClick={() => setFunctionId(null)} label={t("everyFunction")} count={team.published.length} />
          {producing.map((fn) => (
            <FilterChip
              key={fn.id}
              active={functionId === fn.id}
              onClick={() => setFunctionId(fn.id)}
              label={fn.name}
              count={team.published.filter((item: Case) => item.businessFunctionId === fn.id).length}
            />
          ))}
        </div>
      ) : null}

      {shown.length === 0 ? (
        <EmptyState icon={Send} title={t("nothingPublished")} description={t("nothingPublishedDetail")} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {shown.map((item: Case) => (
            <DeliverableCard key={item.id} slug={company.slug} item={item} fn={functionOf(item.businessFunctionId)} artifact={media.of(item)} />
          ))}
        </div>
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
