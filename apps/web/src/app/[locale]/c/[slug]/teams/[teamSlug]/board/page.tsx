import { Suspense } from "react";
import { forwardedApiHeaders } from "@/lib/api/forward-headers";
import { headers } from "next/headers";
import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import { prefetchBoard } from "@/lib/board-prefetch";
import { queryKeys } from "@/lib/api/keys";
import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { TaskBoardPage } from "@/components/teams/task-board-page";
import { pageTitle } from "@/lib/page-title";

type Params = Promise<{ locale: string; slug: string; teamSlug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale } = await params;
  return pageTitle(locale, "taskBoard", "title");
}

export default async function Page({ params }: { params: Params }) {
  const { locale, slug, teamSlug } = await params;
  setRequestLocale(locale);
  return (
    <Suspense fallback={<TaskBoardPage teamSlug={teamSlug} />}>
      <PreparedBoard slug={slug} teamSlug={teamSlug} />
    </Suspense>
  );
}

async function PreparedBoard({ slug, teamSlug }: { slug: string; teamSlug: string }) {
  const forwarded = forwardedApiHeaders(await headers());
  // These headers describe the requested HTML or RSC payload, not the upstream JSON.
  for (const key of ["content-length", "if-none-match", "if-modified-since", "range", "accept"]) forwarded.delete(key);
  // A slow or unavailable API falls back to the board's normal retry and error handling.
  const result = await prefetchBoard(slug, teamSlug, Object.fromEntries(forwarded)).catch(() => undefined);
  if (!result) return <TaskBoardPage teamSlug={teamSlug} />;
  const client = new QueryClient();
  client.setQueryData(queryKeys.teams(result.companyId), result.teams);
  client.setQueryData(queryKeys.businessFunctions(result.companyId), result.functions);
  return <HydrationBoundary state={dehydrate(client)}><TaskBoardPage teamSlug={teamSlug} seed={result.seed} /></HydrationBoundary>;
}
