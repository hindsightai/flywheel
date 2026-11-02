"use client";

import { useState } from "react";
import { Send } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Task } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { useArtifacts } from "@/lib/api/artifacts";
import { publishedAt, teamHandOvers, useReadsAPlatform, useTeamWork } from "@/lib/team-work";
import { listsAsRows, showsGallery } from "@/lib/traits";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { DeliverableCard } from "@/components/teams/deliverable-card";
import { useDeliverableMedia } from "@/components/teams/deliverable-media";
import { WorkTable } from "@/components/teams/work-table";

/**
 * Published work: the gallery.
 *
 * Deliverables only. A work product never appears beside a deliverable, so the list is the team's deliverable
 * tasks that are done, newest first, and nothing else. A card of a function that reads a platform carries a
 * platform chip, so a view count and an impression count sit in one grid without reading as one number.
 *
 * The page is reachable only when a function in the team reviews its output and declares a type that leaves
 * the company. The rail drops the row in the same case, so a function that was never going to fill a gallery
 * renders no empty one.
 *
 * A function with hundreds of alike tasks renders the same list as a table with one row each.
 */
export function PublishedWorkPage({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("publishedWork");
  const { work, types, isPending, error, refetch } = useTeamWork(company.id);
  const media = useDeliverableMedia(company.id);
  const handed = useArtifacts(company.id, {});
  const [functionId, setFunctionId] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>("newest");
  const team = work.find((candidate) => candidate.team.slug === teamSlug);
  const readsAPlatform = useReadsAPlatform(company.id, team?.functions.filter(showsGallery) ?? []);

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
  // The traits say whether this page has anything on it. A function that reviews no output fills no gallery.
  if (!team || !team.showsGallery) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <EmptyState icon={Send} title={t("nothingToLookAt")} description={t("nothingToLookAtDetail")} />
      </PageContainer>
    );
  }

  const producing = team.functions.filter(showsGallery);
  const chosen = functionId === null ? team.published : team.published.filter((item: Task) => item.businessFunctionId === functionId);
  const shown = [...chosen].sort((a, b) => (sort === "newest" ? publishedAt(b) - publishedAt(a) : publishedAt(a) - publishedAt(b)));
  const functionOf = (id: string | null) => team.functions.find((fn) => fn.id === id) ?? null;
  const handedOver = teamHandOvers(team, handed.data?.items ?? []);

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={[{ label: team.team.name }]} />

      <header>
        <h2 className="text-[20px] font-semibold text-foreground">{t("heading", { count: team.published.length })}</h2>
        {/* Friction item 5: the note is about numbers from platforms, so a team that reads no platform does not get it. */}
        {readsAPlatform ? <p className="mt-1 text-[13px] text-muted-foreground">{t("galleryNote")}</p> : null}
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
              count={team.published.filter((item: Task) => item.businessFunctionId === fn.id).length}
            />
          ))}
        </div>
      ) : null}

      {/*
       * steady-state.html#deliv has four chips: By views, Newest, By percent watched, Below the bar. A view count
       * and a percent watched per task are not on the API yet, so the two that need no reading are here.
       * The measures work adds the other two.
       */}
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("sortBy")}>
        <SortChip checked={sort === "newest"} onClick={() => setSort("newest")} label={t("sortNewest")} />
        <SortChip checked={sort === "oldest"} onClick={() => setSort("oldest")} label={t("sortOldest")} />
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={Send} title={t("nothingPublished")} description={handedOver.length > 0 ? t("handedOverNotPublished", { count: handedOver.length }) : t("nothingPublishedDetail")} />
      ) : /* Hundreds, all alike, are one row each. A gallery of cards is for work a person looks at one at a time. */
      shown.some((item: Task) => listsAsRows(functionOf(item.businessFunctionId))) ? (
        <WorkTable
          atLabel={t("publishedColumn")}
          rows={shown.map((item: Task) => ({
            item,
            href: `/c/${company.slug}/tasks/${item.identifier}`,
            functionName: functionOf(item.businessFunctionId)?.name ?? null,
            state: (item.deliverableTypeId ? types.get(item.deliverableTypeId)?.label : null) ?? t("untyped"),
            waitingOn: null,
            at: item.completedAt ?? item.updatedAt,
          }))}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {shown.map((item: Task) => (
            <DeliverableCard key={item.id} slug={company.slug} item={item} fn={functionOf(item.businessFunctionId)} artifact={media.of(item)} />
          ))}
        </div>
      )}
    </PageContainer>
  );
}

type Sort = "newest" | "oldest";

const chipClass = (on: boolean) => cn("rounded-full border px-3 py-1 text-[12px] transition-colors", on ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground");

function FilterChip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={chipClass(active)}>
      {label} <span className="tabular-nums opacity-70">{count}</span>
    </button>
  );
}

/** One of two orders. A radio, because picking one unpicks the other. */
function SortChip({ checked, onClick, label }: { checked: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" role="radio" aria-checked={checked} onClick={onClick} className={chipClass(checked)}>
      {label}
    </button>
  );
}
