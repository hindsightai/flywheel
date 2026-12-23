"use client";

import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { WorkProductDetail, WorkProductHistoryPage, WorkProductList, type WorkProductHistoryOutcome, type WorkProductMove, type WorkProductStop } from "@hindsightai/shared";
import { apiFetch } from "./client";
import { useErrorToast } from "./errors";
import { queryKeys } from "./keys";

/**
 * Work products: what a function delivers or works. Spec 2026-11-03.
 *
 * Every write invalidates the whole organization. A move opens a task, changes the board and the rail count, and
 * can send the work product out, which the gallery and the dashboard read.
 */

/** The list filters the server reads. Each one left out reads every work product. */
export interface WorkProductFilters {
  teamId?: string | undefined;
  functionId?: string | undefined;
  typeId?: string | undefined;
  /** True: the work products not sent out and not closed. False: the ones sent out or closed. */
  open?: boolean | undefined;
  /** True: the sent-out work products, newest sent out first. */
  sentOut?: boolean | undefined;
  published?: boolean | undefined;
  library?: boolean | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
  order?: "dashboard" | "active-first" | undefined;
}

export function buildWorkProductSearch(filters: WorkProductFilters): string {
  const params = new URLSearchParams();
  if (filters.teamId) params.set("teamId", filters.teamId);
  if (filters.functionId) params.set("functionId", filters.functionId);
  if (filters.typeId) params.set("typeId", filters.typeId);
  if (filters.open !== undefined) params.set("open", String(filters.open));
  if (filters.sentOut !== undefined) params.set("sentOut", String(filters.sentOut));
  if (filters.library) params.set("library", "true");
  if (filters.published !== undefined) params.set("published", String(filters.published));
  if (filters.limit !== undefined) params.set("limit", String(filters.limit));
  if (filters.offset !== undefined) params.set("offset", String(filters.offset));
  if (filters.order) params.set("order", filters.order);
  const search = params.toString();
  return search === "" ? "" : `?${search}`;
}

export function useWorkProducts(companyId: string, filters: WorkProductFilters = {}, enabled = true, keepPage = false) {
  return useQuery({
    queryKey: queryKeys.workProducts(companyId, filters),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/work-products${buildWorkProductSearch(filters)}`, { schema: WorkProductList, signal }),
    enabled: enabled && companyId !== "",
    ...(keepPage ? { placeholderData: keepPreviousData } : {}),
  });
}

export function useWorkProductHistory(companyId: string, teamId: string, typeId: string, outcome: WorkProductHistoryOutcome) {
  return useInfiniteQuery({
    queryKey: queryKeys.workProductHistory(companyId, teamId, typeId, outcome),
    enabled: Boolean(companyId && teamId && typeId),
    // Returning to a filter starts its list from the most recent page.
    gcTime: 0,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ teamId, typeId, outcome });
      if (pageParam !== null) params.set("cursor", pageParam);
      return apiFetch(`/companies/${companyId}/work-products/history?${params}`, { schema: WorkProductHistoryPage, signal });
    },
    getNextPageParam: (page) => page.nextCursor,
  });
}

export function useWorkProduct(companyId: string, workProductId: string) {
  return useQuery({
    queryKey: queryKeys.workProduct(companyId, workProductId),
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/work-products/${workProductId}`, { schema: WorkProductDetail, signal }),
    enabled: companyId !== "" && workProductId !== "",
  });
}

function useWorkProductWrite<TArgs>(companyId: string, call: (args: TArgs) => Promise<WorkProductDetail>) {
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  return useMutation({
    mutationFn: call,
    onSuccess: (detail) => {
      queryClient.setQueryData(queryKeys.workProduct(companyId, detail.id), detail);
      void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
    },
    onError: (err) => toastError(err),
  });
}

/** A move to a later stage needs an edge. A move to an earlier stage is a send-back, and the note says why. */
export function useMoveWorkProduct(companyId: string) {
  return useWorkProductWrite(companyId, ({ workProductId, move }: { workProductId: string; move: WorkProductMove }) =>
    apiFetch(`/companies/${companyId}/work-products/${workProductId}/move`, { method: "POST", body: move, schema: WorkProductDetail }),
  );
}

/** A stop closes the work product before its last stage. The server cancels its open tasks. The reason is required. */
export function useStopWorkProduct(companyId: string) {
  return useWorkProductWrite(companyId, ({ workProductId, stop }: { workProductId: string; stop: WorkProductStop }) =>
    apiFetch(`/companies/${companyId}/work-products/${workProductId}/stop`, { method: "POST", body: stop, schema: WorkProductDetail }),
  );
}
