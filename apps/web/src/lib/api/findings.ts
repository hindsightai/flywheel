"use client";

import { useQuery } from "@tanstack/react-query";
import { AssumptionList, FindingList, type Assumption, type Finding } from "@hindsight-os/shared";
import { apiFetch } from "./client";
import { queryKeys } from "./keys";

/**
 * P10b: the evidence the numbers rest on, read-only.
 *
 * A fact is recorded by whoever did the reading and is never edited in place, so there is nothing to write from
 * here. The Chief's conversation already has both lists on her one read; these two are for the pages that hold a
 * key result and need to say what its basis actually was — the goal page, where a basis id is all the row carries.
 */
export async function fetchFindings(companyId: string, signal?: AbortSignal): Promise<Finding[]> {
  return (await apiFetch(`/companies/${companyId}/findings`, { schema: FindingList, ...(signal ? { signal } : {}) })).items;
}

export async function fetchAssumptions(companyId: string, signal?: AbortSignal): Promise<Assumption[]> {
  return (await apiFetch(`/companies/${companyId}/assumptions`, { schema: AssumptionList, ...(signal ? { signal } : {}) })).items;
}

/** What the company has established, newest first. `enabled` is off where nothing on the page rests on a fact. */
export function useFindings(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.findings(companyId), queryFn: ({ signal }) => fetchFindings(companyId, signal), enabled: options.enabled ?? true });
}

/** What it is acting on without knowing it, and where each stands. */
export function useAssumptions(companyId: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.assumptions(companyId), queryFn: ({ signal }) => fetchAssumptions(companyId, signal), enabled: options.enabled ?? true });
}
