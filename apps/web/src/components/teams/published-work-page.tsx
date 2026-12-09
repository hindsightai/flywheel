"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Send } from "lucide-react";
import { useTranslations } from "next-intl";
import type {
  BusinessFunction,
  DeliverableType,
  WorkProductListItem,
} from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { useArtifacts } from "@/lib/api/artifacts";
import { useWorkProducts } from "@/lib/api/work-products";
import {
  isPublishedWork,
  teamHandOvers,
  useReadsAPlatform,
  useTeamWork,
} from "@/lib/team-work";
import { listsAsRows, showsGallery } from "@/lib/traits";
import {
  PageContainer,
  PageHeader,
  READING_COLUMN,
} from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { WorkTable } from "@/components/teams/work-table";
import { workProductPath } from "@/components/work-products/part-of-chip";
import { SentOutCard } from "@/components/work-products/sent-out-card";

/** The most work products the gallery reads. The server caps one list at 500. */
const GALLERY_LIMIT = 500;

/** One tab of the gallery: a PRODUCES type of the team, and the function that owns it. */
export interface GalleryTab {
  type: DeliverableType;
  fn: BusinessFunction;
  items: WorkProductListItem[];
}

/**
 * The tabs of the gallery: every PRODUCES type of the team's functions that draw a gallery, with its work products
 * that went out, newest first. A type with nothing out yet keeps its tab, so the person sees it will fill.
 */
export function galleryTabs(
  functions: readonly BusinessFunction[],
  items: readonly WorkProductListItem[],
): GalleryTab[] {
  const out = items
    .filter(isPublishedWork)
    .sort((a, b) => Date.parse(b.sentOutAt!) - Date.parse(a.sentOutAt!));
  return functions
    .filter(showsGallery)
    .flatMap((fn) =>
      fn.deliverableTypes
        .filter((type) => type.isDeliverable)
        .map((type) => ({
          type,
          fn,
          items: out.filter((item) => item.type.id === type.id),
        })),
    );
}

/**
 * Published work: the gallery. Spec 2026-11-03, section 4.
 *
 * The work products of PRODUCES types that went out, newest first, one tab per type. A card names the type, the
 * title, the day it went out and its newest readings, and opens the work product's page. It is the last stage of
 * each type on the Work page, so the two always agree.
 *
 * The page is reachable only when a function in the team reviews its output and declares a type that leaves
 * the organization. The rail drops the row in the same case, so a function that was never going to fill a gallery
 * renders no empty one. A function with hundreds of alike work products renders the list as a table.
 */
export function PublishedWorkPage({ teamSlug }: { teamSlug: string }) {
  const company = useCompany();
  const t = useTranslations("publishedWork");
  const { work, isPending, error, refetch } = useTeamWork(company.id);
  const team = work.find((candidate) => candidate.team.slug === teamSlug);
  const params = useSearchParams();
  const requestedFunction = params.get("function");
  const requestedType = params.get("type");
  const scopedFunctions = useMemo(() => (team?.functions ?? []).filter(fn => !requestedFunction || fn.id === requestedFunction), [team, requestedFunction]);
  const scopedType = scopedFunctions.flatMap(fn => fn.deliverableTypes).find(type => type.id === requestedType && type.isDeliverable);
  const sent = useWorkProducts(
    company.id,
    { teamId: team?.team.id, functionId: scopedFunctions.find(fn => fn.id === requestedFunction)?.id, typeId: scopedType?.id, sentOut: true, limit: GALLERY_LIMIT },
    team !== undefined,
  );
  const handed = useArtifacts(company.id, {});
  const [typeId, setTypeId] = useState<string | null>(null);
  const readsAPlatform = useReadsAPlatform(
    company.id,
    scopedFunctions.filter(showsGallery),
  );
  const tabs = useMemo(
    () => galleryTabs(scopedFunctions, sent.data?.items ?? []).filter(tab => !requestedType || tab.type.id === requestedType),
    [scopedFunctions, requestedType, sent.data],
  );

  if (isPending || (team && sent.isPending)) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <CardSkeleton />
      </PageContainer>
    );
  }
  const failed = error ?? sent.error;
  if (failed) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <ErrorState
          error={failed}
          onRetry={() => void (error ? refetch() : sent.refetch())}
        />
      </PageContainer>
    );
  }
  // The traits say whether this page has anything on it. A function that reviews no output fills no gallery.
  if (!team || !team.showsGallery) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <EmptyState
          icon={Send}
          title={t("nothingToLookAt")}
          description={t("nothingToLookAtDetail")}
        />
      </PageContainer>
    );
  }

  const total = tabs.reduce((count, tab) => count + tab.items.length, 0);
  const chosen =
    tabs.find((tab) => tab.type.id === typeId) ??
    tabs.find((tab) => tab.items.length > 0) ??
    tabs[0] ??
    null;
  const handedOver = teamHandOvers(team, handed.data?.items ?? []);

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={[{ label: team.team.name }]} />

      {/* The team page's column, so the two pages line up. */}
      <div className={cn(READING_COLUMN, "gap-6")}>
        <header>
          <h2 className="text-[20px] font-semibold text-foreground">
            {t("heading", { count: total })}
          </h2>
          {/* Friction item 5: the note is about numbers from platforms, so a team that reads no platform does not get it. */}
          {readsAPlatform ? (
            <p className="mt-1 text-[13px] text-muted-foreground">
              {t("galleryNote")}
            </p>
          ) : null}
        </header>

        {tabs.length > 1 ? (
          <div
            className="flex flex-wrap gap-1 border-b border-border"
            role="tablist"
            aria-label={t("types")}
          >
            {tabs.map((tab) => {
              const on = tab.type.id === chosen?.type.id;
              return (
                <button
                  key={tab.type.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setTypeId(tab.type.id)}
                  className={cn(
                    "-mb-px border-b-2 px-3 py-2 text-[13px] font-medium transition-colors",
                    on
                      ? "border-foreground text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tab.type.label}{" "}
                  <span className="tabular-nums opacity-70">
                    {tab.items.length}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        {!chosen || chosen.items.length === 0 ? (
          <EmptyState
            icon={Send}
            title={t("nothingPublished")}
            description={
              handedOver.length > 0
                ? t("handedOverNotPublished", { count: handedOver.length })
                : t("nothingPublishedDetail")
            }
          />
        ) : /* Hundreds, all alike, are one row each. A gallery of cards is for work a person looks at one at a time. */
        listsAsRows(chosen.fn) ? (
          <WorkTable
            atLabel={t("publishedColumn")}
            rows={chosen.items.map((item) => ({
              item: { id: item.id, title: item.title },
              href: workProductPath(company.slug, item.id),
              functionName: item.function.name,
              state: item.type.label,
              waitingOn: null,
              at: item.sentOutAt ?? item.updatedAt,
            }))}
          />
        ) : (
          <div
            data-testid="gallery"
            className="grid gap-x-3 gap-y-5 sm:grid-cols-2 lg:grid-cols-3"
          >
            {chosen.items.map((item, index) => (
              <SentOutCard
                key={item.id}
                slug={company.slug}
                item={item}
                fn={chosen.fn}
                index={index}
              />
            ))}
          </div>
        )}
      </div>
    </PageContainer>
  );
}
